-- Überfällige Beträge: live aus den offenen Rechnungen statt gespeichertem Feld am Finanzkonto.

CREATE INDEX IF NOT EXISTS idx_zoho_invoices_number_source ON public.zoho_invoices (invoice_number, source_system);

-- 1) Einzelposten: jede überfällige Forderung genau einmal
CREATE OR REPLACE FUNCTION public.finance_overdue_items(p_customer_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  invoice_ref text,
  source_table text,
  invoice_id uuid,
  invoice_number text,
  source_system text,
  customer_id uuid,
  source_customer_id text,
  customer_name text,
  currency text,
  balance numeric,
  due_date date,
  days_overdue integer,
  tenant_id uuid,
  accounting_region public.accounting_region,
  has_account boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH inv AS (
    -- Quelle 1: Rechnungen (führend)
    SELECT 'zoho_invoices'::text AS tbl, i.id, i.invoice_number, i.source_system, i.customer_id, i.customer_name,
           i.currency, i.balance, i.due_date, i.tenant_id, i.accounting_region
      FROM public.zoho_invoices i
     WHERE i.balance > 0.009
       AND i.due_date < CURRENT_DATE
       AND i.handed_over_to IS NULL
       AND lower(COALESCE(i.status, '')) NOT IN ('draft', 'entwurf', 'void', 'cancelled', 'storniert')
    UNION ALL
    -- Quelle 2: periodische Rechnungen und Ratenplan-Raten, nur wenn die Forderung nicht schon in Quelle 1 steht
    SELECT 'zoho_recurring_invoices', r.id, r.invoice_number, r.source_system, r.customer_id, r.customer_name,
           r.currency, r.balance, r.due_date, r.tenant_id, r.accounting_region
      FROM public.zoho_recurring_invoices r
     WHERE r.balance > 0.009
       AND r.due_date < CURRENT_DATE
       AND r.handed_over_to IS NULL
       AND lower(COALESCE(r.status, '')) NOT IN ('draft', 'entwurf', 'void', 'cancelled', 'storniert')
       -- dieselbe Rechnung steht bereits in den Rechnungen: dort gilt Saldo, Status und Abgabe
       AND NOT EXISTS (
         SELECT 1 FROM public.zoho_invoices z
          WHERE z.invoice_number = r.invoice_number
            AND z.source_system IS NOT DISTINCT FROM r.source_system)
       -- Ratenplan-Rate, für die es im selben Monat eine Rechnung desselben Kunden über denselben Betrag gibt
       AND NOT (r.source_system = 'alixwork' AND EXISTS (
         SELECT 1 FROM public.zoho_invoices z
          WHERE z.source_system IS DISTINCT FROM 'alixwork'
            AND (z.customer_id = r.customer_id
                 OR z.customer_id IN (SELECT c.id::text FROM public.customers c WHERE c.external_customer_id = r.customer_id))
            AND abs(COALESCE(z.total, 0) - COALESCE(r.total, 0)) < 0.01
            AND date_trunc('month', z.invoice_date) = date_trunc('month', r.invoice_date)
            AND lower(COALESCE(z.status, '')) NOT IN ('draft', 'entwurf', 'void', 'cancelled', 'storniert')))
  ), m AS (
    SELECT o.*, COALESCE(
      (SELECT c.id FROM public.customers c
        WHERE c.external_customer_id = o.customer_id AND c.source_system IS NOT DISTINCT FROM o.source_system LIMIT 1),
      (SELECT min(c.id::text)::uuid FROM public.customers c
        WHERE c.external_customer_id = o.customer_id HAVING count(*) = 1),
      (SELECT c.id FROM public.customers c
        WHERE c.id = CASE WHEN o.customer_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                          THEN o.customer_id::uuid END)
    ) AS cid
    FROM inv o
  )
  SELECT (CASE m.tbl WHEN 'zoho_invoices' THEN 'zi:' ELSE 'zri:' END) || m.id::text,
         m.tbl, m.id, m.invoice_number, m.source_system,
         m.cid, m.customer_id, m.customer_name,
         COALESCE(NULLIF(upper(btrim(m.currency)), ''), 'EUR'),
         m.balance, m.due_date, (CURRENT_DATE - m.due_date)::integer,
         COALESCE(fa.tenant_id, m.tenant_id),
         COALESCE(fa.accounting_region, c.accounting_region, m.accounting_region, 'EU'::public.accounting_region),
         (fa.id IS NOT NULL)
    FROM m
    LEFT JOIN public.customers c ON c.id = m.cid
    LEFT JOIN public.finance_accounts fa ON fa.customer_id = m.cid
   WHERE p_customer_ids IS NULL OR m.cid = ANY (p_customer_ids)
   ORDER BY m.cid NULLS LAST, m.due_date, m.id;
$$;

-- 2) Summe je Kunde und Währung (EUR und CHF nie addiert)
CREATE OR REPLACE FUNCTION public.finance_overdue_by_customer(p_customer_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  customer_id uuid,
  currency text,
  overdue numeric,
  invoice_count integer,
  max_days_overdue integer,
  oldest_due date,
  accounting_region public.accounting_region,
  tenant_id uuid,
  has_account boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT i.customer_id, i.currency, sum(i.balance), count(*)::integer, max(i.days_overdue), min(i.due_date),
         i.accounting_region, (array_agg(i.tenant_id) FILTER (WHERE i.tenant_id IS NOT NULL))[1], bool_or(i.has_account)
    FROM public.finance_overdue_items(p_customer_ids) i
   WHERE i.customer_id IS NOT NULL
   GROUP BY i.customer_id, i.currency, i.accounting_region
   ORDER BY i.customer_id, i.currency;
$$;

-- 3) Überfällige Rechnungen ohne Kundenzuordnung (nur Liste, keine automatische Zuordnung)
CREATE OR REPLACE FUNCTION public.finance_overdue_unassigned()
RETURNS TABLE (
  invoice_ref text,
  invoice_number text,
  source_system text,
  source_customer_id text,
  customer_name text,
  currency text,
  balance numeric,
  due_date date,
  days_overdue integer,
  accounting_region public.accounting_region
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT i.invoice_ref, i.invoice_number, i.source_system, i.source_customer_id, i.customer_name,
         i.currency, i.balance, i.due_date, i.days_overdue, i.accounting_region
    FROM public.finance_overdue_items(NULL) i
   WHERE i.customer_id IS NULL
   ORDER BY i.customer_name NULLS LAST, i.due_date, i.invoice_ref;
$$;

REVOKE ALL ON FUNCTION public.finance_overdue_items(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finance_overdue_by_customer(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finance_overdue_unassigned() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_overdue_items(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finance_overdue_by_customer(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finance_overdue_unassigned() TO authenticated, service_role;

-- 4) Mahnungen je Währung führen
ALTER TABLE public.finance_reminders ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'EUR';
UPDATE public.finance_reminders SET currency = 'CHF' WHERE accounting_region = 'CH' AND currency = 'EUR';
CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_reminders_one_draft
  ON public.finance_reminders (customer_id, currency) WHERE status = 'Entwurf';

-- 5) Abgabe-Prüfung auch für Positionen ohne Buchungsbezug (Rechnungsnummer)
CREATE OR REPLACE FUNCTION public.finance_reminder_handover(p_reminder_ids uuid[])
RETURNS TABLE(reminder_id uuid, invoice_number text, handed_over_to text, handed_over_partner text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT DISTINCT it.reminder_id, h.invoice_number, h.handed_over_to, h.handed_over_partner
    FROM public.finance_reminder_items it
    LEFT JOIN public.finance_transactions t ON t.id = it.transaction_id AND t.reference LIKE 'zoho:invoice:%'
    JOIN LATERAL (
      SELECT i.invoice_number, i.handed_over_to, i.handed_over_partner
        FROM public.zoho_invoices i
       WHERE i.handed_over_to IS NOT NULL
         AND (i.zoho_invoice_id = split_part(t.reference, ':', 4)
              OR (it.invoice_number IS NOT NULL AND i.invoice_number = it.invoice_number))
      UNION ALL
      SELECT r.invoice_number, r.handed_over_to, r.handed_over_partner
        FROM public.zoho_recurring_invoices r
       WHERE r.handed_over_to IS NOT NULL
         AND it.invoice_number IS NOT NULL AND r.invoice_number = it.invoice_number
    ) h ON true
   WHERE it.reminder_id = ANY(p_reminder_ids);
$$;

-- 6) Gespeichertes Feld wird nicht mehr gepflegt
DROP TRIGGER IF EXISTS trg_zoho_invoices_handover_recompute ON public.zoho_invoices;
DROP FUNCTION IF EXISTS public.trg_invoice_handover_recompute();

-- 7) Finanz-Dashboard: überfällig live und je Währung
CREATE OR REPLACE FUNCTION public.finance_dashboard_kpis(_region public.accounting_region)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH ov AS (
    SELECT i.currency, sum(i.balance) AS s
      FROM public.finance_overdue_items(NULL) i
     WHERE i.accounting_region = _region
     GROUP BY i.currency
  )
  SELECT jsonb_build_object(
    'open',        COALESCE((SELECT SUM(current_balance) FROM finance_accounts WHERE accounting_region = _region), 0),
    'overdue',     COALESCE((SELECT s FROM ov WHERE currency = CASE WHEN _region = 'CH' THEN 'CHF' ELSE 'EUR' END), 0),
    'overdueByCurrency', COALESCE((SELECT jsonb_object_agg(currency, s) FROM ov), '{}'::jsonb),
    'deposits',    COALESCE((SELECT SUM(amount) FROM finance_transactions WHERE accounting_region = _region AND transaction_type = 'Anzahlung'), 0),
    'payments',    COALESCE((SELECT SUM(amount) FROM finance_transactions WHERE accounting_region = _region AND transaction_type = 'Zahlung'), 0),
    'contracts',   COALESCE((SELECT COUNT(*) FROM finance_contracts WHERE accounting_region = _region AND status = 'aktiv'), 0),
    'monthlyRates',COALESCE((SELECT SUM(monthly_rate) FROM finance_contracts WHERE accounting_region = _region AND status = 'aktiv'), 0)
  )
  WHERE can_access_finance();
$function$;