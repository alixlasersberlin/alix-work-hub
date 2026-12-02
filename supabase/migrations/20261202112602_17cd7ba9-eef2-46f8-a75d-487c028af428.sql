
CREATE OR REPLACE FUNCTION public.ofc_sync_offer(_offer_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o record; st record; cfg record; v_reason text; v_outcome text; v_currency text; v_adv text;
BEGIN
  SELECT * INTO o FROM public.offers WHERE id = _offer_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ofc_settings WHERE id = 1;
  SELECT oc.outcome INTO v_outcome FROM public.offer_outcomes oc WHERE oc.offer_number = o.offer_number;
  v_reason := public.ofc_closure_reason(o.status, o.approval_status, o.accepted_at, o.signed_at, o.declined_at, v_outcome, coalesce(cfg.treat_inactive_as_closed,false));
  v_currency := upper(coalesce(nullif(o.payload->'totals'->>'currency',''), nullif(o.payload->>'currency',''), 'EUR'));
  v_adv := nullif(trim(o.payload->>'salesAdvisor'),'');
  SELECT * INTO st FROM public.ofc_offer_state s WHERE s.offer_id = _offer_id FOR UPDATE;

  IF NOT FOUND THEN
    IF v_reason IS NOT NULL THEN RETURN; END IF;
    INSERT INTO public.ofc_offer_state (offer_id, offer_number, tenant_id, offer_created_at, advisor_name, monitoring_active, is_legacy, offer_value, currency)
    VALUES (o.id, o.offer_number, o.tenant_id, coalesce(o.created_at, now()), v_adv,
            o.created_at >= cfg.installed_at, o.created_at < cfg.installed_at, coalesce(o.total_gross,0), v_currency);
    INSERT INTO public.ofc_events (offer_id, event_type, details)
    VALUES (o.id, 'monitoring_started', jsonb_build_object('offer_number', o.offer_number, 'legacy', o.created_at < cfg.installed_at));
    RETURN;
  END IF;

  IF coalesce(st.advisor_name,'') IS DISTINCT FROM coalesce(v_adv,'') THEN
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details)
    VALUES (o.id, st.employee_id, 'advisor_changed', jsonb_build_object('from', st.advisor_name, 'to', v_adv));
  END IF;

  UPDATE public.ofc_offer_state s SET
    offer_number = o.offer_number, tenant_id = o.tenant_id, advisor_name = v_adv,
    offer_value = coalesce(o.total_gross,0), currency = v_currency, updated_at = now()
  WHERE s.offer_id = _offer_id;

  IF v_reason IS NOT NULL AND v_reason <> 'not_released' AND st.closed_at IS NULL THEN
    UPDATE public.ofc_offer_state s SET monitoring_active = false, closed_at = now(), closure_reason = v_reason, next_reminder_at = NULL, updated_at = now()
    WHERE s.offer_id = _offer_id;
    UPDATE public.ofc_send_log l SET status = 'cancelled', reason = 'offer_closed:' || v_reason, updated_at = now()
    WHERE l.offer_id = _offer_id AND l.status IN ('queued','preview');
    UPDATE public.app_notifications n SET read_at = now()
    WHERE n.read_at IS NULL AND n.category = 'offer_control' AND n.metadata->>'ofc_offer_id' = _offer_id::text;
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details)
    VALUES (o.id, coalesce(st.reassigned_to, st.employee_id), 'monitoring_ended', jsonb_build_object('reason', v_reason, 'status', o.status, 'outcome', v_outcome));
  ELSIF v_reason = 'not_released' AND st.closed_at IS NULL AND st.monitoring_active THEN
    UPDATE public.ofc_offer_state s SET monitoring_active = false, updated_at = now() WHERE s.offer_id = _offer_id;
    INSERT INTO public.ofc_events (offer_id, event_type, details) VALUES (o.id, 'monitoring_paused', jsonb_build_object('reason','approval_withdrawn'));
  ELSIF v_reason IS NULL AND st.closed_at IS NOT NULL THEN
    UPDATE public.ofc_offer_state s SET closed_at = NULL, closure_reason = NULL,
      monitoring_active = (NOT st.is_legacy OR st.legacy_released_at IS NOT NULL), updated_at = now()
    WHERE s.offer_id = _offer_id;
    INSERT INTO public.ofc_events (offer_id, event_type, details) VALUES (o.id, 'monitoring_resumed', '{}'::jsonb);
  ELSIF v_reason IS NULL AND NOT st.monitoring_active AND st.closed_at IS NULL AND (NOT st.is_legacy OR st.legacy_released_at IS NOT NULL) THEN
    UPDATE public.ofc_offer_state s SET monitoring_active = true, updated_at = now() WHERE s.offer_id = _offer_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.ofc_sync_offer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ofc_sync_offer(uuid) TO service_role;
