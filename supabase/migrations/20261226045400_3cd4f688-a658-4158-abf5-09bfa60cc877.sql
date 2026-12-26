CREATE UNIQUE INDEX IF NOT EXISTS ea_production_identity
  ON public.integration_logs (source, event, external_id)
  WHERE source = 'eanamnese:production' AND event IN ('event','binding','contract','invoice');

CREATE UNIQUE INDEX IF NOT EXISTS email_send_log_eanamnese_once
  ON public.email_send_log (source_id) WHERE template = 'eanamnese-invoice';

-- Schalter und Kundenfreigaben: lesen nur Admin, ändern nur Super Admin.
CREATE POLICY ea_settings_scope ON public.app_settings
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (key <> 'eanamnese' OR (SELECT public.is_admin()))
  WITH CHECK (key <> 'eanamnese' OR (SELECT public.has_role('Super Admin')));

-- Fehlende oder unlesbare Einstellung bedeutet: alles aus.
CREATE OR REPLACE FUNCTION public.ea_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  BEGIN
    SELECT value::jsonb INTO v FROM public.app_settings WHERE key = 'eanamnese';
  EXCEPTION WHEN OTHERS THEN v := NULL; END;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN '{}'::jsonb; END IF;
  RETURN v;
END $$;

-- Kundenzuordnung ausschließlich über die exakte Ext. Kunden-ID; nur für freigegebene Kunden.
CREATE OR REPLACE FUNCTION public.ea_prod_facts(p_customer_number text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s jsonb := public.ea_settings(); a jsonb; c public.customers%ROWTYPE; n integer;
  v_notes_on boolean; v_inv_on boolean; v_notes boolean; v_inv boolean; v_country text; v_domestic boolean;
BEGIN
  IF p_customer_number IS NULL OR length(p_customer_number) = 0 OR length(p_customer_number) > 64 THEN
    RETURN jsonb_build_object('status', 'unknown');
  END IF;
  v_notes_on := coalesce((s->'notes_enabled') = 'true'::jsonb, false);
  v_inv_on := coalesce((s->'invoices_enabled') = 'true'::jsonb, false);
  IF NOT (v_notes_on OR v_inv_on) THEN RETURN jsonb_build_object('status', 'disabled'); END IF;
  a := CASE WHEN jsonb_typeof(s->'customers') = 'object' THEN s->'customers'->p_customer_number END;
  v_notes := v_notes_on AND coalesce((a->'notes') = 'true'::jsonb, false);
  v_inv := v_inv_on AND coalesce((a->'invoices') = 'true'::jsonb, false);
  IF NOT (v_notes OR v_inv) THEN RETURN jsonb_build_object('status', 'not_authorized'); END IF;

  SELECT count(*) INTO n FROM public.customers WHERE external_customer_id = p_customer_number;
  IF n = 0 THEN RETURN jsonb_build_object('status', 'unknown'); END IF;
  IF n > 1 THEN RETURN jsonb_build_object('status', 'ambiguous'); END IF;
  SELECT * INTO c FROM public.customers WHERE external_customer_id = p_customer_number;
  IF public.tenant_source_locked(c.source_system) THEN RETURN jsonb_build_object('status', 'tenant_blocked'); END IF;

  v_country := upper(btrim(coalesce(c.billing_address->>'country', c.billing_address->>'country_code', '')));
  v_domestic := c.accounting_region = 'EU'
    AND (v_country IN ('DE', 'DEU', 'DEUTSCHLAND', 'GERMANY')
         OR (v_country = '' AND coalesce((a->'domestic_confirmed') = 'true'::jsonb, false)));
  RETURN jsonb_build_object('status', 'matched', 'customer_id', c.id, 'write_note', v_notes, 'invoices', v_inv,
    'recipient', coalesce(btrim(c.email), '') ~ '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$', 'domestic', v_domestic);
END $$;

CREATE OR REPLACE FUNCTION public.ea_prod_lookup(p_customer_number text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  RETURN public.ea_prod_facts(p_customer_number);
END $$;

-- Vertragsstand und Kundenvermerk gemeinsam oder gar nicht.
CREATE OR REPLACE FUNCTION public.ea_prod_commit(
  p_event_id text, p_event_hash text, p_studio_id text, p_customer_number text, p_customer_id uuid,
  p_contract_id text, p_expected_version integer, p_contract jsonb, p_result jsonb, p_note text, p_write_note boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f jsonb; v_event jsonb; v_binding jsonb; v_contract jsonb; c public.customers%ROWTYPE;
  v_has_binding boolean; v_has_contract boolean; v_rows integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  IF p_event_id IS NULL OR p_event_hash IS NULL OR p_studio_id IS NULL OR p_customer_number IS NULL OR p_customer_id IS NULL
     OR p_contract_id IS NULL OR p_result IS NULL OR p_note IS NULL OR p_write_note IS NULL
     OR length(p_event_id) > 100 OR length(p_studio_id) > 100 OR length(p_contract_id) > 100
     OR length(p_customer_number) > 64 OR length(p_event_hash) <> 64 OR length(p_note) NOT BETWEEN 1 AND 2000
     OR pg_column_size(p_result) > 65536 OR (p_contract IS NOT NULL AND pg_column_size(p_contract) > 262144) THEN
    RAISE EXCEPTION 'EA_INVALID_INPUT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('eanamnese:production'));

  -- Schalter, Kundenfreigabe und Zuordnung werden unter der Sperre erneut geprüft.
  f := public.ea_prod_facts(p_customer_number);
  IF f->>'status' <> 'matched' THEN RETURN jsonb_build_object('outcome', f->>'status'); END IF;
  IF (f->>'customer_id')::uuid IS DISTINCT FROM p_customer_id OR (f->'write_note')::boolean IS DISTINCT FROM p_write_note THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;

  SELECT payload INTO v_event FROM public.integration_logs
   WHERE source = 'eanamnese:production' AND event = 'event' AND external_id = p_event_id;
  IF FOUND THEN
    IF v_event->>'hash' = p_event_hash THEN RETURN jsonb_build_object('outcome', 'replayed', 'result', v_event->'result'); END IF;
    RETURN jsonb_build_object('outcome', 'idempotency_conflict');
  END IF;

  SELECT payload INTO v_binding FROM public.integration_logs
   WHERE source = 'eanamnese:production' AND event = 'binding' AND external_id = p_studio_id;
  v_has_binding := FOUND;
  IF v_has_binding AND v_binding->>'customer_number' IS DISTINCT FROM p_customer_number THEN
    RETURN jsonb_build_object('outcome', 'binding_conflict');
  END IF;

  SELECT payload INTO v_contract FROM public.integration_logs
   WHERE source = 'eanamnese:production' AND event = 'contract' AND external_id = p_contract_id;
  v_has_contract := FOUND;
  IF v_has_contract AND (v_contract->>'studio_id' IS DISTINCT FROM p_studio_id
       OR v_contract->>'customer_number' IS DISTINCT FROM p_customer_number
       OR v_contract->>'customer_id' IS DISTINCT FROM p_customer_id::text) THEN
    RETURN jsonb_build_object('outcome', 'binding_conflict');
  END IF;
  IF (CASE WHEN v_has_contract THEN (v_contract->>'version')::integer END) IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;
  IF p_contract IS NOT NULL AND (p_contract->>'customer_id' IS DISTINCT FROM p_customer_id::text
       OR p_contract->>'customer_number' IS DISTINCT FROM p_customer_number
       OR p_contract->>'studio_id' IS DISTINCT FROM p_studio_id) THEN
    RAISE EXCEPTION 'EA_INVALID_INPUT';
  END IF;
  IF NOT v_has_contract AND p_contract IS NULL THEN RAISE EXCEPTION 'EA_INVALID_INPUT'; END IF;

  IF NOT v_has_binding THEN
    INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
    VALUES ('eanamnese:production', 'binding', p_studio_id, 'ok', 'production', jsonb_build_object('customer_number', p_customer_number));
  END IF;
  IF p_contract IS NOT NULL THEN
    IF v_has_contract THEN
      UPDATE public.integration_logs SET payload = p_contract
       WHERE source = 'eanamnese:production' AND event = 'contract' AND external_id = p_contract_id;
    ELSE
      INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
      VALUES ('eanamnese:production', 'contract', p_contract_id, 'ok', 'production', p_contract);
    END IF;
  END IF;

  IF p_write_note THEN
    SELECT * INTO c FROM public.customers WHERE id = p_customer_id;
    INSERT INTO public.customer_notes (source_id, customer_id, source_customer_id, customer_email, customer_name, note, is_internal, metadata)
    VALUES ('eanamnese:' || p_contract_id, c.id, c.external_customer_id, c.email,
            coalesce(nullif(btrim(c.company_name), ''), nullif(btrim(c.contact_name), '')), p_note, true,
            jsonb_build_object('source', 'eanamnese', 'contract_id', p_contract_id, 'studio_id', p_studio_id,
              'contract_version', p_result->'contract'->'version', 'last_event_id', p_event_id, 'last_reported_at', now()))
    ON CONFLICT (source_id) DO UPDATE SET note = EXCLUDED.note, metadata = EXCLUDED.metadata
      WHERE customer_notes.customer_id = EXCLUDED.customer_id AND customer_notes.metadata->>'source' = 'eanamnese';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN RAISE EXCEPTION 'EA_NOTE_CONFLICT'; END IF;
  END IF;

  INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
  VALUES ('eanamnese:production', 'event', p_event_id, 'ok', 'production', jsonb_build_object('hash', p_event_hash, 'result', p_result));

  RETURN jsonb_build_object('outcome', 'committed', 'result', p_result);
END $$;

-- Höchstens eine Rechnung je Vertrag und Leistungsmonat. Das Datum ist kein Aufrufparameter der Serverfunktion.
CREATE OR REPLACE FUNCTION public.ea_prod_issue_at(
  p_contract_id text, p_month text, p_expected_version integer, p_net_minor integer, p_tax_minor integer, p_gross_minor integer,
  p_period_start date, p_period_end date, p_package text, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_contract jsonb; f jsonb; c public.customers%ROWTYPE; inv public.zoho_invoices%ROWTYPE;
  v_key text; v_marker text; v_tenant uuid; v_src text; v_max integer; v_last_status text; v_first date; v_last date;
  v_net numeric; v_tax numeric; v_gross numeric; v_num text; v_name text; v_due date;
  blocked CONSTANT text := 'blocked';
BEGIN
  IF p_contract_id IS NULL OR p_month IS NULL OR p_expected_version IS NULL OR p_net_minor IS NULL OR p_tax_minor IS NULL
     OR p_gross_minor IS NULL OR p_period_start IS NULL OR p_period_end IS NULL OR p_package IS NULL OR p_today IS NULL
     OR length(p_contract_id) > 100 OR p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR length(btrim(p_package)) NOT BETWEEN 1 AND 120 THEN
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

  SELECT * INTO c FROM public.customers WHERE id = (f->>'customer_id')::uuid;
  SELECT id, zoho_source_system INTO v_tenant, v_src FROM public.tenants WHERE code = 'DE' AND is_active LIMIT 1;
  IF v_tenant IS NULL OR public.tenant_source_locked(v_src) THEN RETURN jsonb_build_object('outcome', blocked, 'reason', 'TENANT_BLOCKED'); END IF;

  v_net := p_net_minor / 100.0; v_tax := p_tax_minor / 100.0; v_gross := p_gross_minor / 100.0;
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
      'line_items', jsonb_build_array(jsonb_build_object('name', 'eAnamnese – ' || btrim(p_package),
        'description', 'Leistungszeitraum ' || to_char(p_period_start, 'DD.MM.YYYY') || ' – ' || to_char(p_period_end, 'DD.MM.YYYY'),
        'quantity', 1, 'rate', v_net, 'amount', v_net, 'discount', 0)),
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
    jsonb_build_object('contract_id', p_contract_id, 'billing_month', p_month, 'number', v_num, 'net', v_net, 'tax', v_tax, 'gross', v_gross, 'due_date', v_due),
    NULL, 'EU');
  RETURN jsonb_build_object('outcome', 'created', 'invoice_id', inv.id, 'number', v_num);
END $$;

CREATE OR REPLACE FUNCTION public.ea_prod_issue(
  p_contract_id text, p_month text, p_expected_version integer, p_net_minor integer, p_tax_minor integer, p_gross_minor integer,
  p_period_start date, p_period_end date, p_package text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  RETURN public.ea_prod_issue_at(p_contract_id, p_month, p_expected_version, p_net_minor, p_tax_minor, p_gross_minor,
    p_period_start, p_period_end, p_package, (now() AT TIME ZONE 'Europe/Berlin')::date);
END $$;

REVOKE ALL ON FUNCTION public.ea_settings() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ea_prod_facts(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ea_prod_issue_at(text, text, integer, integer, integer, integer, date, date, text, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ea_prod_lookup(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ea_prod_commit(text, text, text, text, uuid, text, integer, jsonb, jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ea_prod_issue(text, text, integer, integer, integer, integer, date, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea_prod_lookup(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ea_prod_commit(text, text, text, text, uuid, text, integer, jsonb, jsonb, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.ea_prod_issue(text, text, integer, integer, integer, integer, date, date, text) TO service_role;