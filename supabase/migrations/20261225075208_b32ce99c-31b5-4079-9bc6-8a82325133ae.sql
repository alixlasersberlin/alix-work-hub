CREATE TABLE public.mediapaket_website_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_package_id uuid NOT NULL UNIQUE,
  customer_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled')),
  service_start date NOT NULL,
  net_amount numeric(10,2) NOT NULL DEFAULT 29.95 CHECK (net_amount > 0),
  tax_rate numeric(5,2) NOT NULL CHECK (tax_rate >= 0 AND tax_rate <= 100),
  currency text NOT NULL DEFAULT 'EUR',
  billed_cycles integer[] NOT NULL DEFAULT '{}',
  next_generate_on date,
  next_due_date date,
  project_id text,
  last_invoice_id uuid,
  last_error text,
  paused_at timestamptz,
  cancelled_at timestamptz,
  ended_on date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mediapaket_website_contracts_due_idx ON public.mediapaket_website_contracts (status, next_generate_on);
CREATE INDEX mediapaket_website_contracts_customer_idx ON public.mediapaket_website_contracts (customer_id);
CREATE INDEX mediapaket_website_contracts_tenant_idx ON public.mediapaket_website_contracts (tenant_id);
REVOKE ALL ON public.mediapaket_website_contracts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mediapaket_website_contracts TO service_role;
ALTER TABLE public.mediapaket_website_contracts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only website contracts" ON public.mediapaket_website_contracts FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE TRIGGER mediapaket_website_contracts_updated_at BEFORE UPDATE ON public.mediapaket_website_contracts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.mediapaket_website_oauth (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  token_ciphertext text,
  expires_at timestamptz,
  scope text,
  authorized_by uuid,
  authorized_at timestamptz,
  pending jsonb,
  refresh_lease_until timestamptz,
  verified_at timestamptz,
  verified_method text,
  last_error text,
  last_checked_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.mediapaket_website_oauth FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mediapaket_website_oauth TO service_role;
ALTER TABLE public.mediapaket_website_oauth ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only website oauth" ON public.mediapaket_website_oauth FOR ALL TO service_role USING (true) WITH CHECK (true);
INSERT INTO public.mediapaket_website_oauth (id) VALUES ('default');

-- Anniversary of the original day; 29 Feb falls on 28 Feb in non-leap years and returns to the 29th in leap years.
CREATE OR REPLACE FUNCTION public.mpw_cycle_due(p_start date, p_index integer)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (p_start + make_interval(years => p_index))::date;
$$;

CREATE OR REPLACE FUNCTION public.mpw_billing_refresh_next(p_contract uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k public.mediapaket_website_contracts%ROWTYPE; i integer := 0; v_due date;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  SELECT * INTO k FROM public.mediapaket_website_contracts WHERE id = p_contract FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF k.status = 'cancelled' THEN
    UPDATE public.mediapaket_website_contracts SET next_generate_on = NULL, next_due_date = NULL WHERE id = k.id; RETURN;
  END IF;
  WHILE i = ANY(k.billed_cycles) AND i < 200 LOOP i := i + 1; END LOOP;
  v_due := public.mpw_cycle_due(k.service_start, i);
  IF k.ended_on IS NOT NULL AND v_due > k.ended_on THEN
    UPDATE public.mediapaket_website_contracts SET next_generate_on = NULL, next_due_date = NULL WHERE id = k.id; RETURN;
  END IF;
  UPDATE public.mediapaket_website_contracts
     SET next_due_date = v_due, next_generate_on = CASE WHEN i = 0 THEN v_due ELSE v_due - 10 END
   WHERE id = k.id;
END $$;

-- One invoice per contract cycle; the unique invoice key makes a repeated call return the existing invoice.
CREATE OR REPLACE FUNCTION public.mpw_billing_issue(p_contract uuid, p_index integer, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k public.mediapaket_website_contracts%ROWTYPE;
  c public.customers%ROWTYPE;
  inv public.zoho_invoices%ROWTYPE;
  v_key text; v_due date; v_from date; v_to date; v_net numeric; v_tax numeric; v_gross numeric; v_num text;
  v_lines jsonb; v_fee jsonb; v_name text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  IF p_index < 0 OR p_index > 200 THEN RAISE EXCEPTION 'invalid cycle'; END IF;
  SELECT * INTO k FROM public.mediapaket_website_contracts WHERE id = p_contract FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vertrag nicht gefunden'; END IF;
  v_key := 'mpw-' || k.media_package_id::text || '-' || p_index::text;

  SELECT * INTO inv FROM public.zoho_invoices WHERE source_system = 'internal' AND zoho_invoice_id = v_key;
  IF FOUND THEN
    IF NOT (p_index = ANY(k.billed_cycles)) THEN
      UPDATE public.mediapaket_website_contracts SET billed_cycles = array_append(billed_cycles, p_index), last_invoice_id = inv.id WHERE id = k.id;
    END IF;
    RETURN jsonb_build_object('existing', true, 'invoice_id', inv.id, 'number', inv.invoice_number, 'cycle', p_index);
  END IF;
  IF p_index = ANY(k.billed_cycles) THEN RAISE EXCEPTION 'Abrechnungsjahr % ist als berechnet markiert, aber ohne Rechnung – bitte prüfen', p_index; END IF;
  IF k.status <> 'active' THEN RAISE EXCEPTION 'Vertrag ist nicht aktiv'; END IF;

  SELECT * INTO c FROM public.customers WHERE id = k.customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kunde nicht gefunden'; END IF;

  v_from := public.mpw_cycle_due(k.service_start, p_index);
  v_to := public.mpw_cycle_due(k.service_start, p_index + 1) - 1;
  v_due := CASE WHEN p_index = 0 THEN greatest(v_from, p_today) ELSE v_from END;
  v_net := round(k.net_amount, 2);
  v_tax := round(v_net * k.tax_rate / 100, 2);
  v_gross := v_net + v_tax;
  v_name := coalesce(nullif(btrim(c.company_name), ''), nullif(btrim(c.contact_name), ''), 'Kunde');
  v_fee := jsonb_build_object('name', 'Jahresgebühr Domain',
    'description', 'Leistungszeitraum ' || to_char(v_from, 'DD.MM.YYYY') || ' – ' || to_char(v_to, 'DD.MM.YYYY'),
    'quantity', 1, 'rate', v_net, 'amount', v_net, 'discount', 0);
  v_lines := CASE WHEN p_index = 0
    THEN jsonb_build_array(jsonb_build_object('name', 'Erstellung Webseite', 'description', '', 'quantity', 1, 'rate', 0, 'amount', 0, 'discount', 0), v_fee)
    ELSE jsonb_build_array(v_fee) END;

  INSERT INTO public.zoho_invoices(source_system, zoho_invoice_id, invoice_number, reference_number, customer_id,
    customer_name, billing_address, city, invoice_date, due_date, currency, total, balance, status, payment_status,
    tenant_id, accounting_region, raw_data)
  VALUES ('internal', v_key, NULL, 'Website ' || upper(left(replace(k.media_package_id::text, '-', ''), 8)),
    coalesce(nullif(btrim(c.external_customer_id), ''), c.id::text), v_name, c.billing_address, c.billing_address->>'city',
    p_today, v_due, k.currency, v_gross, v_gross, 'draft', 'Offen', k.tenant_id, 'EU',
    jsonb_build_object(
      'created_from', 'mediapaket_website', 'media_package_id', k.media_package_id, 'contract_id', k.id, 'cycle', p_index,
      'period_start', v_from, 'period_end', v_to, 'customer_uuid', c.id, 'is_draft', false, 'finalized', true,
      'subtotal', v_net, 'tax_amount', v_tax, 'tax_rate', k.tax_rate, 'notes', '',
      'invoice_pdf_archive_version', 1, 'line_items', v_lines,
      'tenant_confirmation', jsonb_build_object('tenant', 'Alix Deutschland', 'source_system', 'zoho_eu_1', 'confirmed_at', now(), 'automatic', true)))
  RETURNING * INTO inv;

  v_num := 'RE-' || public.assign_invoice_number(inv.id);
  UPDATE public.zoho_invoices
     SET invoice_number = v_num, status = 'sent', raw_data = raw_data || jsonb_build_object('document_number', v_num)
   WHERE id = inv.id;

  UPDATE public.mediapaket_website_contracts
     SET billed_cycles = array_append(billed_cycles, p_index), last_invoice_id = inv.id, last_error = NULL
   WHERE id = k.id;
  INSERT INTO public.finance_audit_trail(module, entity_table, entity_id, action, new_data, user_id, accounting_region)
  VALUES ('mediapaket_website', 'zoho_invoices', inv.id, 'insert',
    jsonb_build_object('contract_id', k.id, 'media_package_id', k.media_package_id, 'cycle', p_index, 'number', v_num, 'net', v_net, 'tax', v_tax, 'gross', v_gross, 'due_date', v_due),
    NULL, 'EU');
  RETURN jsonb_build_object('existing', false, 'invoice_id', inv.id, 'number', v_num, 'cycle', p_index, 'gross', v_gross, 'due_date', v_due);
END $$;

-- First invoice and yearly contract exactly once, only for a build the server stored as successful.
CREATE OR REPLACE FUNCTION public.mpw_billing_activate(p_mp uuid, p_actor uuid DEFAULT NULL, p_today date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  st jsonb; mp public.media_packages%ROWTYPE; c public.customers%ROWTYPE;
  k public.mediapaket_website_contracts%ROWTYPE;
  v_tenant uuid; v_code text; v_src text; v_country text; v_today date; v_start date; r jsonb; v_new boolean := false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  v_today := coalesce(p_today, (now() AT TIME ZONE 'Europe/Berlin')::date);
  BEGIN
    SELECT value::jsonb INTO st FROM public.app_settings WHERE key = 'mediapaket_website:' || p_mp::text;
  EXCEPTION WHEN OTHERS THEN st := NULL; END;
  IF st IS NULL OR st->>'status' IS DISTINCT FROM 'built' OR coalesce(st->'project'->>'id', '') = '' OR coalesce(st->>'built_at', '') = '' THEN
    RETURN jsonb_build_object('skipped', 'not_built');
  END IF;
  SELECT * INTO mp FROM public.media_packages WHERE id = p_mp;
  IF NOT FOUND THEN RETURN jsonb_build_object('skipped', 'package_missing'); END IF;
  v_tenant := mp.tenant_id;
  IF v_tenant IS NULL THEN SELECT id INTO v_tenant FROM public.tenants WHERE code = 'DE' AND is_active LIMIT 1; END IF;
  SELECT code, zoho_source_system INTO v_code, v_src FROM public.tenants WHERE id = v_tenant AND is_active;
  IF v_code IS DISTINCT FROM 'DE' THEN RETURN jsonb_build_object('blocked', 'tenant_not_supported'); END IF;
  IF public.tenant_source_locked(v_src) THEN RETURN jsonb_build_object('blocked', 'tenant_locked'); END IF;
  SELECT * INTO c FROM public.customers WHERE id = mp.customer_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('blocked', 'customer_missing'); END IF;
  IF public.tenant_source_locked(c.source_system) THEN RETURN jsonb_build_object('blocked', 'customer_locked'); END IF;
  v_country := upper(btrim(coalesce(c.billing_address->>'country', c.billing_address->>'country_code', '')));
  IF v_country NOT IN ('', 'DE', 'DEU', 'DEUTSCHLAND', 'GERMANY') THEN RETURN jsonb_build_object('blocked', 'tax_review'); END IF;

  v_start := ((st->>'built_at')::timestamptz AT TIME ZONE 'Europe/Berlin')::date;
  INSERT INTO public.mediapaket_website_contracts(media_package_id, customer_id, tenant_id, service_start, net_amount, tax_rate, project_id, created_by)
  VALUES (p_mp, c.id, v_tenant, v_start, 29.95, 19, st->'project'->>'id', p_actor)
  ON CONFLICT (media_package_id) DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  SELECT * INTO k FROM public.mediapaket_website_contracts WHERE media_package_id = p_mp FOR UPDATE;
  IF 0 = ANY(k.billed_cycles) THEN
    RETURN jsonb_build_object('contract_id', k.id, 'created', false, 'status', k.status);
  END IF;
  IF k.status <> 'active' THEN RETURN jsonb_build_object('contract_id', k.id, 'created', false, 'status', k.status); END IF;
  r := public.mpw_billing_issue(k.id, 0, v_today);
  PERFORM public.mpw_billing_refresh_next(k.id);
  RETURN jsonb_build_object('contract_id', k.id, 'created', v_new, 'status', 'active', 'invoice', r);
END $$;

-- Daily run: yearly invoices 10 calendar days before the anniversary, catching up after an outage, never twice.
CREATE OR REPLACE FUNCTION public.mpw_billing_generate(p_today date DEFAULT NULL, p_limit integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k public.mediapaket_website_contracts%ROWTYPE; v_today date; v_billed integer[]; i integer; n integer; v_due date;
  v_created integer := 0; v_failed integer := 0; v_seen integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  v_today := coalesce(p_today, (now() AT TIME ZONE 'Europe/Berlin')::date);
  FOR k IN SELECT * FROM public.mediapaket_website_contracts
            WHERE status = 'active' AND next_generate_on IS NOT NULL AND next_generate_on <= v_today
            ORDER BY next_generate_on, id LIMIT greatest(1, least(p_limit, 1000)) FOR UPDATE SKIP LOCKED LOOP
    v_seen := v_seen + 1;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.media_packages WHERE id = k.media_package_id) THEN RAISE EXCEPTION 'Mediapaket nicht mehr vorhanden'; END IF;
      v_billed := k.billed_cycles; i := 0; n := 0;
      WHILE n < 5 AND i <= 200 LOOP
        v_due := public.mpw_cycle_due(k.service_start, i);
        EXIT WHEN (CASE WHEN i = 0 THEN v_due ELSE v_due - 10 END) > v_today;
        EXIT WHEN k.ended_on IS NOT NULL AND v_due > k.ended_on;
        IF NOT (i = ANY(v_billed)) THEN
          PERFORM public.mpw_billing_issue(k.id, i, v_today);
          v_billed := array_append(v_billed, i); n := n + 1; v_created := v_created + 1;
        END IF;
        i := i + 1;
      END LOOP;
      PERFORM public.mpw_billing_refresh_next(k.id);
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      UPDATE public.mediapaket_website_contracts SET last_error = left(SQLERRM, 300) WHERE id = k.id;
    END;
  END LOOP;
  RETURN jsonb_build_object('date', v_today, 'contracts', v_seen, 'created', v_created, 'failed', v_failed);
END $$;

CREATE OR REPLACE FUNCTION public.mpw_billing_set_status(p_mp uuid, p_status text, p_actor uuid, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k public.mediapaket_website_contracts%ROWTYPE; v_today date := (now() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE = '42501'; END IF;
  IF p_actor IS NULL THEN RAISE EXCEPTION 'actor required'; END IF;
  SELECT * INTO k FROM public.mediapaket_website_contracts WHERE media_package_id = p_mp FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF k.status = p_status THEN RETURN jsonb_build_object('status', k.status, 'changed', false); END IF;
  IF k.status = 'cancelled' THEN RETURN jsonb_build_object('error', 'cancelled_is_final'); END IF;
  IF p_status = 'paused' THEN
    UPDATE public.mediapaket_website_contracts SET status = 'paused', paused_at = now() WHERE id = k.id;
  ELSIF p_status = 'active' THEN
    UPDATE public.mediapaket_website_contracts SET status = 'active', paused_at = NULL WHERE id = k.id;
  ELSIF p_status = 'cancelled' THEN
    UPDATE public.mediapaket_website_contracts SET status = 'cancelled', cancelled_at = now(), ended_on = v_today WHERE id = k.id;
  ELSE
    RETURN jsonb_build_object('error', 'invalid_status');
  END IF;
  PERFORM public.mpw_billing_refresh_next(k.id);
  INSERT INTO public.finance_audit_trail(module, entity_table, entity_id, action, old_data, new_data, user_id, accounting_region)
  VALUES ('mediapaket_website', 'mediapaket_website_contracts', k.id, 'update',
    jsonb_build_object('status', k.status), jsonb_build_object('status', p_status, 'reason', left(coalesce(p_reason, ''), 500)), p_actor, 'EU');
  RETURN jsonb_build_object('status', p_status, 'changed', true);
END $$;

REVOKE ALL ON FUNCTION public.mpw_billing_refresh_next(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mpw_billing_issue(uuid, integer, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mpw_billing_activate(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mpw_billing_generate(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mpw_billing_set_status(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mpw_billing_refresh_next(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mpw_billing_issue(uuid, integer, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.mpw_billing_activate(uuid, uuid, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.mpw_billing_generate(date, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mpw_billing_set_status(uuid, text, uuid, text) TO service_role;