CREATE UNIQUE INDEX IF NOT EXISTS ea_sandbox_identity
  ON public.integration_logs (source, event, external_id)
  WHERE source = 'eanamnese:sandbox' AND event IN ('nonce','event','binding','contract');

CREATE POLICY ea_logs_scope ON public.integration_logs
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (source NOT LIKE 'eanamnese%' OR (SELECT public.is_admin()))
  WITH CHECK (source NOT LIKE 'eanamnese%');

CREATE OR REPLACE FUNCTION public.ea_sandbox_nonce(p_key_id text, p_nonce text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_key_id IS NULL OR p_nonce IS NULL OR length(p_key_id) > 64 OR length(p_nonce) > 64 THEN
    RETURN false;
  END IF;
  DELETE FROM public.integration_logs
   WHERE source = 'eanamnese:sandbox' AND event = 'nonce' AND created_at < now() - interval '1 hour';
  INSERT INTO public.integration_logs (source, event, external_id, status, message)
  VALUES ('eanamnese:sandbox', 'nonce', p_key_id || ':' || p_nonce, 'ok', 'nonce');
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.ea_sandbox_commit(
  p_event_id text, p_event_hash text, p_studio_id text, p_customer_number text,
  p_contract_id text, p_expected_version integer, p_contract jsonb, p_result jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_event jsonb; v_binding jsonb; v_contract jsonb;
  v_has_event boolean; v_has_binding boolean; v_has_contract boolean;
BEGIN
  IF p_event_id IS NULL OR p_event_hash IS NULL OR p_studio_id IS NULL OR p_customer_number IS NULL
     OR p_contract_id IS NULL OR p_result IS NULL
     OR length(p_event_id) > 100 OR length(p_studio_id) > 100 OR length(p_contract_id) > 100
     OR length(p_customer_number) > 64 OR length(p_event_hash) <> 64
     OR pg_column_size(p_result) > 65536 OR (p_contract IS NOT NULL AND pg_column_size(p_contract) > 262144) THEN
    RAISE EXCEPTION 'EA_INVALID_INPUT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('eanamnese:sandbox'));

  SELECT payload INTO v_event FROM public.integration_logs
   WHERE source = 'eanamnese:sandbox' AND event = 'event' AND external_id = p_event_id;
  v_has_event := FOUND;
  IF v_has_event THEN
    IF v_event->>'hash' = p_event_hash THEN
      RETURN jsonb_build_object('outcome', 'replayed', 'result', v_event->'result');
    END IF;
    RETURN jsonb_build_object('outcome', 'idempotency_conflict');
  END IF;

  SELECT payload INTO v_binding FROM public.integration_logs
   WHERE source = 'eanamnese:sandbox' AND event = 'binding' AND external_id = p_studio_id;
  v_has_binding := FOUND;
  IF v_has_binding AND v_binding->>'customer_number' IS DISTINCT FROM p_customer_number THEN
    RETURN jsonb_build_object('outcome', 'binding_conflict');
  END IF;

  SELECT payload INTO v_contract FROM public.integration_logs
   WHERE source = 'eanamnese:sandbox' AND event = 'contract' AND external_id = p_contract_id;
  v_has_contract := FOUND;
  IF v_has_contract AND v_contract->>'studio_id' IS DISTINCT FROM p_studio_id THEN
    RETURN jsonb_build_object('outcome', 'binding_conflict');
  END IF;
  IF (CASE WHEN v_has_contract THEN (v_contract->>'version')::integer END) IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;

  IF NOT v_has_binding THEN
    INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
    VALUES ('eanamnese:sandbox', 'binding', p_studio_id, 'ok', 'sandbox',
            jsonb_build_object('customer_number', p_customer_number));
  END IF;

  IF p_contract IS NOT NULL THEN
    IF v_has_contract THEN
      UPDATE public.integration_logs SET payload = p_contract
       WHERE source = 'eanamnese:sandbox' AND event = 'contract' AND external_id = p_contract_id;
    ELSE
      INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
      VALUES ('eanamnese:sandbox', 'contract', p_contract_id, 'ok', 'sandbox', p_contract);
    END IF;
  END IF;

  INSERT INTO public.integration_logs (source, event, external_id, status, message, payload)
  VALUES ('eanamnese:sandbox', 'event', p_event_id, 'ok', 'sandbox',
          jsonb_build_object('hash', p_event_hash, 'result', p_result));

  RETURN jsonb_build_object('outcome', 'committed', 'result', p_result);
END;
$$;

REVOKE ALL ON FUNCTION public.ea_sandbox_nonce(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ea_sandbox_commit(text, text, text, text, text, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea_sandbox_nonce(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ea_sandbox_commit(text, text, text, text, text, integer, jsonb, jsonb) TO service_role;