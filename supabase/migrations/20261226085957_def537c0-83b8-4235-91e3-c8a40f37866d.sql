CREATE OR REPLACE FUNCTION public.ea_tariffs()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'booking', jsonb_build_object('sku', 'EA-TERM-PLUS', 'name', 'Online Terminplaner Studio Plus',
      'net_minor', 1995, 'tax_minor', 379, 'gross_minor', 2374, 'modules', jsonb_build_array('booking')),
    'anamnesis', jsonb_build_object('sku', 'EA-ANAM-PLUS', 'name', 'eAnamnese Plus',
      'net_minor', 1995, 'tax_minor', 379, 'gross_minor', 2374, 'modules', jsonb_build_array('anamnesis')),
    'booking-anamnesis', jsonb_build_object('sku', 'EA-PRO', 'name', 'PRO Paket – Online Terminplaner Studio & eAnamnese Plus',
      'net_minor', 2995, 'tax_minor', 569, 'gross_minor', 3564, 'modules', jsonb_build_array('booking', 'anamnesis')));
$function$;
REVOKE ALL ON FUNCTION public.ea_tariffs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea_tariffs() TO service_role;

DROP FUNCTION public.ea_prod_issue(text, text, integer, integer, integer, integer, date, date, text);
DROP FUNCTION public.ea_prod_issue_at(text, text, integer, integer, integer, integer, date, date, text, date);

CREATE FUNCTION public.ea_prod_issue_at(p_contract_id text, p_month text, p_expected_version integer, p_net_minor integer, p_tax_minor integer, p_gross_minor integer, p_period_start date, p_period_end date, p_package text, p_today date, p_article_sku text DEFAULT NULL, p_billable_days integer DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_contract jsonb; f jsonb; c public.customers%ROWTYPE; inv public.zoho_invoices%ROWTYPE;
  v_key text; v_marker text; v_tenant uuid; v_src text; v_max integer; v_last_status text; v_first date; v_last date;
  v_net numeric; v_tax numeric; v_gross numeric; v_num text; v_name text; v_due date;
  v_code text; t jsonb; v_item uuid; v_dim integer; v_expected integer; v_line jsonb; v_period text;
  blocked CONSTANT text := 'blocked';
BEGIN
  IF p_contract_id IS NULL OR p_month IS NULL OR p_expected_version IS NULL OR p_net_minor IS NULL OR p_tax_minor IS NULL
     OR p_gross_minor IS NULL OR p_period_start IS NULL OR p_period_end IS NULL OR p_package IS NULL OR p_today IS NULL
     OR length(p_contract_id) > 100 OR p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR length(btrim(p_package)) NOT BETWEEN 1 AND 120
     OR (p_article_sku IS NOT NULL AND p_billable_days IS NULL) THEN
    RAISE EXCEPTION 'EA_INVALID_INPUT';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('eanamnese:production'));
  v_key := 'ea-' || p_contract_id || '-' || p_month;
  v_marker := p_contract_id || ':' || p_month;

  SELECT * INTO inv FROM public.zoho_invoices WHERE source_system = 'internal' AND zoho_invoice_id = v_key;
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'invoice_id', inv.id, 'number', inv.invoice_number); END IF;
  IF EXISTS (SELECT 1 FROM public.integration_logs WHERE source = 'eanamnese:production' AND event = 'invoice' AND external_id = v_marker) THEN
    RETURN jsonb_build_object('outcome', blocked, 'reason', 'MARKER_WITHOUT_INVOICE');
  END IF;
  IF NOT coalesce((public.ea_settings()->'invoices_enabled') = 'true'::jsonb, false) THEN
    RETURN jsonb_build_object('outcome', blocked, 'reason', 'INVOICES_SWITCH_OFF');
  END IF;

  SELECT payload INTO v_contract FROM public.integration_logs
   WHERE source = 'eanamnese:production' AND event = 'contract' AND external_id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'CONTRACT_NOT_FOUND'); END IF;
  IF (v_contract->>'version')::integer IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('outcome', 'stale'); END IF;

  f := public.ea_prod_facts(v_contract->>'customer_number');
  IF f->>'status' <> 'matched' THEN RETURN jsonb_build_object('outcome', blocked, 'reason', upper('CUSTOMER_' || (f->>'status'))); END IF;
  IF f->>'customer_id' IS DISTINCT FROM v_contract->>'customer_id' THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'CUSTOMER_CHANGED'); END IF;
  IF NOT (f->'invoices')::boolean THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'CUSTOMER_NOT_RELEASED'); END IF;
  IF NOT (f->'domestic')::boolean THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'TAX_REVIEW_REQUIRED'); END IF;
  IF NOT (f->'recipient')::boolean THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'NO_RECIPIENT'); END IF;

  v_first := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_last := (v_first + interval '1 month' - interval '1 day')::date;
  v_dim := v_last - v_first + 1;
  IF p_month < '2027-01' THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'BEFORE_FIRST_BILLING_MONTH'); END IF;
  -- Keine Nachberechnung und keine Vorausrechnung: nur der laufende Monat.
  IF to_char(p_today, 'YYYY-MM') <> p_month THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'NOT_CURRENT_MONTH'); END IF;
  IF p_period_start < v_first OR p_period_end > v_last OR p_period_end < p_period_start OR p_today < p_period_start THEN
    RETURN jsonb_build_object('outcome', blocked, 'reason', 'PERIOD_INVALID');
  END IF;

  SELECT max((v->>'monthly_price_minor')::integer) INTO v_max FROM jsonb_array_elements(v_contract->'versions') v;
  v_last_status := v_contract->'versions'->-1->>'status';
  IF v_last_status IS NULL OR v_last_status = 'draft' THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'CONTRACT_DRAFT'); END IF;
  IF p_net_minor <= 0 OR p_tax_minor < 0 OR p_gross_minor <> p_net_minor + p_tax_minor OR v_max IS NULL OR p_net_minor > v_max
     OR NOT (p_tax_minor = round(p_net_minor * 19 / 100.0) OR p_net_minor = round(p_gross_minor * 100 / 119.0)) THEN
    RETURN jsonb_build_object('outcome', blocked, 'reason', 'AMOUNT_INVALID');
  END IF;

  v_period := 'Leistungszeitraum ' || to_char(p_period_start, 'DD.MM.YYYY') || ' – ' || to_char(p_period_end, 'DD.MM.YYYY');
  v_net := p_net_minor / 100.0; v_tax := p_tax_minor / 100.0; v_gross := p_gross_minor / 100.0;

  IF p_article_sku IS NULL THEN
    -- Individuell vereinbarter Vertrag: bestätigter Vertragspreis, bisherige Position. Unbekannte Pakete bleiben gesperrt.
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_contract->'versions') v WHERE public.ea_tariffs() ? (v->'package'->>'code')) THEN
      RETURN jsonb_build_object('outcome', blocked, 'reason', 'PACKAGE_UNKNOWN');
    END IF;
    v_line := jsonb_build_object('name', 'eAnamnese – ' || btrim(p_package), 'description', v_period,
      'unit', 'Monat', 'quantity', 1, 'rate', v_net, 'amount', v_net, 'discount', 0);
  ELSE
    -- Standardtarif: Paket, Module, Preis, anteilige Tage und Artikel müssen zum gespeicherten Vertrag passen.
    SELECT e.key, e.value INTO v_code, t FROM jsonb_each(public.ea_tariffs()) e WHERE e.value->>'sku' = p_article_sku;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'ARTICLE_UNKNOWN'); END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_contract->'versions') v
                    WHERE v->'package'->>'code' = v_code AND v->>'price_basis' = 'net'
                      AND (v->>'monthly_price_minor')::integer = (t->>'net_minor')::integer
                      AND v->'modules' @> t->'modules' AND t->'modules' @> v->'modules') THEN
      RETURN jsonb_build_object('outcome', blocked, 'reason', 'ARTICLE_MISMATCH');
    END IF;
    IF p_billable_days < 1 OR p_billable_days > v_dim OR (p_period_end - p_period_start + 1) < p_billable_days THEN
      RETURN jsonb_build_object('outcome', blocked, 'reason', 'PERIOD_INVALID');
    END IF;
    v_expected := CASE WHEN p_billable_days = v_dim THEN (t->>'net_minor')::integer
                       ELSE round((t->>'net_minor')::integer * p_billable_days / v_dim::numeric)::integer END;
    IF p_net_minor <> v_expected OR p_tax_minor <> round(p_net_minor * 19 / 100.0) THEN
      RETURN jsonb_build_object('outcome', blocked, 'reason', 'AMOUNT_INVALID');
    END IF;
    SELECT id INTO v_item FROM public.zoho_items
     WHERE source_system = 'manual' AND zoho_item_id = p_article_sku AND sku = p_article_sku AND status = 'active';
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'ARTICLE_MISSING'); END IF;
    v_line := jsonb_build_object('name', t->>'name', 'sku', p_article_sku, 'item_id', v_item,
      'description', v_period || CASE WHEN p_billable_days < v_dim THEN ' (' || p_billable_days || ' von ' || v_dim || ' Tagen)' ELSE '' END,
      'unit', 'Monat', 'quantity', CASE WHEN p_billable_days = v_dim THEN 1 ELSE round(p_billable_days / v_dim::numeric, 4) END,
      'rate', (t->>'net_minor')::integer / 100.0, 'amount', v_net, 'discount', 0);
  END IF;

  SELECT * INTO c FROM public.customers WHERE id = (f->>'customer_id')::uuid;
  SELECT id, zoho_source_system INTO v_tenant, v_src FROM public.tenants WHERE code = 'DE' AND is_active LIMIT 1;
  IF v_tenant IS NULL OR public.tenant_source_locked(v_src) THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'TENANT_BLOCKED'); END IF;

  v_due := p_today + 14;
  v_name := coalesce(nullif(btrim(c.company_name), ''), nullif(btrim(c.contact_name), ''), 'Kunde');

  INSERT INTO public.zoho_invoices (source_system, zoho_invoice_id, invoice_number, reference_number, customer_id,
    customer_name, billing_address, city, invoice_date, due_date, currency, total, balance, status, payment_status,
    tenant_id, accounting_region, raw_data)
  VALUES ('internal', v_key, NULL, 'eAnamnese ' || p_month, c.external_customer_id, v_name, c.billing_address,
    c.billing_address->>'city', p_today, v_due, 'EUR', v_gross, v_gross, 'draft', 'Offen', v_tenant, 'EU',
    jsonb_build_object(
      'created_from', 'eanamnese', 'contract_id', p_contract_id, 'studio_id', v_contract->>'studio_id',
      'billing_month', p_month, 'contract_version', p_expected_version, 'period_start', p_period_start, 'period_end', p_period_end,
      'customer_uuid', c.id, 'is_draft', false, 'finalized', true,
      'subtotal', v_net, 'tax_amount', v_tax, 'tax_rate', 19, 'notes', '', 'invoice_pdf_archive_version', 1,
      'eanamnese_tariff', CASE WHEN p_article_sku IS NULL THEN jsonb_build_object('kind', 'individual')
        ELSE jsonb_build_object('kind', 'standard', 'package_code', v_code, 'article_number', p_article_sku, 'article_id', v_item) END,
      'line_items', jsonb_build_array(v_line),
      'tenant_confirmation', jsonb_build_object('tenant', 'Alix Deutschland', 'source_system', 'zoho_eu_1', 'confirmed_at', now(), 'automatic', true)))
  RETURNING * INTO inv;

  v_num := 'RE-' || public.assign_invoice_number(inv.id);
  UPDATE public.zoho_invoices
     SET invoice_number = v_num, status = 'sent', raw_data = raw_data || jsonb_build_object('document_number', v_num)
   WHERE id = inv.id;

  INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
  VALUES ('eanamnese:production', 'invoice', v_marker, 'ok', 'production',
          jsonb_build_object('invoice_id', inv.id, 'number', v_num, 'contract_version', p_expected_version));
  INSERT INTO public.finance_audit_trail (module, entity_table, entity_id, action, new_data, user_id, accounting_region)
  VALUES ('eanamnese', 'zoho_invoices', inv.id, 'insert',
    jsonb_build_object('contract_id', p_contract_id, 'billing_month', p_month, 'number', v_num, 'net', v_net, 'tax', v_tax, 'gross', v_gross, 'due_date', v_due,
      'article_number', p_article_sku),
    NULL, 'EU');
  RETURN jsonb_build_object('outcome', 'created', 'invoice_id', inv.id, 'number', v_num);
END $function$;
REVOKE ALL ON FUNCTION public.ea_prod_issue_at(text, text, integer, integer, integer, integer, date, date, text, date, text, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ea_prod_issue(p_contract_id text, p_month text, p_expected_version integer, p_net_minor integer, p_tax_minor integer, p_gross_minor integer, p_period_start date, p_period_end date, p_package text, p_article_sku text DEFAULT NULL, p_billable_days integer DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  RETURN public.ea_prod_issue_at(p_contract_id, p_month, p_expected_version, p_net_minor, p_tax_minor, p_gross_minor,
    p_period_start, p_period_end, p_package, (now() AT TIME ZONE 'Europe/Berlin')::date, p_article_sku, p_billable_days);
END $function$;
REVOKE ALL ON FUNCTION public.ea_prod_issue(text, text, integer, integer, integer, integer, date, date, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea_prod_issue(text, text, integer, integer, integer, integer, date, date, text, text, integer) TO service_role;