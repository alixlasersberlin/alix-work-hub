CREATE OR REPLACE FUNCTION public.tenant_source_locked(_source text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(_source = ANY (ARRAY['zoho_eu_2']), false);
$$;

CREATE OR REPLACE FUNCTION public.tenant_document_lock_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  v_source text := j->>'source_system';
  v_own boolean := public.tenant_source_locked(j->>'source_system');
  v_locked boolean := public.tenant_source_locked(j->>'source_system');
  v_ext text;
  v_exists boolean := false;
  v_role text := COALESCE(auth.role(), '');
BEGIN
  IF NOT v_locked AND (j->>'tenant_id') IS NOT NULL THEN
    SELECT COALESCE(bool_or(public.tenant_source_locked(t.zoho_source_system)), false)
      INTO v_locked FROM public.tenants t WHERE t.id = (j->>'tenant_id')::uuid;
  END IF;
  IF NOT v_locked AND TG_TABLE_NAME IN ('orders', 'offers')
     AND (j->>'customer_id') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    SELECT COALESCE(bool_or(public.tenant_source_locked(c.source_system)), false)
      INTO v_locked FROM public.customers c WHERE c.id = (j->>'customer_id')::uuid;
  END IF;
  IF NOT v_locked THEN RETURN NEW; END IF;

  -- Bestehende Zeilen (Abgleich per Upsert) bleiben aktualisierbar.
  IF TG_TABLE_NAME = 'orders' THEN
    v_ext := j->>'external_order_id';
    SELECT EXISTS (SELECT 1 FROM public.orders o WHERE o.source_system = v_source AND o.order_number = j->>'order_number') INTO v_exists;
  ELSIF TG_TABLE_NAME = 'zoho_invoices' THEN
    v_ext := j->>'zoho_invoice_id';
    SELECT EXISTS (SELECT 1 FROM public.zoho_invoices i WHERE i.source_system = v_source AND i.zoho_invoice_id = v_ext) INTO v_exists;
  ELSIF TG_TABLE_NAME = 'zoho_recurring_invoices' THEN
    v_ext := j->>'zoho_invoice_id';
    SELECT EXISTS (SELECT 1 FROM public.zoho_recurring_invoices i WHERE i.source_system = v_source AND i.zoho_invoice_id = v_ext) INTO v_exists;
  ELSIF TG_TABLE_NAME = 'zoho_recurring_profiles' THEN
    v_ext := j->>'zoho_recurring_invoice_id';
    SELECT EXISTS (SELECT 1 FROM public.zoho_recurring_profiles p WHERE p.source_system = v_source AND p.zoho_recurring_invoice_id = v_ext) INTO v_exists;
  ELSIF TG_TABLE_NAME = 'zoho_credit_notes' THEN
    v_ext := j->>'zoho_creditnote_id';
    SELECT EXISTS (SELECT 1 FROM public.zoho_credit_notes n WHERE n.source_system = v_source AND n.zoho_creditnote_id = v_ext) INTO v_exists;
  END IF;
  IF v_exists THEN RETURN NEW; END IF;

  -- Reine Spiegelung aus Zoho (numerische Zoho-Kennung, kein Benutzeraufruf).
  IF v_own AND v_ext ~ '^[0-9]+$' AND v_role NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Alix Austria ist für neue Aufträge, Rechnungen und Belege gesperrt. Bestandsdaten bleiben lesbar.'
    USING ERRCODE = 'P0001';
END;
$$;

REVOKE ALL ON FUNCTION public.tenant_document_lock_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();
CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.offers
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();
CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.zoho_invoices
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();
CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.zoho_recurring_invoices
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();
CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.zoho_recurring_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();
CREATE TRIGGER trg_00_tenant_document_lock BEFORE INSERT ON public.zoho_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.tenant_document_lock_guard();

-- Selbstprüfung: jeder Fall wird vollständig zurückgenommen.
DO $$
DECLARE
  v_cust uuid;
  v_tenant uuid;
  v_inv record;
  v_n int;
  ok boolean;
BEGIN
  SELECT id INTO v_cust FROM public.customers WHERE source_system = 'zoho_eu_2' LIMIT 1;
  SELECT id INTO v_tenant FROM public.tenants WHERE zoho_source_system = 'zoho_eu_2' LIMIT 1;
  SELECT source_system, zoho_invoice_id INTO v_inv FROM public.zoho_invoices WHERE source_system = 'zoho_eu_2' LIMIT 1;
  IF v_cust IS NULL OR v_tenant IS NULL OR v_inv.zoho_invoice_id IS NULL THEN RAISE EXCEPTION 'Sperrtest: Austria-Testdaten fehlen'; END IF;

  -- 1) Neuer Austria-Auftrag
  ok := false;
  BEGIN
    INSERT INTO public.orders (customer_id, order_number, source_system) VALUES (v_cust, 'SPERRTEST-1', 'zoho_eu_2');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 1 fehlgeschlagen'; END IF;

  -- 2) Interner Auftrag für Austria-Kunden
  ok := false;
  BEGIN
    INSERT INTO public.orders (customer_id, order_number, source_system) VALUES (v_cust, 'SPERRTEST-2', 'internal');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 2 fehlgeschlagen'; END IF;

  -- 3) Neue lokale Austria-Rechnung
  ok := false;
  BEGIN
    INSERT INTO public.zoho_invoices (source_system, zoho_invoice_id) VALUES ('zoho_eu_2', 'manual-sperrtest-3');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 3 fehlgeschlagen'; END IF;

  -- 4) Rechnung mit deutscher Quelle, aber Mandant Austria
  ok := false;
  BEGIN
    INSERT INTO public.zoho_invoices (source_system, zoho_invoice_id, tenant_id) VALUES ('zoho_eu_1', 'manual-sperrtest-4', v_tenant);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 4 fehlgeschlagen'; END IF;

  -- 5) Neues Angebot für Austria-Kunden
  ok := false;
  BEGIN
    INSERT INTO public.offers (offer_number, customer_id) VALUES ('SPERRTEST-5', v_cust);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 5 fehlgeschlagen'; END IF;

  -- 6) Angemeldeter Benutzer mit numerischer Kennung bleibt gesperrt
  ok := false;
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  BEGIN
    INSERT INTO public.zoho_invoices (source_system, zoho_invoice_id) VALUES ('zoho_eu_2', '999999999999000001');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := true; END;
  PERFORM set_config('request.jwt.claims', '', true);
  IF NOT ok THEN RAISE EXCEPTION 'Sperrtest 6 fehlgeschlagen'; END IF;

  -- 7) Bestehende Austria-Rechnung bleibt abgleichbar (kein Fehler, keine neue Zeile)
  SELECT count(*) INTO v_n FROM public.zoho_invoices WHERE source_system = 'zoho_eu_2';
  INSERT INTO public.zoho_invoices (source_system, zoho_invoice_id) VALUES (v_inv.source_system, v_inv.zoho_invoice_id)
    ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM public.zoho_invoices WHERE source_system = 'zoho_eu_2') <> v_n THEN RAISE EXCEPTION 'Sperrtest 7 fehlgeschlagen'; END IF;
END $$;