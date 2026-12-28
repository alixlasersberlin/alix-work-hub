CREATE OR REPLACE FUNCTION public.finance_dunning_path(p_scope text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog'
AS $$ SELECT CASE WHEN btrim(p_scope) IN ('return_debit', 'return_debit_mail') THEN 'return_debit' ELSE btrim(p_scope) END $$;

REVOKE ALL ON FUNCTION public.finance_dunning_path(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_dunning_path(text) TO service_role;

CREATE OR REPLACE FUNCTION public.finance_dunning_claim(p_scope text, p_record text, p_level text, p_channel text, p_automatic boolean,
    p_actor uuid DEFAULT NULL, p_invoice_ids text[] DEFAULT NULL, p_invoice_numbers text[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_key text; v_hours numeric; v_last timestamptz; v_id uuid; v_tokens text[]; v_tok text;
BEGIN
  IF nullif(btrim(p_scope),'') IS NULL OR nullif(btrim(p_record),'') IS NULL OR nullif(btrim(p_level),'') IS NULL
     OR p_channel NOT IN ('email','sms','whatsapp','letter') OR p_automatic IS NULL
     OR position('|' in p_scope || p_record || p_level) > 0 THEN
    RAISE EXCEPTION 'Mahnreservierung unvollstaendig.';
  END IF;
  IF public.bank_invoice_review_hold(p_invoice_ids, p_invoice_numbers) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold');
  END IF;
  -- Wegübergreifende Sperre: dieselbe Rechnung höchstens über einen Mahnweg je 24 Stunden.
  v_tokens := public.finance_dunning_invoice_tokens(p_invoice_ids, p_invoice_numbers);
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  IF cardinality(v_tokens) > 0 THEN
    SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
     WHERE a.action = 'dunning_claim' AND a.module = 'finance'
       AND a.created_at > now() - interval '24 hours'
       AND public.finance_dunning_path(a.details->>'scope') IS DISTINCT FROM public.finance_dunning_path(p_scope)
       AND a.details->'invoice_tokens' ?| v_tokens
       AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                        AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
    IF v_last IS NULL THEN
      SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
       WHERE l.send_status IN ('sent','claimed') AND l.sent_at > now() - interval '24 hours'
         AND ('id:' || lower(l.invoice_id::text) = ANY (v_tokens) OR upper(btrim(l.invoice_number)) = ANY (v_tokens));
    END IF;
    IF v_last IS NOT NULL THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24);
    END IF;
  END IF;
  v_key := btrim(p_scope) || '|' || btrim(p_record) || '|' || btrim(p_level) || '|' || p_channel;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 4711));
  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings
     WHERE key = CASE WHEN p_automatic THEN 'dunning_auto_min_interval_hours' ELSE 'op_light_dunning_min_interval_hours' END LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, CASE WHEN p_automatic THEN 168 ELSE 24 END), 1);
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance' AND a.record_id = v_key
     AND a.created_at > now() - make_interval(secs => v_hours * 3600)
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours);
  END IF;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (p_actor, 'dunning_claim', 'finance', v_key,
          jsonb_build_object('scope', btrim(p_scope), 'record', btrim(p_record), 'level', btrim(p_level), 'channel', p_channel,
                             'automatic', p_automatic, 'interval_hours', v_hours, 'invoice_tokens', to_jsonb(v_tokens)))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'dunning-' || v_id::text);
END;
$function$;