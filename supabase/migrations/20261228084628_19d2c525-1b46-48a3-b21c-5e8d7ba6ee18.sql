CREATE OR REPLACE FUNCTION public.bank_invoice_review_hold(p_invoice_ids text[], p_invoice_numbers text[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
 WITH ids AS (SELECT DISTINCT lower(btrim(x)) v FROM unnest(coalesce(p_invoice_ids, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL),
      nums AS (SELECT DISTINCT upper(btrim(x)) v FROM unnest(coalesce(p_invoice_numbers, '{}'::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL)
 SELECT EXISTS (
   SELECT 1 FROM public.bank_transactions t
    WHERE (t.raw_data->>'source' = 'manual_return_debit'
           OR EXISTS (SELECT 1 FROM public.bank_audit_log l WHERE l.bank_transaction_id = t.id AND l.action = 'auszugszeile_pruefliste'))
      AND NOT EXISTS (SELECT 1 FROM public.bank_audit_log l WHERE l.bank_transaction_id = t.id AND l.action = 'einzelpruefung_abgeschlossen')
      AND (EXISTS (SELECT 1 FROM public.bank_return_debits r WHERE r.bank_transaction_id = t.id
                    AND (lower(r.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(r.invoice_number)) IN (SELECT v FROM nums)))
        OR EXISTS (SELECT 1 FROM public.bank_return_debits r JOIN public.bank_return_debit_allocations a ON a.return_debit_id = r.id
                    WHERE r.bank_transaction_id = t.id
                      AND (lower(a.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(a.invoice_number)) IN (SELECT v FROM nums)))
        OR EXISTS (SELECT 1 FROM public.bank_transaction_allocations a WHERE a.bank_transaction_id = t.id
                    AND (lower(a.invoice_id) IN (SELECT v FROM ids) OR upper(btrim(a.invoice_number)) IN (SELECT v FROM nums)))));
$function$;

CREATE OR REPLACE FUNCTION public.finance_dunning_claim(p_scope text, p_record text, p_level text, p_channel text, p_automatic boolean,
    p_actor uuid DEFAULT NULL, p_invoice_ids text[] DEFAULT NULL, p_invoice_numbers text[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_key text; v_hours numeric; v_last timestamptz; v_id uuid;
BEGIN
  IF nullif(btrim(p_scope),'') IS NULL OR nullif(btrim(p_record),'') IS NULL OR nullif(btrim(p_level),'') IS NULL
     OR p_channel NOT IN ('email','sms','whatsapp','letter') OR p_automatic IS NULL
     OR position('|' in p_scope || p_record || p_level) > 0 THEN
    RAISE EXCEPTION 'Mahnreservierung unvollstaendig.';
  END IF;
  IF public.bank_invoice_review_hold(p_invoice_ids, p_invoice_numbers) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'review_hold');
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
                             'automatic', p_automatic, 'interval_hours', v_hours))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('claimed', true, 'claim_id', v_id, 'idempotency_key', 'dunning-' || v_id::text);
END;
$function$;

CREATE OR REPLACE FUNCTION public.finance_dunning_finish(p_claim_id uuid, p_status text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Unzulaessiger Versandstatus.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_claim_id::text, 4712));
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.id = p_claim_id AND a.action = 'dunning_claim' AND a.module = 'finance')
     OR EXISTS (SELECT 1 FROM public.audit_logs r WHERE r.action = 'dunning_claim_result' AND r.module = 'finance' AND r.record_id = p_claim_id::text)
  THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (user_id, action, module, record_id, details)
  VALUES (NULL, 'dunning_claim_result', 'finance', p_claim_id::text, jsonb_build_object('status', p_status));
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.bank_invoice_review_hold(text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finance_dunning_claim(text, text, text, text, boolean, uuid, text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finance_dunning_finish(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_invoice_review_hold(text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.finance_dunning_claim(text, text, text, text, boolean, uuid, text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.finance_dunning_finish(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL, p_open_amount numeric DEFAULT NULL, p_track_token uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_inv public.zoho_invoices%ROWTYPE; v_id uuid; v_hours numeric; v_last timestamptz; v_case record;
        v_sms boolean := position('@' in coalesce(p_recipient,'')) = 0;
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