-- eAnamnese Selfservice: Geschäftsführung im Aussteller-Snapshot der Medi Metropole GmbH, Dokumentpflicht EIN.
-- Kanal- und Einzugsschalter bleiben AUS (wird geprüft). Keine Kunden, Rechnungen, Nummern oder Mails.
CREATE OR REPLACE FUNCTION public.ea_ss_issuer(p_code text, p_sandbox boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v jsonb; cfg jsonb; b jsonb; v_prefix text; v_tenants uuid[]; r public.number_ranges%ROWTYPE;
BEGIN
  IF coalesce(p_code, 'ALIX') = 'ALIX' THEN
    RETURN jsonb_build_object('code', 'ALIX', 'configured', true, 'legacy', true, 'name', 'Alix Lasers GmbH', 'invoice_source', 'internal');
  END IF;
  IF p_code <> 'MM' THEN RETURN jsonb_build_object('code', p_code, 'configured', false, 'reason', 'ISSUER_UNKNOWN'); END IF;
  b := jsonb_build_object('code', 'MM', 'name', 'Medi Metropole GmbH', 'street', 'Lilienthalstraße 4', 'postal_code', '12529', 'city', 'Schönefeld-Waltersdorf',
    'country', 'DE', 'vat_id', 'DE353962891', 'court', 'Amtsgericht Charlottenburg', 'register', 'HRB 239565 B', 'director', 'Huong Tran', 'tenant_code', 'MM',
    'invoice_source', 'mm_internal', 'customer_source', 'mm_internal', 'customer_range', 'mm_customer',
    'terms_version', 'EA-MM-B2B-2026-12-26-V1.0', 'payment_authorization_version', 'EA-MM-KARTE-2026-12-26-V1.0');
  -- Simulation (Sandbox-Schlüssel): schreibt nie in Kunden, Rechnungen oder Nummernkreise und braucht daher keinen Mandanten.
  IF p_sandbox THEN RETURN b || jsonb_build_object('configured', true, 'simulation', true); END IF;
  BEGIN SELECT value::jsonb INTO v FROM public.app_settings WHERE key = 'eanamnese_selfservice';
  EXCEPTION WHEN others THEN v := NULL; END;
  cfg := CASE WHEN jsonb_typeof(v) = 'object' AND jsonb_typeof(v->'issuers') = 'object' THEN v->'issuers'->'MM' END;
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR cfg->'released' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN b || jsonb_build_object('configured', false, 'reason', 'ISSUER_NOT_RELEASED'); END IF;
  v_prefix := cfg->>'number_prefix';
  IF v_prefix IS NULL OR v_prefix !~ '^MM[A-Z0-9]{0,10}$' THEN RETURN b || jsonb_build_object('configured', false, 'reason', 'NUMBER_PREFIX_INVALID'); END IF;
  SELECT array_agg(t.id) INTO v_tenants FROM public.tenants t WHERE t.code = 'MM' OR t.zoho_source_system = 'mm_internal';
  -- Genau ein Mandant, aktiv, mit dem eigenen Quellschlüssel; trägt der Mandantenstammsatz eine USt-IdNr., muss es die der Medi Metropole GmbH sein.
  IF coalesce(cardinality(v_tenants), 0) <> 1 OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_tenants[1] AND t.code = 'MM'
      AND t.zoho_source_system = 'mm_internal' AND t.is_active
      AND coalesce(nullif(regexp_replace(upper(to_jsonb(t)->>'vat_id'), '[^A-Z0-9]', '', 'g'), ''), 'DE353962891') = 'DE353962891') THEN
    RETURN b || jsonb_build_object('configured', false, 'reason', 'ISSUER_TENANT_MISSING'); END IF;
  SELECT * INTO r FROM public.number_ranges WHERE code = 'mm_customer';
  IF NOT FOUND OR NOT r.active OR r.inherit_case OR r.prefix IS DISTINCT FROM v_prefix || '-KD' OR r.reset_yearly IS DISTINCT FROM r.include_year THEN
    RETURN b || jsonb_build_object('configured', false, 'reason', 'CUSTOMER_RANGE_NOT_RELEASED'); END IF;
  RETURN b || jsonb_build_object('configured', true, 'tenant_id', v_tenants[1], 'number_prefix', v_prefix);
END $$;

CREATE OR REPLACE FUNCTION public.ea_ss_accept(p_event_id text, p_event_hash text, p_contract jsonb, p_first_payment jsonb, p_result jsonb, p_sandbox boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_src text := public.ea_ss_src(p_sandbox); e jsonb; v_other text; v_link jsonb; f jsonb; v_customer jsonb; v_result jsonb; v_contract jsonb;
  v_order text := p_contract->>'order_id'; v_studio text := p_contract->>'studio_id'; v_party jsonb := p_contract->'billing_party';
  v_issuer text := p_contract->>'issuer_code'; v_ic jsonb; v_lk text;
BEGIN
  PERFORM public.ea_ss_service_only();
  IF p_event_id IS NULL OR p_event_hash IS NULL OR length(p_event_hash) <> 64 OR v_order IS NULL OR v_studio IS NULL OR v_party IS NULL OR p_result IS NULL
     OR length(p_event_id) > 100 OR length(v_order) > 64 OR length(v_studio) > 100 OR pg_column_size(p_contract) > 16384 THEN RAISE EXCEPTION 'EA_SS_INVALID_INPUT'; END IF;
  IF NOT (public.ea_ss_settings()->'enabled')::boolean THEN RETURN jsonb_build_object('outcome', 'disabled'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_src));
  SELECT payload INTO e FROM public.integration_logs WHERE source = v_src AND event = 'event' AND external_id = p_event_id;
  IF FOUND THEN
    RETURN CASE WHEN e->>'hash' = p_event_hash THEN jsonb_build_object('outcome', 'replayed', 'result', e->'result') ELSE jsonb_build_object('outcome', 'idempotency_conflict') END;
  END IF;
  -- Aussteller eines NEUEN Vertrags: ausschließlich Medi Metropole GmbH, eingerichtet, mit genau ihren Fassungen. Fehlende oder falsche
  -- Kombination wird abgelehnt (zweite Sicherung neben der Prüfung im Dienst); nie ein Rückfall auf den Bestand.
  IF v_issuer IS DISTINCT FROM 'MM' THEN RETURN jsonb_build_object('outcome', 'issuer_rejected'); END IF;
  v_ic := public.ea_ss_issuer(v_issuer, p_sandbox);
  IF NOT (v_ic->'configured')::boolean THEN RETURN jsonb_build_object('outcome', 'issuer_not_configured'); END IF;
  IF p_contract->'documents'->>'terms_version' IS DISTINCT FROM v_ic->>'terms_version'
     OR p_contract->'documents'->>'payment_authorization_version' IS DISTINCT FROM v_ic->>'payment_authorization_version' THEN
    RETURN jsonb_build_object('outcome', 'issuer_rejected'); END IF;
  v_lk := public.ea_ss_key(v_issuer, v_studio);
  IF EXISTS (SELECT 1 FROM public.integration_logs WHERE source = v_src AND event = 'contract' AND external_id = v_order) THEN RETURN jsonb_build_object('outcome', 'order_conflict'); END IF;
  SELECT payload INTO v_link FROM public.integration_logs WHERE source = v_src AND event = 'customer_link' AND external_id = v_lk;
  IF NOT p_sandbox AND public.ea_ss_legacy_bound(v_studio, NULL) THEN RETURN jsonb_build_object('outcome', 'legacy_conflict'); END IF;
  SELECT payload->>'order_id' INTO v_other FROM public.integration_logs WHERE source = v_src AND event = 'studio' AND external_id = v_studio;
  -- Ein gekündigter Vertrag gilt bis zu seinem Enddatum als laufend.
  IF FOUND AND EXISTS (SELECT 1 FROM public.integration_logs WHERE source = v_src AND event = 'contract' AND external_id = v_other
      AND (payload->>'end_date' IS NULL OR (payload->>'end_date')::date > (now() AT TIME ZONE 'Europe/Berlin')::date)) THEN
    RETURN jsonb_build_object('outcome', 'studio_conflict');
  END IF;
  IF p_first_payment IS NOT NULL AND EXISTS (SELECT 1 FROM public.integration_logs WHERE source = v_src AND event = 'payment_intent' AND external_id = p_first_payment->>'payment_intent_id') THEN
    RETURN jsonb_build_object('outcome', 'order_conflict');
  END IF;

  IF v_link IS NULL THEN v_customer := jsonb_build_object('state', 'review_required', 'reason', 'CUSTOMER_NOT_CONFIRMED');
  ELSIF v_party->>'alixwork_customer_number' IS DISTINCT FROM v_link->>'customer_number' THEN v_customer := jsonb_build_object('state', 'review_required', 'reason', 'CUSTOMER_NUMBER_MISMATCH');
  ELSE
    f := public.ea_ss_customer_facts((v_link->>'customer_id')::uuid, p_sandbox, v_issuer);
    v_customer := CASE WHEN f->>'status' <> 'matched' THEN jsonb_build_object('state', 'review_required', 'reason', upper('CUSTOMER_' || (f->>'status')))
      WHEN NOT (f->'domestic')::boolean THEN jsonb_build_object('state', 'review_required', 'reason', 'TAX_REVIEW_REQUIRED')
      WHEN NOT (f->'recipient')::boolean THEN jsonb_build_object('state', 'review_required', 'reason', 'NO_RECIPIENT')
      ELSE jsonb_build_object('state', 'matched', 'customer_id', v_link->>'customer_id', 'customer_number', v_link->>'customer_number') END;
  END IF;
  -- Aussteller und Mandant werden beim Abschluss am Vertrag festgeschrieben und sind danach unveränderlich (ea_ss_contract_guard).
  v_contract := (p_contract - 'issuer_code') || jsonb_build_object('customer', v_customer, 'status', 'active', 'end_date', NULL, 'env', CASE WHEN p_sandbox THEN 'sandbox' ELSE 'production' END,
    'issuer', jsonb_build_object('code', v_issuer, 'name', v_ic->>'name', 'vat_id', v_ic->>'vat_id', 'court', v_ic->>'court', 'register', v_ic->>'register', 'director', v_ic->>'director',
      'tenant_code', v_ic->>'tenant_code', 'tenant_id', v_ic->>'tenant_id', 'invoice_source', v_ic->>'invoice_source',
      'terms_version', v_ic->>'terms_version', 'payment_authorization_version', v_ic->>'payment_authorization_version', 'bound_at', now()));
  v_result := p_result || jsonb_build_object(
    'customer_match', CASE WHEN v_customer->>'state' = 'matched' THEN jsonb_build_object('status', 'matched', 'alixwork_customer_number', v_customer->>'customer_number')
                           ELSE jsonb_build_object('status', 'review_required', 'reason', v_customer->>'reason') END,
    'invoice', CASE WHEN p_contract->>'checkout_mode' = 'direct'
      THEN jsonb_build_object('status', CASE WHEN v_customer->>'state' = 'matched' THEN 'pending' ELSE 'blocked' END, 'period_start', p_contract->>'contract_start')
      ELSE jsonb_build_object('status', 'not_due', 'first_paid_day', p_contract->>'first_paid_day') END);

  INSERT INTO public.integration_logs (source, event, external_id, status, message, payload) VALUES
    (v_src, 'contract', v_order, 'ok', 'selfservice', v_contract),
    (v_src, 'event', p_event_id, 'ok', 'contract.accepted', jsonb_build_object('hash', p_event_hash, 'result', v_result));
  IF v_other IS NULL THEN
    INSERT INTO public.integration_logs (source, event, external_id, status, message, payload) VALUES (v_src, 'studio', v_studio, 'ok', 'selfservice', jsonb_build_object('order_id', v_order));
  ELSE
    UPDATE public.integration_logs SET payload = jsonb_build_object('order_id', v_order) WHERE source = v_src AND event = 'studio' AND external_id = v_studio;
  END IF;
  IF p_first_payment IS NOT NULL THEN
    INSERT INTO public.integration_logs (source, event, external_id, status, message, payload) VALUES
      (v_src, 'payment_intent', p_first_payment->>'payment_intent_id', 'ok', 'selfservice', jsonb_build_object('order_id', v_order, 'period_start', p_contract->>'contract_start')),
      (v_src, 'parked_payment', v_order || ':' || (p_contract->>'contract_start'), 'ok', 'paid_before_invoice', p_first_payment);
  END IF;
  IF v_customer->>'state' <> 'matched' THEN
    PERFORM public.ea_ss_review_open(v_src, 'cust:' || v_lk, 'customer', v_customer->>'reason', jsonb_build_object('issuer', v_issuer, 'studio_id', v_studio, 'order_id', v_order,
      'party', v_party - 'company_verified', 'fingerprint', public.ea_ss_fingerprint(v_party), 'paid_first_rate', p_first_payment IS NOT NULL));
  END IF;
  RETURN jsonb_build_object('outcome', 'committed', 'result', v_result, 'customer', v_customer);
END $$;

DO $$
DECLARE v jsonb; n jsonb;
BEGIN
  SELECT value::jsonb INTO v FROM public.app_settings WHERE key = 'eanamnese_selfservice' FOR UPDATE;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RAISE EXCEPTION 'Einstellung eanamnese_selfservice fehlt'; END IF;
  IF v->'enabled' IS DISTINCT FROM 'false'::jsonb OR v->'collection_enabled' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Kanal- oder Einzugsschalter ist nicht AUS – Abbruch ohne Änderung'; END IF;
  IF EXISTS (SELECT 1 FROM public.integration_logs WHERE source LIKE 'eanamnese:selfservice%') THEN
    RAISE EXCEPTION 'Es gibt bereits Selfservice-Einträge – Abbruch ohne Änderung'; END IF;
  n := v || jsonb_build_object('documents_required', true,
    'mail', jsonb_build_object('MM', jsonb_build_object('released', true, 'sender', 'support@medi-metropole.de')));
  UPDATE public.app_settings SET value = n::text WHERE key = 'eanamnese_selfservice';
  IF (public.ea_ss_settings()->>'enabled')::boolean OR (public.ea_ss_settings()->>'collection_enabled')::boolean
     OR NOT (public.ea_ss_settings()->>'documents_required')::boolean THEN RAISE EXCEPTION 'Schalterstand nach Änderung unerwartet'; END IF;
  IF public.ea_ss_issuer('MM', false)->>'director' IS DISTINCT FROM 'Huong Tran' OR NOT (public.ea_ss_issuer('MM', false)->'configured')::boolean THEN
    RAISE EXCEPTION 'Aussteller MM nach Änderung nicht wie erwartet'; END IF;
END $$;