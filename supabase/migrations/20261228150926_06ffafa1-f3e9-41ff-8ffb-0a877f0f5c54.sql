CREATE OR REPLACE FUNCTION public.finance_dunning_invoice_tokens(p_invoice_ids text[], p_invoice_numbers text[])
RETURNS text[]
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog', 'public'
AS $$
  WITH ids AS (SELECT DISTINCT lower(btrim(x)) v FROM unnest(coalesce(p_invoice_ids, '{}'::text[])) x WHERE nullif(btrim(x), '') IS NOT NULL),
       nums AS (SELECT DISTINCT btrim(x) v FROM unnest(coalesce(p_invoice_numbers, '{}'::text[])) x WHERE nullif(btrim(x), '') IS NOT NULL),
       z AS (
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi
          WHERE zi.id IN (SELECT v::uuid FROM ids WHERE v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         UNION
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi WHERE zi.invoice_number IN (SELECT v FROM nums)
         UNION
         SELECT zi.id, zi.invoice_number, zi.legal_invoice_number FROM public.zoho_invoices zi WHERE zi.legal_invoice_number IN (SELECT v FROM nums)
       ),
       t AS (
         SELECT 'id:' || v AS tok FROM ids
         UNION SELECT upper(v) FROM nums
         UNION SELECT 'id:' || lower(id::text) FROM z
         UNION SELECT upper(btrim(invoice_number)) FROM z WHERE nullif(btrim(invoice_number), '') IS NOT NULL
         UNION SELECT upper(btrim(legal_invoice_number)) FROM z WHERE nullif(btrim(legal_invoice_number), '') IS NOT NULL
       )
  SELECT coalesce(array_agg(tok ORDER BY tok), '{}'::text[]) FROM t;
$$;

REVOKE ALL ON FUNCTION public.finance_dunning_invoice_tokens(text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_dunning_invoice_tokens(text[], text[]) TO service_role;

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
       AND a.details->>'scope' IS DISTINCT FROM btrim(p_scope)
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

CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL, p_open_amount numeric DEFAULT NULL, p_track_token uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_inv public.zoho_invoices%ROWTYPE; v_id uuid; v_hours numeric; v_last timestamptz; v_case record;
        v_sms boolean := position('@' in coalesce(p_recipient,'')) = 0; v_tokens text[]; v_tok text;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_level IS NULL OR p_level < 1 OR p_level > 4 OR nullif(btrim(p_recipient),'') IS NULL THEN RAISE EXCEPTION 'Mahnstufe oder Empfaenger fehlt.'; END IF;
  SELECT * INTO v_inv FROM public.zoho_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rechnung nicht gefunden.'; END IF;
  IF lower(coalesce(v_inv.status,'')) IN ('draft','entwurf','void','storniert','cancelled') THEN RETURN jsonb_build_object('claimed', false, 'reason', 'invalid'); END IF;
  IF coalesce(v_inv.balance,0) <= 0.009 THEN RETURN jsonb_build_object('claimed', false, 'reason', 'paid'); END IF;
  IF v_inv.handed_over_to IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'handed_over'); END IF;
  SELECT ce.action, ce.pause_until INTO v_case FROM public.op_light_case_events ce WHERE ce.invoice_id = p_invoice_id ORDER BY ce.created_at DESC LIMIT 1;
  IF FOUND AND v_case.action = 'set' AND (v_case.pause_until IS NULL OR v_case.pause_until >= current_date) THEN RETURN jsonb_build_object('claimed', false, 'reason', 'case_active'); END IF;
  -- Einzelfall-Sperre aus der Bankpruefung (manuelle Ruecklastschrift oder Auszugszeile der Pruefliste, Einzelpruefung offen).
  IF public.bank_invoice_review_hold(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold'); END IF;
  -- Ratenplan: solange die bis gestern faelligen Raten durch tatsaechliche Zahlungen gedeckt sind, keine Mahnung.
  IF EXISTS (SELECT 1 FROM public.op_light_installment_plans pl WHERE pl.invoice_id = p_invoice_id AND pl.status = 'active'
              AND coalesce((SELECT sum(it.amount) FROM public.op_light_installments it WHERE it.plan_id = pl.id AND it.due_date < current_date), 0)
                  <= coalesce(pl.total_amount, 0) - coalesce(v_inv.balance, 0) + 0.01)
  THEN RETURN jsonb_build_object('claimed', false, 'reason', 'plan_active'); END IF;
  -- Wegübergreifende Sperre: dieselbe Rechnung in 24 Stunden nicht zusätzlich über einen anderen Mahnweg.
  v_tokens := public.finance_dunning_invoice_tokens(ARRAY[p_invoice_id::text], ARRAY[v_inv.invoice_number, v_inv.legal_invoice_number]);
  FOREACH v_tok IN ARRAY v_tokens LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tok, 4713));
  END LOOP;
  SELECT max(a.created_at) INTO v_last FROM public.audit_logs a
   WHERE a.action = 'dunning_claim' AND a.module = 'finance'
     AND a.created_at > now() - interval '24 hours'
     AND a.details->'invoice_tokens' ?| v_tokens
     AND NOT EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance'
                      AND r.record_id = a.id::text AND r.details->>'status' = 'failed');
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'other_path', 'last_at', v_last, 'interval_hours', 24); END IF;
  v_last := NULL;
  BEGIN
    SELECT nullif(value,'')::numeric INTO v_hours FROM public.app_settings WHERE key = 'op_light_dunning_min_interval_hours' LIMIT 1;
  EXCEPTION WHEN others THEN v_hours := NULL;
  END;
  v_hours := greatest(coalesce(v_hours, 24), 1);
  SELECT max(l.sent_at) INTO v_last FROM public.op_light_dunning_log l
   WHERE l.invoice_id = p_invoice_id AND l.level = p_level AND l.send_status IN ('sent','claimed')
     AND (position('@' in coalesce(l.recipient_email,'')) = 0) = v_sms
     AND l.sent_at > now() - make_interval(secs => v_hours * 3600);
  IF v_last IS NOT NULL THEN RETURN jsonb_build_object('claimed', false, 'reason', 'recent', 'last_at', v_last, 'interval_hours', v_hours); END IF;
  INSERT INTO public.op_light_dunning_log (invoice_id, invoice_number, customer_name, recipient_email, level, subject, message, template, open_amount, due_date, send_status, track_token)
  VALUES (p_invoice_id, coalesce(v_inv.legal_invoice_number, v_inv.invoice_number), v_inv.customer_name, btrim(p_recipient), p_level, p_subject, p_message, 'finance-reminder',
          coalesce(p_open_amount, v_inv.balance), v_inv.due_date, 'claimed', p_track_token)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'op-light-dunning-' || v_id::text);
END;
$function$;