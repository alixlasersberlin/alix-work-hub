CREATE OR REPLACE FUNCTION public.collect_sync_cases()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_created int := 0;
  v_updated int := 0;
  v_closed  int := 0;
BEGIN
  CREATE TEMP TABLE _inv ON COMMIT DROP AS
  SELECT i.id, i.customer_id, i.customer_name, i.currency, i.balance, i.total,
         i.invoice_number, i.invoice_date, i.due_date, i.status,
         COALESCE(i.is_deposit,false) AS is_deposit, 'zoho'::text AS source
    FROM public.zoho_invoices i
   WHERE i.handed_over_to IS NULL
  UNION ALL
  SELECT r.id, r.customer_id, r.customer_name, r.currency, r.balance, r.total,
         r.invoice_number, r.invoice_date, r.due_date, r.status,
         COALESCE(r.is_deposit,false) AS is_deposit, 'zoho_recurring'::text AS source
    FROM public.zoho_recurring_invoices r
   WHERE r.handed_over_to IS NULL;

  CREATE TEMP TABLE _open ON COMMIT DROP AS
  SELECT
    COALESCE(NULLIF(i.customer_id,''), i.customer_name) AS customer_key,
    MAX(i.customer_name) AS customer_name,
    MAX(COALESCE(i.currency,'EUR')) AS currency,
    SUM(COALESCE(i.balance,0)) AS open_amount,
    SUM(CASE WHEN i.due_date < CURRENT_DATE THEN COALESCE(i.balance,0) ELSE 0 END) AS overdue_amount,
    MIN(i.due_date) AS oldest_due_date,
    GREATEST(0, COALESCE(MAX(CURRENT_DATE - i.due_date),0))::int AS max_days_overdue
  FROM _inv i
  WHERE COALESCE(i.balance,0) > 0.009
    AND COALESCE(i.status,'') NOT IN ('void','draft','cancelled')
    AND COALESCE(i.customer_name,'') <> ''
  GROUP BY 1;

  INSERT INTO public.collect_cases (customer_key, customer_name, currency, open_amount, overdue_amount,
    oldest_due_date, max_days_overdue, status)
  SELECT o.customer_key, o.customer_name, o.currency, o.open_amount, o.overdue_amount,
         o.oldest_due_date, o.max_days_overdue, 'active'
  FROM _open o
  ON CONFLICT (customer_key) DO UPDATE SET
    customer_name = EXCLUDED.customer_name,
    currency = EXCLUDED.currency,
    open_amount = EXCLUDED.open_amount,
    overdue_amount = EXCLUDED.overdue_amount,
    oldest_due_date = EXCLUDED.oldest_due_date,
    max_days_overdue = EXCLUDED.max_days_overdue,
    status = CASE WHEN public.collect_cases.status IN ('inkasso','anwalt','insolvenz','kulanz','payment_plan')
                  THEN public.collect_cases.status ELSE 'active' END;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  UPDATE public.collect_cases c
     SET customer_id = cu.id
    FROM public.customers cu
   WHERE c.customer_id IS NULL
     AND cu.company_name = c.customer_name;

  UPDATE public.collect_cases c
     SET status = 'closed', open_amount = 0, overdue_amount = 0, ampel = 'gruen',
         stage_code = 'pre_due', max_days_overdue = 0
   WHERE c.status <> 'closed'
     AND NOT EXISTS (SELECT 1 FROM _open o WHERE o.customer_key = c.customer_key);
  GET DIAGNOSTICS v_closed = ROW_COUNT;

  DELETE FROM public.collect_case_items ci
   USING public.collect_cases c
   WHERE ci.case_id = c.id;

  INSERT INTO public.collect_case_items (case_id, invoice_id, invoice_number, invoice_date, due_date,
    total, balance, currency, days_overdue, is_deposit, source)
  SELECT DISTINCT ON (c.id, COALESCE(i.invoice_number,''))
         c.id, i.id, i.invoice_number, i.invoice_date, i.due_date,
         COALESCE(i.total,0), COALESCE(i.balance,0), COALESCE(i.currency,'EUR'),
         GREATEST(0, COALESCE(CURRENT_DATE - i.due_date, 0))::int,
         i.is_deposit, i.source
    FROM _inv i
    JOIN public.collect_cases c
      ON c.customer_key = COALESCE(NULLIF(i.customer_id,''), i.customer_name)
   WHERE COALESCE(i.balance,0) > 0.009
     AND COALESCE(i.status,'') NOT IN ('void','draft','cancelled')
   ORDER BY c.id, COALESCE(i.invoice_number,''), i.due_date ASC NULLS LAST, i.balance DESC;

  UPDATE public.collect_cases c
     SET stage_code = s.code,
         stage_day = s.day_offset,
         ampel = CASE WHEN c.status IN ('inkasso','anwalt','insolvenz') THEN 'schwarz' ELSE s.ampel END,
         fee_amount = COALESCE((SELECT SUM(x.fee_amount) FROM public.collect_stage_config x
                                 WHERE x.active AND x.day_offset <= c.max_days_overdue),0),
         interest_amount = ROUND(COALESCE(c.overdue_amount,0) * (COALESCE(s.interest_rate_pct,0)/100.0) * (GREATEST(c.max_days_overdue,0)/365.0), 2)
    FROM (
      SELECT cc.id, st.code, st.day_offset, st.ampel, st.interest_rate_pct
        FROM public.collect_cases cc
        CROSS JOIN LATERAL (
          SELECT sc.code, sc.day_offset, sc.ampel, sc.interest_rate_pct
            FROM public.collect_stage_config sc
           WHERE sc.active AND sc.day_offset <= GREATEST(cc.max_days_overdue, -7)
           ORDER BY sc.day_offset DESC LIMIT 1
        ) st
       WHERE cc.status <> 'closed'
    ) s
   WHERE s.id = c.id;

  UPDATE public.collect_cases c
     SET priority = r.rn
    FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY overdue_amount DESC, max_days_overdue DESC) rn
            FROM public.collect_cases WHERE status <> 'closed') r
   WHERE r.id = c.id;

  SELECT COUNT(*) INTO v_created FROM public.collect_cases WHERE status <> 'closed';

  RETURN jsonb_build_object('active_cases', v_created, 'upserted', v_updated, 'closed', v_closed);
END;
$function$;

CREATE OR REPLACE FUNCTION public.collect_sync_customer(p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_case_id uuid;
  v_name text; v_currency text; v_open numeric; v_overdue numeric;
  v_oldest date; v_days int;
BEGIN
  IF p_key IS NULL OR p_key = '' THEN RETURN; END IF;

  DROP TABLE IF EXISTS pg_temp._inv_one; CREATE TEMP TABLE _inv_one ON COMMIT DROP AS
  SELECT i.id, i.customer_name, i.currency, i.balance, i.total, i.invoice_number,
         i.invoice_date, i.due_date, i.status, COALESCE(i.is_deposit,false) AS is_deposit,
         'zoho'::text AS source
    FROM public.zoho_invoices i
   WHERE COALESCE(NULLIF(i.customer_id,''), i.customer_name) = p_key
     AND i.handed_over_to IS NULL
  UNION ALL
  SELECT r.id, r.customer_name, r.currency, r.balance, r.total, r.invoice_number,
         r.invoice_date, r.due_date, r.status, COALESCE(r.is_deposit,false),
         'zoho_recurring'::text
    FROM public.zoho_recurring_invoices r
   WHERE COALESCE(NULLIF(r.customer_id,''), r.customer_name) = p_key
     AND r.handed_over_to IS NULL;

  SELECT MAX(customer_name), MAX(COALESCE(currency,'EUR')),
         SUM(COALESCE(balance,0)),
         SUM(CASE WHEN due_date < CURRENT_DATE THEN COALESCE(balance,0) ELSE 0 END),
         MIN(due_date),
         GREATEST(0, COALESCE(MAX(CURRENT_DATE - due_date),0))::int
    INTO v_name, v_currency, v_open, v_overdue, v_oldest, v_days
    FROM _inv_one
   WHERE COALESCE(balance,0) > 0.009
     AND COALESCE(status,'') NOT IN ('void','draft','cancelled')
     AND COALESCE(customer_name,'') <> '';

  IF v_name IS NULL THEN
    UPDATE public.collect_cases
       SET status = 'closed', open_amount = 0, overdue_amount = 0, ampel = 'gruen',
           stage_code = 'pre_due', max_days_overdue = 0
     WHERE customer_key = p_key AND status <> 'closed'
     RETURNING id INTO v_case_id;
    IF v_case_id IS NOT NULL THEN
      DELETE FROM public.collect_case_items WHERE case_id = v_case_id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.collect_cases (customer_key, customer_name, currency, open_amount,
    overdue_amount, oldest_due_date, max_days_overdue, status)
  VALUES (p_key, v_name, v_currency, v_open, v_overdue, v_oldest, v_days, 'active')
  ON CONFLICT (customer_key) DO UPDATE SET
    customer_name = EXCLUDED.customer_name,
    currency = EXCLUDED.currency,
    open_amount = EXCLUDED.open_amount,
    overdue_amount = EXCLUDED.overdue_amount,
    oldest_due_date = EXCLUDED.oldest_due_date,
    max_days_overdue = EXCLUDED.max_days_overdue,
    status = CASE WHEN public.collect_cases.status IN ('inkasso','anwalt','insolvenz','kulanz','payment_plan')
                  THEN public.collect_cases.status ELSE 'active' END
  RETURNING id INTO v_case_id;

  UPDATE public.collect_cases c
     SET customer_id = cu.id
    FROM public.customers cu
   WHERE c.id = v_case_id AND c.customer_id IS NULL AND cu.company_name = c.customer_name;

  DELETE FROM public.collect_case_items WHERE case_id = v_case_id;

  INSERT INTO public.collect_case_items (case_id, invoice_id, invoice_number, invoice_date,
    due_date, total, balance, currency, days_overdue, is_deposit, source)
  SELECT DISTINCT ON (COALESCE(i.invoice_number,''))
         v_case_id, i.id, i.invoice_number, i.invoice_date, i.due_date,
         COALESCE(i.total,0), COALESCE(i.balance,0), COALESCE(i.currency,'EUR'),
         GREATEST(0, COALESCE(CURRENT_DATE - i.due_date, 0))::int, i.is_deposit, i.source
    FROM _inv_one i
   WHERE COALESCE(i.balance,0) > 0.009
     AND COALESCE(i.status,'') NOT IN ('void','draft','cancelled')
   ORDER BY COALESCE(i.invoice_number,''), i.due_date ASC NULLS LAST, i.balance DESC;

  UPDATE public.collect_cases c
     SET stage_code = st.code,
         stage_day = st.day_offset,
         ampel = CASE WHEN c.status IN ('inkasso','anwalt','insolvenz') THEN 'schwarz' ELSE st.ampel END,
         fee_amount = COALESCE((SELECT SUM(x.fee_amount) FROM public.collect_stage_config x
                                 WHERE x.active AND x.day_offset <= c.max_days_overdue),0),
         interest_amount = ROUND(COALESCE(c.overdue_amount,0) * (COALESCE(st.interest_rate_pct,0)/100.0) * (GREATEST(c.max_days_overdue,0)/365.0), 2)
    FROM LATERAL (
      SELECT sc.code, sc.day_offset, sc.ampel, sc.interest_rate_pct
        FROM public.collect_stage_config sc
       WHERE sc.active AND sc.day_offset <= GREATEST(v_days, -7)
       ORDER BY sc.day_offset DESC LIMIT 1
    ) st
   WHERE c.id = v_case_id AND c.status <> 'closed';

  DROP TABLE IF EXISTS _inv_one;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fibu_light_open_items()
 RETURNS TABLE(id uuid, invoice_number text, legal_invoice_number text, customer_id text, customer_name text, invoice_date date, due_date date, total numeric, balance numeric, paid numeric, currency text, status text, payment_status text, zoho_invoice_id text, source_system text, days_overdue integer, dunning_level smallint, last_action_at timestamp with time zone, last_action text, case_active boolean, case_reason text, case_note text, case_pause_until date, plan_id uuid, plan_installments smallint, next_rate_amount numeric, next_rate_due date, next_action_level smallint, escalation_stage text, escalation_at timestamp with time zone, escalation_note text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH rules AS (SELECT level, offset_days FROM public.op_light_dunning_rules WHERE active)
  SELECT i.id, i.invoice_number, i.legal_invoice_number, i.customer_id, i.customer_name,
         i.invoice_date, i.due_date, i.total, i.balance,
         greatest(coalesce(i.total,0) - coalesce(i.balance,0), 0) AS paid,
         i.currency, i.status, i.payment_status, i.zoho_invoice_id, i.source_system,
         CASE WHEN i.due_date IS NULL THEN 0 ELSE (current_date - i.due_date) END AS days_overdue,
         coalesce(d.max_level, 0)::smallint AS dunning_level,
         d.last_sent AS last_action_at,
         CASE coalesce(d.max_level, 0)
           WHEN 1 THEN 'Zahlungserinnerung' WHEN 2 THEN '1. Mahnung'
           WHEN 3 THEN '2. Mahnung' WHEN 4 THEN 'Letzte Mahnung' ELSE NULL END AS last_action,
         (c.action = 'set' AND (c.pause_until IS NULL OR c.pause_until >= current_date)) AS case_active,
         CASE WHEN c.action = 'set' THEN c.reason END AS case_reason,
         CASE WHEN c.action = 'set' THEN c.note END AS case_note,
         CASE WHEN c.action = 'set' THEN c.pause_until END AS case_pause_until,
         p.id AS plan_id, p.installment_count AS plan_installments,
         r.amount AS next_rate_amount, r.due_date AS next_rate_due,
         CASE
           WHEN i.handed_over_to IS NOT NULL THEN 0::smallint
           WHEN i.due_date IS NULL OR (current_date - i.due_date) <= 0 THEN 0::smallint
           ELSE least(4, greatest(
                  coalesce(d.max_level, 0) + 1,
                  coalesce((SELECT max(rl.level) FROM rules rl
                            WHERE (current_date - i.due_date) >= rl.offset_days), 0) ))::smallint
         END AS next_action_level,
         CASE WHEN e.action = 'set' THEN e.stage END AS escalation_stage,
         CASE WHEN e.action = 'set' THEN e.created_at END AS escalation_at,
         CASE WHEN e.action = 'set' THEN e.note END AS escalation_note
  FROM public.zoho_invoices i
  LEFT JOIN LATERAL (
    SELECT max(l.level) AS max_level, max(l.sent_at) AS last_sent
    FROM public.op_light_dunning_log l
    WHERE l.invoice_id = i.id AND l.send_status = 'sent'
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT ce.action, ce.reason, ce.note, ce.pause_until
    FROM public.op_light_case_events ce
    WHERE ce.invoice_id = i.id ORDER BY ce.created_at DESC LIMIT 1
  ) c ON true
  LEFT JOIN LATERAL (
    SELECT es.action, es.stage, es.created_at, es.note
    FROM public.op_light_escalations es
    WHERE es.invoice_id = i.id ORDER BY es.created_at DESC LIMIT 1
  ) e ON true
  LEFT JOIN LATERAL (
    SELECT pl.id, pl.installment_count FROM public.op_light_installment_plans pl
    WHERE pl.invoice_id = i.id AND pl.status = 'active'
    ORDER BY pl.created_at DESC LIMIT 1
  ) p ON true
  LEFT JOIN LATERAL (
    SELECT it.amount, it.due_date FROM public.op_light_installments it
    WHERE it.plan_id = p.id AND it.paid_at IS NULL
    ORDER BY it.due_date LIMIT 1
  ) r ON true
  WHERE public.can_use_fibu_light()
    AND coalesce(i.balance, 0) > 0.009
    AND lower(coalesce(i.status, '')) NOT IN ('draft','entwurf','void','storniert','cancelled')
  ORDER BY i.due_date NULLS LAST, i.invoice_number;
$function$;

-- Echtzeit-Abgleich der COLLECT-Fälle auch bei Änderung des Abgabe-Kennzeichens
DROP TRIGGER IF EXISTS trg_collect_realtime_invoices_handover ON public.zoho_invoices;
CREATE TRIGGER trg_collect_realtime_invoices_handover
AFTER UPDATE OF handed_over_to ON public.zoho_invoices
FOR EACH ROW WHEN (OLD.handed_over_to IS DISTINCT FROM NEW.handed_over_to)
EXECUTE FUNCTION public.collect_invoice_realtime_sync();

DROP TRIGGER IF EXISTS trg_collect_realtime_recurring_handover ON public.zoho_recurring_invoices;
CREATE TRIGGER trg_collect_realtime_recurring_handover
AFTER UPDATE OF handed_over_to ON public.zoho_recurring_invoices
FOR EACH ROW WHEN (OLD.handed_over_to IS DISTINCT FROM NEW.handed_over_to)
EXECUTE FUNCTION public.collect_invoice_realtime_sync();

-- Offene Posten Light: Abgabe-Kennzeichen der offenen Rechnungen
CREATE OR REPLACE FUNCTION public.fibu_light_handover_flags()
RETURNS TABLE (invoice_id uuid, handed_over_to text, handed_over_at date, handed_over_partner text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT i.id, i.handed_over_to, i.handed_over_at, i.handed_over_partner
    FROM public.zoho_invoices i
   WHERE public.can_use_fibu_light()
     AND i.handed_over_to IS NOT NULL
     AND coalesce(i.balance, 0) > 0.009;
$$;
REVOKE ALL ON FUNCTION public.fibu_light_handover_flags() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fibu_light_handover_flags() TO authenticated, service_role;

-- Gemeinsame Prüfung: Partner, wenn die Rechnung abgegeben ist; sonst NULL
CREATE OR REPLACE FUNCTION finance_handover_private.invoice_handover_partner(p_invoice_id text, p_invoice_number text)
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(NULLIF(btrim(x.handed_over_partner), ''),
                  CASE x.handed_over_to WHEN 'inkasso' THEN 'Inkasso' WHEN 'anwalt' THEN 'Anwalt' ELSE 'Insolvenzverwalter' END)
    FROM (
      SELECT handed_over_to, handed_over_partner FROM public.zoho_invoices
       WHERE handed_over_to IS NOT NULL
         AND ((p_invoice_id IS NOT NULL AND id::text = p_invoice_id)
           OR (p_invoice_id IS NULL AND p_invoice_number IS NOT NULL
               AND (invoice_number = p_invoice_number OR legal_invoice_number = p_invoice_number)))
      UNION ALL
      SELECT handed_over_to, handed_over_partner FROM public.zoho_recurring_invoices
       WHERE handed_over_to IS NOT NULL
         AND ((p_invoice_id IS NOT NULL AND id::text = p_invoice_id)
           OR (p_invoice_id IS NULL AND p_invoice_number IS NOT NULL
               AND (invoice_number = p_invoice_number OR legal_invoice_number = p_invoice_number)))
    ) x
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION finance_handover_private.invoice_handover_partner(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance_handover_private.invoice_handover_partner(text, text) TO service_role;

-- Rücklastschrift: Partner, wenn ALLE zugeordneten Rechnungen abgegeben sind; sonst NULL
CREATE OR REPLACE FUNCTION finance_handover_private.return_debit_handover(p_rd_id uuid, p_invoice_id text, p_invoice_number text)
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  WITH refs AS (
    SELECT a.invoice_id, a.invoice_number
      FROM public.bank_return_debit_allocations a
     WHERE a.return_debit_id = p_rd_id AND (a.invoice_id IS NOT NULL OR a.invoice_number IS NOT NULL)
  ), eff AS (
    SELECT invoice_id, invoice_number FROM refs
    UNION ALL
    SELECT p_invoice_id, p_invoice_number
     WHERE NOT EXISTS (SELECT 1 FROM refs) AND (p_invoice_id IS NOT NULL OR p_invoice_number IS NOT NULL)
  ), chk AS (
    SELECT finance_handover_private.invoice_handover_partner(e.invoice_id, e.invoice_number) AS partner FROM eff e
  )
  SELECT CASE WHEN count(*) > 0 AND count(*) = count(partner) THEN string_agg(DISTINCT partner, ', ') END FROM chk;
$$;
REVOKE ALL ON FUNCTION finance_handover_private.return_debit_handover(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finance_handover_private.return_debit_handover(uuid, text, text) TO service_role;

-- Rücklastschrift auf abgegebene Rechnung: bei Bestätigung keine Kundengebühr und kein Mahnprozess
CREATE OR REPLACE FUNCTION public.trg_return_debit_handover_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (NEW.status = 'bestaetigt' AND OLD.status IS DISTINCT FROM NEW.status) THEN
    IF finance_handover_private.return_debit_handover(NEW.id, NEW.invoice_id, NEW.invoice_number) IS NOT NULL THEN
      NEW.customer_fee := 0;
      NEW.charge_customer := false;
      NEW.reminder_process_started := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_return_debit_handover_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_return_debit_handover_guard ON public.bank_return_debits;
CREATE TRIGGER trg_return_debit_handover_guard
BEFORE INSERT OR UPDATE ON public.bank_return_debits
FOR EACH ROW EXECUTE FUNCTION public.trg_return_debit_handover_guard();

-- Keine Gerätesperre für abgegebene Rechnungen
CREATE OR REPLACE FUNCTION public.trg_device_lock_handover_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_partner text;
BEGIN
  IF NEW.status = 'aktiv' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'aktiv') THEN
    v_partner := finance_handover_private.invoice_handover_partner(NEW.invoice_id::text, NEW.invoice_number);
    IF v_partner IS NOT NULL THEN
      RAISE EXCEPTION 'Forderung ist an % abgegeben – für Rechnung % wird keine Gerätesperre ausgelöst.',
        v_partner, COALESCE(NEW.invoice_number, '');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_device_lock_handover_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_device_lock_handover_guard ON public.device_locks;
CREATE TRIGGER trg_device_lock_handover_guard
BEFORE INSERT OR UPDATE OF status ON public.device_locks
FOR EACH ROW EXECUTE FUNCTION public.trg_device_lock_handover_guard();

-- Keine Rücklastschrift-Gebührenrechnung, wenn die betroffene Forderung abgegeben ist
CREATE OR REPLACE FUNCTION public.trg_return_fee_invoice_handover_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_rd public.bank_return_debits%ROWTYPE; v_partner text; v_id uuid;
BEGIN
  BEGIN
    v_id := substring(NEW.zoho_invoice_id FROM 8)::uuid;
  EXCEPTION WHEN others THEN
    RETURN NEW;
  END;
  SELECT * INTO v_rd FROM public.bank_return_debits WHERE id = v_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_partner := finance_handover_private.return_debit_handover(v_rd.id, v_rd.invoice_id, v_rd.invoice_number);
  IF v_partner IS NOT NULL THEN
    RAISE EXCEPTION 'Forderung ist an % abgegeben – es wird keine Rücklastschriftgebühr berechnet.', v_partner;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_return_fee_invoice_handover_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_return_fee_invoice_handover_guard ON public.zoho_invoices;
CREATE TRIGGER trg_return_fee_invoice_handover_guard
BEFORE INSERT ON public.zoho_invoices
FOR EACH ROW WHEN (NEW.zoho_invoice_id LIKE 'rd-fee-%')
EXECUTE FUNCTION public.trg_return_fee_invoice_handover_guard();