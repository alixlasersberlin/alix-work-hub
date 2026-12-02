
-- ===== Settings =====
CREATE TABLE public.ofc_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  service_active boolean NOT NULL DEFAULT true,
  emergency_stop boolean NOT NULL DEFAULT false,
  test_mode boolean NOT NULL DEFAULT true,
  production_released boolean NOT NULL DEFAULT false,
  production_released_at timestamptz,
  production_released_by uuid,
  reminder_hours integer[] NOT NULL DEFAULT ARRAY[24,48,72],
  escalation_hours integer NOT NULL DEFAULT 72,
  collective_reports_enabled boolean NOT NULL DEFAULT true,
  daily_report_enabled boolean NOT NULL DEFAULT true,
  daily_report_hour integer NOT NULL DEFAULT 8,
  timezone text NOT NULL DEFAULT 'Europe/Berlin',
  scheduler_interval_minutes integer NOT NULL DEFAULT 5,
  customer_emails_enabled boolean NOT NULL DEFAULT false CHECK (customer_emails_enabled = false),
  internal_notifications_enabled boolean NOT NULL DEFAULT true,
  callback_notifications_enabled boolean NOT NULL DEFAULT true,
  escalation_recipient_mode text NOT NULL DEFAULT 'all_super_admins' CHECK (escalation_recipient_mode IN ('all_super_admins','selected_super_admins')),
  escalation_recipient_ids uuid[] NOT NULL DEFAULT '{}',
  sender_email text,
  reply_to text,
  max_emails_per_run integer NOT NULL DEFAULT 50 CHECK (max_emails_per_run BETWEEN 1 AND 500),
  treat_inactive_as_closed boolean NOT NULL DEFAULT false,
  installed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT ofc_settings_hours_ok CHECK (
    cardinality(reminder_hours) = 3 AND reminder_hours[1] > 0 AND reminder_hours[1] < reminder_hours[2]
    AND reminder_hours[2] < reminder_hours[3] AND escalation_hours > 0
    AND daily_report_hour BETWEEN 0 AND 23 AND scheduler_interval_minutes BETWEEN 1 AND 60)
);
GRANT SELECT, UPDATE ON public.ofc_settings TO authenticated;
GRANT ALL ON public.ofc_settings TO service_role;
ALTER TABLE public.ofc_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_settings_read ON public.ofc_settings FOR SELECT TO authenticated
  USING ((SELECT public.has_role('Super Admin')) OR (SELECT public.has_role('Admin')));
CREATE POLICY ofc_settings_update ON public.ofc_settings FOR UPDATE TO authenticated
  USING ((SELECT public.has_role('Super Admin'))) WITH CHECK ((SELECT public.has_role('Super Admin')));
INSERT INTO public.ofc_settings (id) VALUES (1);

-- ===== Advisor aliases =====
CREATE TABLE public.ofc_advisor_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alias text NOT NULL,
  alias_normalized text NOT NULL UNIQUE CHECK (length(alias_normalized) > 0),
  employee_id uuid NOT NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ofc_advisor_aliases_employee_idx ON public.ofc_advisor_aliases (employee_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ofc_advisor_aliases TO authenticated;
GRANT ALL ON public.ofc_advisor_aliases TO service_role;
ALTER TABLE public.ofc_advisor_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_alias_read ON public.ofc_advisor_aliases FOR SELECT TO authenticated
  USING ((SELECT public.has_role('Super Admin')) OR (SELECT public.has_role('Admin')));
CREATE POLICY ofc_alias_insert ON public.ofc_advisor_aliases FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role('Super Admin')));
CREATE POLICY ofc_alias_update ON public.ofc_advisor_aliases FOR UPDATE TO authenticated
  USING ((SELECT public.has_role('Super Admin'))) WITH CHECK ((SELECT public.has_role('Super Admin')));
CREATE POLICY ofc_alias_delete ON public.ofc_advisor_aliases FOR DELETE TO authenticated
  USING ((SELECT public.has_role('Super Admin')));

-- ===== Offer state =====
CREATE TABLE public.ofc_offer_state (
  offer_id uuid PRIMARY KEY REFERENCES public.offers(id) ON DELETE CASCADE,
  offer_number text,
  tenant_id uuid,
  offer_created_at timestamptz NOT NULL,
  advisor_name text,
  employee_id uuid,
  reassigned_to uuid,
  responsibility_problem text CHECK (responsibility_problem IN ('missing','unmapped','inactive')),
  monitoring_active boolean NOT NULL DEFAULT false,
  is_legacy boolean NOT NULL DEFAULT false,
  legacy_released_at timestamptz,
  legacy_released_by uuid,
  current_stage smallint NOT NULL DEFAULT 0,
  next_reminder_at timestamptz,
  escalated_at timestamptz,
  first_contact_at timestamptz,
  last_contact_at timestamptz,
  contact_count integer NOT NULL DEFAULT 0,
  callback_at timestamptz,
  offer_value numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'EUR',
  closed_at timestamptz,
  closure_reason text,
  activated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ofc_state_employee_idx ON public.ofc_offer_state (employee_id);
CREATE INDEX ofc_state_reassigned_idx ON public.ofc_offer_state (reassigned_to);
CREATE INDEX ofc_state_active_idx ON public.ofc_offer_state (monitoring_active, offer_created_at);
CREATE INDEX ofc_state_tenant_idx ON public.ofc_offer_state (tenant_id);
CREATE INDEX ofc_state_number_idx ON public.ofc_offer_state (offer_number);
GRANT SELECT ON public.ofc_offer_state TO authenticated;
GRANT ALL ON public.ofc_offer_state TO service_role;
ALTER TABLE public.ofc_offer_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_state_read ON public.ofc_offer_state FOR SELECT TO authenticated
  USING (
    ((SELECT public.has_role('Super Admin')) OR (SELECT public.has_role('Admin'))
      OR coalesce(reassigned_to, employee_id) = (SELECT auth.uid()))
    AND ((SELECT NOT public.tenant_scope_restricted()) OR public.tenant_scope_id_ok(tenant_id))
  );

-- ===== Contact history =====
CREATE TABLE public.ofc_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES public.ofc_offer_state(offer_id) ON DELETE CASCADE,
  employee_id uuid NOT NULL DEFAULT auth.uid(),
  employee_name text,
  contact_type text NOT NULL CHECK (contact_type IN (
    'angerufen','erreicht','nicht_erreicht','email','whatsapp','persoenlich','online','rueckruf_vereinbart',
    'bedenkzeit','finanzierung','rueckfragen','ueberarbeitung','angenommen','abgelehnt','kein_interesse')),
  result text,
  note text CHECK (note IS NULL OR length(note) <= 5000),
  callback_at timestamptz,
  next_action text CHECK (next_action IS NULL OR length(next_action) <= 500),
  contacted_at timestamptz NOT NULL DEFAULT now(),
  callback_notified_at timestamptz,
  revisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  edited_at timestamptz,
  edited_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ofc_contacts_offer_idx ON public.ofc_contacts (offer_id, contacted_at DESC);
CREATE INDEX ofc_contacts_employee_idx ON public.ofc_contacts (employee_id);
CREATE INDEX ofc_contacts_callback_idx ON public.ofc_contacts (callback_at) WHERE callback_at IS NOT NULL AND callback_notified_at IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ofc_contacts TO authenticated;
GRANT ALL ON public.ofc_contacts TO service_role;
ALTER TABLE public.ofc_contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_contacts_read ON public.ofc_contacts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ofc_offer_state s WHERE s.offer_id = ofc_contacts.offer_id));
CREATE POLICY ofc_contacts_insert ON public.ofc_contacts FOR INSERT TO authenticated
  WITH CHECK (
    employee_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS TRUE)
    AND EXISTS (SELECT 1 FROM public.ofc_offer_state s WHERE s.offer_id = ofc_contacts.offer_id)
  );
CREATE POLICY ofc_contacts_update ON public.ofc_contacts FOR UPDATE TO authenticated
  USING (employee_id = (SELECT auth.uid()) OR (SELECT public.has_role('Super Admin')))
  WITH CHECK (employee_id = (SELECT auth.uid()) OR (SELECT public.has_role('Super Admin')));
CREATE POLICY ofc_contacts_delete ON public.ofc_contacts FOR DELETE TO authenticated
  USING ((SELECT public.has_role('Super Admin')));

-- ===== Send log (idempotency) =====
CREATE TABLE public.ofc_send_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('reminder_1','reminder_2','reminder_3','escalation','daily_report','unassigned_report','callback','test')),
  offer_id uuid REFERENCES public.ofc_offer_state(offer_id) ON DELETE SET NULL,
  employee_id uuid,
  recipient_user_id uuid,
  recipient_email text,
  subject text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('preview','queued','sending','sent','failed','cancelled','skipped')),
  reason text,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  provider_id text,
  offers_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  html text,
  run_id uuid,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ofc_send_offer_idx ON public.ofc_send_log (offer_id);
CREATE INDEX ofc_send_employee_idx ON public.ofc_send_log (employee_id, created_at DESC);
CREATE INDEX ofc_send_status_idx ON public.ofc_send_log (status, created_at DESC);
GRANT SELECT ON public.ofc_send_log TO authenticated;
GRANT ALL ON public.ofc_send_log TO service_role;
ALTER TABLE public.ofc_send_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_send_read ON public.ofc_send_log FOR SELECT TO authenticated
  USING ((SELECT public.has_role('Super Admin')) OR (SELECT public.has_role('Admin'))
    OR (kind IN ('reminder_1','reminder_2','reminder_3','callback') AND employee_id = (SELECT auth.uid())));

-- ===== Events / history =====
CREATE TABLE public.ofc_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid REFERENCES public.ofc_offer_state(offer_id) ON DELETE SET NULL,
  employee_id uuid,
  event_type text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ofc_events_offer_idx ON public.ofc_events (offer_id, created_at DESC);
CREATE INDEX ofc_events_employee_idx ON public.ofc_events (employee_id, created_at DESC);
GRANT SELECT ON public.ofc_events TO authenticated;
GRANT ALL ON public.ofc_events TO service_role;
ALTER TABLE public.ofc_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofc_events_read ON public.ofc_events FOR SELECT TO authenticated
  USING ((SELECT public.has_role('Super Admin')) OR (SELECT public.has_role('Admin'))
    OR (offer_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.ofc_offer_state s WHERE s.offer_id = ofc_events.offer_id)));

-- ===== Closure rule (mirrors _shared/offer-control-rules.ts closureReason) =====
CREATE OR REPLACE FUNCTION public.ofc_closure_reason(_status text, _approval text, _accepted timestamptz, _signed timestamptz, _declined timestamptz, _outcome text, _inactive_closed boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _accepted IS NOT NULL OR _signed IS NOT NULL THEN 'accepted'
    WHEN _declined IS NOT NULL THEN 'declined'
    WHEN lower(coalesce(_status,'')) IN ('signed','order','accepted','angenommen','contract','vertrag','declined','rejected','abgelehnt','cancelled','canceled','storniert','expired','abgelaufen','closed','abgeschlossen','void') THEN 'status_closed'
    WHEN lower(coalesce(_outcome,'')) IN ('gewonnen','verloren','abgelehnt','storniert','abgelaufen','kein_interesse') THEN 'outcome_closed'
    WHEN lower(coalesce(_outcome,'')) = 'inaktiv' AND _inactive_closed THEN 'inactive'
    WHEN lower(coalesce(_approval,'')) <> 'approved' THEN 'not_released'
    ELSE NULL END
$$;

-- Event-driven activation / termination (never blocks offer saves)
CREATE OR REPLACE FUNCTION public.ofc_sync_offer(_offer_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o record; st record; cfg record; reason text; v_outcome text; v_currency text;
BEGIN
  SELECT * INTO o FROM public.offers WHERE id = _offer_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ofc_settings WHERE id = 1;
  SELECT outcome INTO v_outcome FROM public.offer_outcomes WHERE offer_number = o.offer_number;
  reason := public.ofc_closure_reason(o.status, o.approval_status, o.accepted_at, o.signed_at, o.declined_at, v_outcome, coalesce(cfg.treat_inactive_as_closed,false));
  v_currency := upper(coalesce(nullif(o.payload->'totals'->>'currency',''), nullif(o.payload->>'currency',''), 'EUR'));
  SELECT * INTO st FROM public.ofc_offer_state WHERE offer_id = _offer_id FOR UPDATE;

  IF NOT FOUND THEN
    IF reason IS NOT NULL THEN RETURN; END IF;
    INSERT INTO public.ofc_offer_state (offer_id, offer_number, tenant_id, offer_created_at, advisor_name, monitoring_active, is_legacy, offer_value, currency)
    VALUES (o.id, o.offer_number, o.tenant_id, coalesce(o.created_at, now()), nullif(trim(o.payload->>'salesAdvisor'),''),
            o.created_at >= cfg.installed_at, o.created_at < cfg.installed_at, coalesce(o.total_gross,0), v_currency);
    INSERT INTO public.ofc_events (offer_id, event_type, details)
    VALUES (o.id, 'monitoring_started', jsonb_build_object('offer_number', o.offer_number, 'legacy', o.created_at < cfg.installed_at));
    RETURN;
  END IF;

  IF coalesce(st.advisor_name,'') IS DISTINCT FROM coalesce(nullif(trim(o.payload->>'salesAdvisor'),''),'') THEN
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details)
    VALUES (o.id, st.employee_id, 'advisor_changed', jsonb_build_object('from', st.advisor_name, 'to', nullif(trim(o.payload->>'salesAdvisor'),'')));
  END IF;

  UPDATE public.ofc_offer_state SET
    offer_number = o.offer_number, tenant_id = o.tenant_id,
    advisor_name = nullif(trim(o.payload->>'salesAdvisor'),''),
    offer_value = coalesce(o.total_gross,0), currency = v_currency, updated_at = now()
  WHERE offer_id = _offer_id;

  IF reason IS NOT NULL AND reason <> 'not_released' AND st.closed_at IS NULL THEN
    UPDATE public.ofc_offer_state SET monitoring_active = false, closed_at = now(), closure_reason = reason, next_reminder_at = NULL, updated_at = now()
    WHERE offer_id = _offer_id;
    UPDATE public.ofc_send_log SET status = 'cancelled', reason = 'offer_closed:' || reason, updated_at = now()
    WHERE offer_id = _offer_id AND status IN ('queued','preview');
    UPDATE public.app_notifications SET read_at = now()
    WHERE read_at IS NULL AND category = 'offer_control' AND metadata->>'ofc_offer_id' = _offer_id::text;
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details)
    VALUES (o.id, coalesce(st.reassigned_to, st.employee_id), 'monitoring_ended', jsonb_build_object('reason', reason, 'status', o.status, 'outcome', v_outcome));
  ELSIF reason = 'not_released' AND st.closed_at IS NULL AND st.monitoring_active THEN
    UPDATE public.ofc_offer_state SET monitoring_active = false, updated_at = now() WHERE offer_id = _offer_id;
    INSERT INTO public.ofc_events (offer_id, event_type, details) VALUES (o.id, 'monitoring_paused', jsonb_build_object('reason','approval_withdrawn'));
  ELSIF reason IS NULL AND st.closed_at IS NOT NULL THEN
    -- reopened (e.g. outcome reset): resume with original age; legacy rows stay gated
    UPDATE public.ofc_offer_state SET closed_at = NULL, closure_reason = NULL,
      monitoring_active = (NOT st.is_legacy OR st.legacy_released_at IS NOT NULL), updated_at = now()
    WHERE offer_id = _offer_id;
    INSERT INTO public.ofc_events (offer_id, event_type, details) VALUES (o.id, 'monitoring_resumed', '{}'::jsonb);
  ELSIF reason IS NULL AND NOT st.monitoring_active AND st.closed_at IS NULL AND (NOT st.is_legacy OR st.legacy_released_at IS NOT NULL) THEN
    UPDATE public.ofc_offer_state SET monitoring_active = true, updated_at = now() WHERE offer_id = _offer_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.ofc_sync_offer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ofc_sync_offer(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ofc_offers_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM public.ofc_sync_offer(NEW.id);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'ofc_sync_offer failed for %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ofc_offers_trigger() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ofc_offers_sync
AFTER INSERT OR UPDATE OF status, approval_status, accepted_at, declined_at, signed_at, payload, total_gross ON public.offers
FOR EACH ROW EXECUTE FUNCTION public.ofc_offers_trigger();

CREATE OR REPLACE FUNCTION public.ofc_outcomes_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  BEGIN
    SELECT id INTO v_id FROM public.offers WHERE offer_number = NEW.offer_number ORDER BY created_at DESC LIMIT 1;
    IF v_id IS NOT NULL THEN PERFORM public.ofc_sync_offer(v_id); END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'ofc outcome sync failed for %: %', NEW.offer_number, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ofc_outcomes_trigger() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ofc_outcomes_sync
AFTER INSERT OR UPDATE OF outcome ON public.offer_outcomes
FOR EACH ROW EXECUTE FUNCTION public.ofc_outcomes_trigger();

-- ===== Contact side effects + revision log =====
CREATE OR REPLACE FUNCTION public.ofc_contacts_before()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.employee_name := coalesce((SELECT full_name FROM public.user_profiles WHERE id = NEW.employee_id), NEW.employee_name);
    NEW.revisions := '[]'::jsonb; NEW.edited_at := NULL; NEW.edited_by := NULL; NEW.callback_notified_at := NULL;
    NEW.created_at := now();
    IF NEW.contacted_at > now() + interval '5 minutes' THEN NEW.contacted_at := now(); END IF;
  ELSE
    NEW.offer_id := OLD.offer_id; NEW.employee_id := OLD.employee_id; NEW.employee_name := OLD.employee_name; NEW.created_at := OLD.created_at;
    IF auth.uid() IS NOT NULL THEN NEW.callback_notified_at := CASE WHEN NEW.callback_at IS DISTINCT FROM OLD.callback_at THEN NULL ELSE OLD.callback_notified_at END; END IF;
    IF (NEW.contact_type, NEW.result, NEW.note, NEW.callback_at, NEW.next_action, NEW.contacted_at)
       IS DISTINCT FROM (OLD.contact_type, OLD.result, OLD.note, OLD.callback_at, OLD.next_action, OLD.contacted_at) THEN
      NEW.revisions := OLD.revisions || jsonb_build_array(jsonb_build_object(
        'changed_at', now(), 'changed_by', auth.uid(),
        'before', jsonb_build_object('contact_type', OLD.contact_type, 'result', OLD.result, 'note', OLD.note,
          'callback_at', OLD.callback_at, 'next_action', OLD.next_action, 'contacted_at', OLD.contacted_at)));
      NEW.edited_at := now(); NEW.edited_by := auth.uid();
    ELSE
      NEW.revisions := OLD.revisions;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ofc_contacts_before() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ofc_contacts_before BEFORE INSERT OR UPDATE ON public.ofc_contacts
FOR EACH ROW EXECUTE FUNCTION public.ofc_contacts_before();

CREATE OR REPLACE FUNCTION public.ofc_contacts_after()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_offer uuid := coalesce(NEW.offer_id, OLD.offer_id);
BEGIN
  UPDATE public.ofc_offer_state s SET
    contact_count = (SELECT count(*) FROM public.ofc_contacts c WHERE c.offer_id = v_offer),
    first_contact_at = (SELECT min(contacted_at) FROM public.ofc_contacts c WHERE c.offer_id = v_offer),
    last_contact_at = (SELECT max(contacted_at) FROM public.ofc_contacts c WHERE c.offer_id = v_offer),
    callback_at = (SELECT min(callback_at) FROM public.ofc_contacts c WHERE c.offer_id = v_offer AND c.callback_at IS NOT NULL AND c.callback_notified_at IS NULL),
    updated_at = now()
  WHERE s.offer_id = v_offer;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details, actor)
    VALUES (v_offer, NEW.employee_id, 'contact_documented', jsonb_build_object('contact_type', NEW.contact_type, 'callback_at', NEW.callback_at), NEW.employee_id);
  ELSIF TG_OP = 'UPDATE' AND NEW.edited_at IS DISTINCT FROM OLD.edited_at THEN
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details, actor)
    VALUES (v_offer, NEW.employee_id, 'contact_edited', jsonb_build_object('contact_id', NEW.id), auth.uid());
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details, actor)
    VALUES (v_offer, OLD.employee_id, 'contact_deleted', jsonb_build_object('contact_id', OLD.id, 'contact_type', OLD.contact_type, 'note', OLD.note), auth.uid());
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ofc_contacts_after() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ofc_contacts_after AFTER INSERT OR UPDATE OR DELETE ON public.ofc_contacts
FOR EACH ROW EXECUTE FUNCTION public.ofc_contacts_after();

-- ===== Settings audit + release stamping =====
CREATE OR REPLACE FUNCTION public.ofc_settings_before()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.id := 1; NEW.installed_at := OLD.installed_at; NEW.customer_emails_enabled := false;
  NEW.updated_at := now(); NEW.updated_by := auth.uid();
  IF NEW.production_released AND NOT OLD.production_released THEN
    NEW.production_released_at := now(); NEW.production_released_by := auth.uid();
  ELSIF NOT NEW.production_released THEN
    NEW.production_released_at := NULL; NEW.production_released_by := NULL;
  ELSE
    NEW.production_released_at := OLD.production_released_at; NEW.production_released_by := OLD.production_released_by;
  END IF;
  INSERT INTO public.ofc_events (event_type, details, actor)
  VALUES ('settings_changed', jsonb_build_object('before', to_jsonb(OLD) - 'updated_at', 'after', to_jsonb(NEW) - 'updated_at'), auth.uid());
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ofc_settings_before() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ofc_settings_before BEFORE UPDATE ON public.ofc_settings
FOR EACH ROW EXECUTE FUNCTION public.ofc_settings_before();

CREATE OR REPLACE FUNCTION public.ofc_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER trg_ofc_alias_touch BEFORE UPDATE ON public.ofc_advisor_aliases FOR EACH ROW EXECUTE FUNCTION public.ofc_touch();
CREATE TRIGGER trg_ofc_send_touch BEFORE UPDATE ON public.ofc_send_log FOR EACH ROW EXECUTE FUNCTION public.ofc_touch();

-- ===== Super-Admin actions =====
CREATE OR REPLACE FUNCTION public.ofc_reassign_offer(_offer_id uuid, _employee_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE st record;
BEGIN
  IF NOT public.has_role('Super Admin') THEN RAISE EXCEPTION 'Nur Super Admin' USING ERRCODE = '42501'; END IF;
  IF _employee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = _employee_id AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'Mitarbeiter ist nicht aktiv' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO st FROM public.ofc_offer_state WHERE offer_id = _offer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Angebot wird nicht überwacht' USING ERRCODE = '22023'; END IF;
  UPDATE public.ofc_offer_state SET reassigned_to = _employee_id, updated_at = now() WHERE offer_id = _offer_id;
  INSERT INTO public.ofc_events (offer_id, employee_id, event_type, details, actor)
  VALUES (_offer_id, _employee_id, 'responsibility_changed',
    jsonb_build_object('from', coalesce(st.reassigned_to, st.employee_id), 'to', _employee_id), auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.ofc_reassign_offer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ofc_reassign_offer(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ofc_release_legacy(_limit integer, _employee_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF NOT public.has_role('Super Admin') THEN RAISE EXCEPTION 'Nur Super Admin' USING ERRCODE = '42501'; END IF;
  IF _limit IS NULL OR _limit < 1 OR _limit > 500 THEN RAISE EXCEPTION 'Gruppengröße 1–500' USING ERRCODE = '22023'; END IF;
  WITH pick AS (
    SELECT offer_id FROM public.ofc_offer_state
    WHERE is_legacy AND legacy_released_at IS NULL AND closed_at IS NULL
      AND (_employee_id IS NULL OR coalesce(reassigned_to, employee_id) = _employee_id)
    ORDER BY offer_created_at DESC LIMIT _limit FOR UPDATE)
  UPDATE public.ofc_offer_state s SET legacy_released_at = now(), legacy_released_by = auth.uid(), monitoring_active = true, updated_at = now()
  FROM pick WHERE s.offer_id = pick.offer_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.ofc_events (event_type, employee_id, details, actor)
  VALUES ('legacy_batch_released', _employee_id, jsonb_build_object('count', n, 'limit', _limit), auth.uid());
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.ofc_release_legacy(integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ofc_release_legacy(integer, uuid) TO authenticated, service_role;

-- ===== Backfill: current open, released offers as legacy (no sending) =====
INSERT INTO public.ofc_offer_state (offer_id, offer_number, tenant_id, offer_created_at, advisor_name, monitoring_active, is_legacy, offer_value, currency)
SELECT o.id, o.offer_number, o.tenant_id, coalesce(o.created_at, now()), nullif(trim(o.payload->>'salesAdvisor'),''), false, true,
       coalesce(o.total_gross,0), upper(coalesce(nullif(o.payload->'totals'->>'currency',''), nullif(o.payload->>'currency',''), 'EUR'))
FROM public.offers o
LEFT JOIN public.offer_outcomes oc ON oc.offer_number = o.offer_number
WHERE public.ofc_closure_reason(o.status, o.approval_status, o.accepted_at, o.signed_at, o.declined_at, oc.outcome, false) IS NULL
ON CONFLICT (offer_id) DO NOTHING;
