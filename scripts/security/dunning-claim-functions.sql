-- op-light-dunning-claim: atomic claim before a reminder leaves the system, tested by dunning-claim-regression.py.
-- A reminder for the same invoice, level and channel is claimed at most once per minimum interval
-- (app_settings.op_light_dunning_min_interval_hours, default 24). The claim row is written under the invoice
-- row lock before any message is sent; an unconfirmed send stays claimed and is never repeated automatically.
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

CREATE OR REPLACE FUNCTION fibu_due_date_private.fibu_light_finish_dunning(p_claim_id uuid, p_send_status text, p_error text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_row public.op_light_dunning_log%ROWTYPE;
BEGIN
  IF NOT public.can_use_fibu_light() THEN RAISE EXCEPTION 'Keine Berechtigung fuer FIBU LIGHT.'; END IF;
  IF p_send_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Unzulaessiger Versandstatus.'; END IF;
  UPDATE public.op_light_dunning_log l SET send_status = p_send_status, error_message = left(p_error, 500), sent_at = now()
   WHERE l.id = p_claim_id AND l.send_status = 'claimed' AND l.sent_by IS NOT DISTINCT FROM auth.uid()
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.log_audit_event('FIBU_LIGHT_DUNNING', 'fibu-light', v_row.invoice_id::text,
    jsonb_build_object('level', v_row.level, 'recipient', v_row.recipient_email, 'status', p_send_status, 'invoice_number', v_row.invoice_number, 'claim_id', v_row.id), NULL, NULL);
  RETURN true;
END;
$function$;

-- Public entry points are invoker facades; the definer bodies are not reachable through the API schema.
CREATE OR REPLACE FUNCTION public.fibu_light_claim_dunning(p_invoice_id uuid, p_level smallint, p_recipient text, p_subject text, p_message text DEFAULT NULL, p_open_amount numeric DEFAULT NULL, p_track_token uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT fibu_due_date_private.fibu_light_claim_dunning(p_invoice_id, p_level, p_recipient, p_subject, p_message, p_open_amount, p_track_token); $function$;

CREATE OR REPLACE FUNCTION public.fibu_light_finish_dunning(p_claim_id uuid, p_send_status text, p_error text DEFAULT NULL)
 RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT fibu_due_date_private.fibu_light_finish_dunning(p_claim_id, p_send_status, p_error); $function$;

-- GRANTS (live only; local test database has no API roles)
REVOKE ALL ON FUNCTION fibu_due_date_private.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION fibu_due_date_private.fibu_light_finish_dunning(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fibu_due_date_private.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fibu_due_date_private.fibu_light_finish_dunning(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fibu_light_finish_dunning(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fibu_light_claim_dunning(uuid, smallint, text, text, text, numeric, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fibu_light_finish_dunning(uuid, text, text) TO authenticated, service_role;
