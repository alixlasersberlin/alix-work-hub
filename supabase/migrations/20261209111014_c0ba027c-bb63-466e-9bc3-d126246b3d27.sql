-- 1) Feldgruppe "Forderung abgegeben"
ALTER TABLE public.zoho_invoices
  ADD COLUMN IF NOT EXISTS handed_over_to text,
  ADD COLUMN IF NOT EXISTS handed_over_at date,
  ADD COLUMN IF NOT EXISTS handed_over_partner text,
  ADD COLUMN IF NOT EXISTS handed_over_file_number text;
ALTER TABLE public.zoho_recurring_invoices
  ADD COLUMN IF NOT EXISTS handed_over_to text,
  ADD COLUMN IF NOT EXISTS handed_over_at date,
  ADD COLUMN IF NOT EXISTS handed_over_partner text,
  ADD COLUMN IF NOT EXISTS handed_over_file_number text;

ALTER TABLE public.zoho_invoices
  ADD CONSTRAINT zoho_invoices_handover_kind_chk CHECK (handed_over_to IS NULL OR handed_over_to IN ('inkasso','anwalt','insolvenzverwalter')),
  ADD CONSTRAINT zoho_invoices_handover_date_chk CHECK (handed_over_to IS NULL OR handed_over_at IS NOT NULL);
ALTER TABLE public.zoho_recurring_invoices
  ADD CONSTRAINT zoho_recurring_invoices_handover_kind_chk CHECK (handed_over_to IS NULL OR handed_over_to IN ('inkasso','anwalt','insolvenzverwalter')),
  ADD CONSTRAINT zoho_recurring_invoices_handover_date_chk CHECK (handed_over_to IS NULL OR handed_over_at IS NOT NULL);

CREATE INDEX IF NOT EXISTS zoho_invoices_handed_over_idx ON public.zoho_invoices (handed_over_to) WHERE handed_over_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS zoho_recurring_invoices_handed_over_idx ON public.zoho_recurring_invoices (handed_over_to) WHERE handed_over_to IS NOT NULL;

-- 2) Überfälligen Betrag ohne abgegebene Rechnungen neu berechnen (wie sync-zoho-to-finance)
CREATE OR REPLACE FUNCTION public.finance_recompute_overdue(p_customer_ids uuid[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.finance_accounts fa
     SET overdue_balance = s.overdue, updated_at = now()
    FROM (
      SELECT c.id AS customer_id,
             COALESCE(SUM(CASE WHEN u.due_date < CURRENT_DATE AND i.handed_over_to IS NULL
                               THEN COALESCE(u.balance, 0) ELSE 0 END), 0) AS overdue
        FROM public.customers c
        LEFT JOIN public.zoho_invoices i ON i.customer_id = c.external_customer_id
        LEFT JOIN public.zoho_unpaid_invoices u ON u.invoice_id = i.zoho_invoice_id
       WHERE c.id = ANY(p_customer_ids) AND c.external_customer_id IS NOT NULL
       GROUP BY c.id
    ) s
   WHERE fa.customer_id = s.customer_id;
$$;
REVOKE ALL ON FUNCTION public.finance_recompute_overdue(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_recompute_overdue(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.trg_invoice_handover_recompute()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.customer_id IS NOT NULL THEN
    PERFORM public.finance_recompute_overdue(
      ARRAY(SELECT c.id FROM public.customers c WHERE c.external_customer_id = NEW.customer_id));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_invoice_handover_recompute() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zoho_invoices_handover_recompute ON public.zoho_invoices;
CREATE TRIGGER trg_zoho_invoices_handover_recompute
AFTER UPDATE OF handed_over_to ON public.zoho_invoices
FOR EACH ROW
WHEN (OLD.handed_over_to IS DISTINCT FROM NEW.handed_over_to)
EXECUTE FUNCTION public.trg_invoice_handover_recompute();

-- 3) Feld setzen / entfernen (einzeln und mehrfach)
CREATE OR REPLACE FUNCTION public.finance_set_invoice_handover(
  p_items jsonb, p_to text, p_date date, p_partner text DEFAULT NULL, p_file_number text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_tenants uuid[];
  v_inv uuid[];
  v_rec uuid[];
  v_unpaid uuid[];
  v_requested int;
  v_done int := 0;
  v_n int;
  v_partner text := NULLIF(btrim(COALESCE(p_partner, '')), '');
  v_file text := NULLIF(btrim(COALESCE(p_file_number, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Nicht angemeldet'; END IF;
  IF NOT (public.can_access_finance() OR public.has_role('Buchhaltung Admin')
          OR public.has_role('Buchhaltung EU') OR public.has_role('Buchhaltung CH')) THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;
  IF p_to IS NOT NULL AND p_to NOT IN ('inkasso','anwalt','insolvenzverwalter') THEN
    RAISE EXCEPTION 'Ungültiger Wert für "Abgegeben an"';
  END IF;
  IF p_to IS NOT NULL AND p_date IS NULL THEN RAISE EXCEPTION 'Abgabedatum fehlt'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Keine Rechnung ausgewählt';
  END IF;
  IF jsonb_array_length(p_items) > 500 THEN RAISE EXCEPTION 'Zu viele Rechnungen auf einmal (max. 500)'; END IF;
  IF length(COALESCE(v_partner, '')) > 200 OR length(COALESCE(v_file, '')) > 200 THEN
    RAISE EXCEPTION 'Partner oder Aktenzeichen zu lang';
  END IF;

  v_admin := public.is_admin();
  v_tenants := public.user_active_tenant_ids();

  SELECT COALESCE(array_agg(DISTINCT (e->>'id')::uuid) FILTER (WHERE e->>'source' = 'invoice'), '{}'),
         COALESCE(array_agg(DISTINCT (e->>'id')::uuid) FILTER (WHERE e->>'source' = 'recurring'), '{}'),
         COALESCE(array_agg(DISTINCT (e->>'id')::uuid) FILTER (WHERE e->>'source' = 'unpaid'), '{}')
    INTO v_inv, v_rec, v_unpaid
    FROM jsonb_array_elements(p_items) e;

  -- Offene-Posten-Zeilen sind Spiegelungen: echte Rechnung auflösen
  IF cardinality(v_unpaid) > 0 THEN
    SELECT COALESCE(array_agg(i.id), '{}') INTO v_inv
      FROM (
        SELECT unnest(v_inv) AS id
        UNION
        SELECT i2.id FROM public.zoho_unpaid_invoices u
          JOIN public.zoho_invoices i2 ON i2.zoho_invoice_id = u.invoice_id
         WHERE u.id = ANY(v_unpaid)
      ) i;
    SELECT count(*) INTO v_n FROM public.zoho_unpaid_invoices u
      JOIN public.zoho_invoices i2 ON i2.zoho_invoice_id = u.invoice_id WHERE u.id = ANY(v_unpaid);
    IF v_n < cardinality(v_unpaid) THEN RAISE EXCEPTION 'Rechnung zu einem offenen Posten nicht gefunden'; END IF;
  END IF;

  v_requested := cardinality(v_inv) + cardinality(v_rec);
  IF v_requested = 0 THEN RAISE EXCEPTION 'Keine Rechnung ausgewählt'; END IF;

  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  SELECT v_uid, CASE WHEN p_to IS NULL THEN 'invoice_handover_cleared' ELSE 'invoice_handover_set' END,
         'finance', x.id::text,
         jsonb_build_object('table', x.tbl, 'invoice_number', x.invoice_number,
           'previous', jsonb_build_object('to', x.handed_over_to, 'date', x.handed_over_at,
                                          'partner', x.handed_over_partner, 'file_number', x.handed_over_file_number),
           'new', jsonb_build_object('to', p_to, 'date', CASE WHEN p_to IS NULL THEN NULL ELSE p_date END,
                                     'partner', CASE WHEN p_to IS NULL THEN NULL ELSE v_partner END,
                                     'file_number', CASE WHEN p_to IS NULL THEN NULL ELSE v_file END))
    FROM (
      SELECT 'zoho_invoices' tbl, id, invoice_number, handed_over_to, handed_over_at, handed_over_partner, handed_over_file_number
        FROM public.zoho_invoices WHERE id = ANY(v_inv) AND (v_admin OR tenant_id = ANY(v_tenants))
      UNION ALL
      SELECT 'zoho_recurring_invoices', id, invoice_number, handed_over_to, handed_over_at, handed_over_partner, handed_over_file_number
        FROM public.zoho_recurring_invoices WHERE id = ANY(v_rec) AND (v_admin OR tenant_id = ANY(v_tenants))
    ) x;

  UPDATE public.zoho_invoices
     SET handed_over_to = p_to,
         handed_over_at = CASE WHEN p_to IS NULL THEN NULL ELSE p_date END,
         handed_over_partner = CASE WHEN p_to IS NULL THEN NULL ELSE v_partner END,
         handed_over_file_number = CASE WHEN p_to IS NULL THEN NULL ELSE v_file END
   WHERE id = ANY(v_inv) AND (v_admin OR tenant_id = ANY(v_tenants));
  GET DIAGNOSTICS v_n = ROW_COUNT; v_done := v_done + v_n;

  UPDATE public.zoho_recurring_invoices
     SET handed_over_to = p_to,
         handed_over_at = CASE WHEN p_to IS NULL THEN NULL ELSE p_date END,
         handed_over_partner = CASE WHEN p_to IS NULL THEN NULL ELSE v_partner END,
         handed_over_file_number = CASE WHEN p_to IS NULL THEN NULL ELSE v_file END
   WHERE id = ANY(v_rec) AND (v_admin OR tenant_id = ANY(v_tenants));
  GET DIAGNOSTICS v_n = ROW_COUNT; v_done := v_done + v_n;

  IF v_done < v_requested THEN
    RAISE EXCEPTION 'Mindestens eine Rechnung wurde nicht gefunden oder gehört nicht zu Ihren Firmen – nichts geändert';
  END IF;

  RETURN jsonb_build_object('updated', v_done);
END;
$$;
REVOKE ALL ON FUNCTION public.finance_set_invoice_handover(jsonb, text, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_set_invoice_handover(jsonb, text, date, text, text) TO authenticated, service_role;

-- 4) Recht & Inkasso: Fall anlegen und Rechnungen kennzeichnen in einem Schritt
CREATE OR REPLACE FUNCTION public.collect_handover_case(
  p_customer_id uuid, p_kind text, p_date date, p_items jsonb,
  p_partner text DEFAULT NULL, p_file_number text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_cust record;
  v_to text;
  v_inv uuid[];
  v_rec uuid[];
  v_ok int;
  v_claim numeric;
  v_numbers text;
  v_partner text := NULLIF(btrim(COALESCE(p_partner, '')), '');
  v_file text := NULLIF(btrim(COALESCE(p_file_number, '')), '');
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Nicht angemeldet'; END IF;
  IF p_kind NOT IN ('inkasso','anwalt','mahnbescheid','klage','vollstreckung','insolvenz') THEN
    RAISE EXCEPTION 'Ungültige Art';
  END IF;
  IF p_date IS NULL THEN RAISE EXCEPTION 'Abgabedatum fehlt'; END IF;
  SELECT id, external_customer_id, COALESCE(NULLIF(company_name, ''), contact_name) AS name
    INTO v_cust FROM public.customers WHERE id = p_customer_id;
  IF v_cust.id IS NULL THEN RAISE EXCEPTION 'Kunde nicht gefunden'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Bitte mindestens eine Rechnung ankreuzen';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT (e->>'id')::uuid) FILTER (WHERE e->>'source' = 'invoice'), '{}'),
         COALESCE(array_agg(DISTINCT (e->>'id')::uuid) FILTER (WHERE e->>'source' = 'recurring'), '{}')
    INTO v_inv, v_rec FROM jsonb_array_elements(p_items) e;
  IF cardinality(v_inv) + cardinality(v_rec) <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Ungültige Rechnungsauswahl';
  END IF;

  -- Jede Rechnung muss zu genau diesem Kunden gehören
  SELECT count(*), COALESCE(sum(bal), 0), string_agg(nr, ', ' ORDER BY nr)
    INTO v_ok, v_claim, v_numbers
    FROM (
      SELECT COALESCE(balance, 0) bal, invoice_number nr FROM public.zoho_invoices
       WHERE id = ANY(v_inv) AND customer_id IN (v_cust.external_customer_id, v_cust.id::text)
      UNION ALL
      SELECT COALESCE(balance, 0), invoice_number FROM public.zoho_recurring_invoices
       WHERE id = ANY(v_rec) AND customer_id IN (v_cust.external_customer_id, v_cust.id::text)
    ) x;
  IF v_ok <> cardinality(v_inv) + cardinality(v_rec) THEN
    RAISE EXCEPTION 'Mindestens eine Rechnung gehört nicht zu diesem Kunden';
  END IF;

  v_to := CASE p_kind WHEN 'inkasso' THEN 'inkasso' WHEN 'insolvenz' THEN 'insolvenzverwalter' ELSE 'anwalt' END;
  -- prüft Rolle und Firmenzugriff, protokolliert und setzt die Felder
  PERFORM public.finance_set_invoice_handover(p_items, v_to, p_date, v_partner, v_file);

  IF p_kind = 'insolvenz' THEN
    INSERT INTO public.collect_insolvencies (customer_id, customer_name, administrator_name, file_number, claim_amount, registered_at, note, created_by)
    VALUES (v_cust.id, v_cust.name, v_partner, v_file, v_claim, p_date, 'Rechnungen: ' || v_numbers, v_uid)
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.collect_legal_cases (customer_id, customer_name, kind, partner_name, file_number, claim_amount, status, handed_over_at, note, created_by)
    VALUES (v_cust.id, v_cust.name, p_kind, v_partner, v_file, v_claim, 'open', p_date, 'Rechnungen: ' || v_numbers, v_uid)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'invoices', v_ok, 'claim_amount', v_claim);
END;
$$;
REVOKE ALL ON FUNCTION public.collect_handover_case(uuid, text, date, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_handover_case(uuid, text, date, jsonb, text, text) TO authenticated, service_role;

-- 5) Welche Mahnungen enthalten abgegebene Rechnungen? (Rechte des Aufrufers)
CREATE OR REPLACE FUNCTION public.finance_reminder_handover(p_reminder_ids uuid[])
RETURNS TABLE (reminder_id uuid, invoice_number text, handed_over_to text, handed_over_partner text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT it.reminder_id, i.invoice_number, i.handed_over_to, i.handed_over_partner
    FROM public.finance_reminder_items it
    JOIN public.finance_transactions t ON t.id = it.transaction_id AND t.reference LIKE 'zoho:invoice:%'
    JOIN public.zoho_invoices i ON i.zoho_invoice_id = split_part(t.reference, ':', 4)
   WHERE it.reminder_id = ANY(p_reminder_ids) AND i.handed_over_to IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.finance_reminder_handover(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_reminder_handover(uuid[]) TO authenticated, service_role;

-- 6) Mahnentwürfe: Admin und Super Admin dürfen löschen (versendete nur Super Admin)
DROP POLICY IF EXISTS finance_reminders_delete ON public.finance_reminders;
CREATE POLICY finance_reminders_delete ON public.finance_reminders
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role('Super Admin')) OR ((SELECT public.is_admin()) AND status = 'Entwurf'));

-- 7) ALIX COLLECT Kacheln: abgegebene Rechnungen mitzählen
CREATE OR REPLACE FUNCTION public.collect_dashboard_kpis()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE res jsonb;
BEGIN
  IF NOT public.can_access_finance() THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  WITH inv AS (
    SELECT COALESCE(balance,0) bal, COALESCE(total,0) tot, due_date, invoice_date, last_payment_date, payment_status, status
      FROM public.zoho_invoices
     WHERE COALESCE(status,'') NOT IN ('void','draft','cancelled')
  ), open_inv AS (
    SELECT * FROM inv WHERE bal > 0.009
  ), ho AS (
    SELECT handed_over_to k, customer_id, COALESCE(balance,0) bal FROM public.zoho_invoices WHERE handed_over_to IS NOT NULL
    UNION ALL
    SELECT handed_over_to, customer_id, COALESCE(balance,0) FROM public.zoho_recurring_invoices WHERE handed_over_to IS NOT NULL
  )
  SELECT jsonb_build_object(
    'open_total', (SELECT COALESCE(SUM(bal),0) FROM open_inv),
    'overdue_total', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date < CURRENT_DATE),
    'due_today', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date = CURRENT_DATE),
    'bucket_1_7', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE CURRENT_DATE - due_date BETWEEN 1 AND 7),
    'bucket_8_14', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE CURRENT_DATE - due_date BETWEEN 8 AND 14),
    'bucket_15_30', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE CURRENT_DATE - due_date BETWEEN 15 AND 30),
    'bucket_31_60', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE CURRENT_DATE - due_date BETWEEN 31 AND 60),
    'bucket_60_plus', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE CURRENT_DATE - due_date > 60),
    'not_due', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date > CURRENT_DATE),
    'incoming_today', (SELECT COALESCE(SUM(tot-bal),0) FROM inv WHERE last_payment_date = CURRENT_DATE),
    'avg_payment_days', (SELECT ROUND(AVG(last_payment_date - invoice_date)::numeric,1) FROM inv
                          WHERE last_payment_date IS NOT NULL AND invoice_date IS NOT NULL AND bal <= 0.009),
    'dso', (SELECT CASE WHEN COALESCE(SUM(tot),0) = 0 THEN 0
                        ELSE ROUND((SELECT COALESCE(SUM(bal),0) FROM open_inv) / (SUM(tot)/365.0), 1) END
              FROM inv WHERE invoice_date >= CURRENT_DATE - 365),
    'payment_rate_pct', (SELECT CASE WHEN COUNT(*) = 0 THEN 0
                                ELSE ROUND(100.0 * COUNT(*) FILTER (WHERE bal <= 0.009) / COUNT(*),1) END FROM inv),
    'cases_active', (SELECT COUNT(*) FROM public.collect_cases WHERE status <> 'closed'),
    'cases_inkasso', (SELECT COUNT(*) FROM public.collect_cases WHERE status = 'inkasso')
                     + (SELECT COUNT(DISTINCT customer_id) FROM ho WHERE k = 'inkasso'),
    'cases_anwalt', (SELECT COUNT(*) FROM public.collect_cases WHERE status = 'anwalt')
                     + (SELECT COUNT(DISTINCT customer_id) FROM ho WHERE k = 'anwalt'),
    'cases_insolvenz', (SELECT COUNT(*) FROM public.collect_cases WHERE status = 'insolvenz')
                     + (SELECT COUNT(DISTINCT customer_id) FROM ho WHERE k = 'insolvenzverwalter'),
    'amount_inkasso', (SELECT COALESCE(SUM(open_amount),0) FROM public.collect_cases WHERE status = 'inkasso')
                     + (SELECT COALESCE(SUM(bal),0) FROM ho WHERE k = 'inkasso'),
    'amount_anwalt', (SELECT COALESCE(SUM(open_amount),0) FROM public.collect_cases WHERE status = 'anwalt')
                     + (SELECT COALESCE(SUM(bal),0) FROM ho WHERE k = 'anwalt'),
    'amount_insolvenz', (SELECT COALESCE(SUM(open_amount),0) FROM public.collect_cases WHERE status = 'insolvenz')
                     + (SELECT COALESCE(SUM(bal),0) FROM ho WHERE k = 'insolvenzverwalter'),
    'expected_7', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7),
    'expected_30', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30),
    'expected_90', (SELECT COALESCE(SUM(bal),0) FROM open_inv WHERE due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 90)
  ) INTO res;

  RETURN res;
END;
$function$;