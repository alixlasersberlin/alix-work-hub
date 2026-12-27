
CREATE SEQUENCE IF NOT EXISTS public.lo_number_seq;

CREATE TABLE public.lo_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  live_enabled boolean NOT NULL DEFAULT false,
  live_enabled_by uuid,
  live_enabled_at timestamptz,
  default_validity_days integer NOT NULL DEFAULT 5 CHECK (default_validity_days BETWEEN 1 AND 90),
  followup_days integer NOT NULL DEFAULT 5 CHECK (followup_days = 5),
  link_ttl_days integer NOT NULL DEFAULT 14 CHECK (link_ttl_days BETWEEN 1 AND 60),
  templates jsonb NOT NULL DEFAULT '{}'::jsonb,
  whatsapp_template_name text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.lo_settings TO authenticated;
GRANT ALL ON public.lo_settings TO service_role;
ALTER TABLE public.lo_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_settings_super_admin_read ON public.lo_settings FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));
INSERT INTO public.lo_settings (id) VALUES (true);

CREATE TABLE public.lo_test_originals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_number text NOT NULL UNIQUE CHECK (offer_number LIKE 'TEST-%'),
  offer_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text,
  customer_phone text,
  country text,
  device text,
  advisor text,
  payload jsonb NOT NULL,
  total_net numeric(14,2) NOT NULL,
  total_tax numeric(14,2) NOT NULL,
  total_gross numeric(14,2) NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.lo_test_originals TO authenticated;
GRANT ALL ON public.lo_test_originals TO service_role;
ALTER TABLE public.lo_test_originals ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_test_originals_super_admin_read ON public.lo_test_originals FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE TABLE public.lo_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lo_number text NOT NULL UNIQUE,
  is_test boolean NOT NULL,
  original_offer_id uuid NOT NULL,
  original_offer_number text NOT NULL,
  customer_id uuid,
  customer_name text,
  customer_email text,
  customer_phone text,
  tenant_id uuid,
  country text,
  device text,
  advisor text,
  batch_id uuid NOT NULL,
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR','CHF')),
  old_net numeric(14,2) NOT NULL CHECK (old_net >= 0),
  old_tax numeric(14,2) NOT NULL CHECK (old_tax >= 0),
  old_gross numeric(14,2) NOT NULL CHECK (old_gross >= 0),
  existing_discount_gross numeric(14,2) NOT NULL DEFAULT 0 CHECK (existing_discount_gross >= 0),
  extra_discount_net numeric(14,2) NOT NULL CHECK (extra_discount_net > 0),
  new_net numeric(14,2) NOT NULL CHECK (new_net >= 0),
  new_tax numeric(14,2) NOT NULL CHECK (new_tax >= 0),
  new_gross numeric(14,2) NOT NULL CHECK (new_gross >= 0),
  savings_gross numeric(14,2) NOT NULL CHECK (savings_gross > 0),
  discount_spec jsonb NOT NULL,
  lines jsonb NOT NULL,
  payload jsonb NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  valid_until date NOT NULL,
  responsible_user_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','sent','opened','followup','replied','accepted','failed','expired','declined','withdrawn')),
  first_accepted_at timestamptz,
  opened_at timestamptz,
  replied_at timestamptz,
  reply_channel text,
  followup_state text NOT NULL DEFAULT 'none' CHECK (followup_state IN ('none','scheduled','due','done','cancelled')),
  followup_due_at timestamptz,
  followup_notified_at timestamptz,
  followup_closed_at timestamptz,
  followup_note text,
  expired_at timestamptz,
  closed_at timestamptz,
  outcome text CHECK (outcome IN ('accepted','order','declined','withdrawn')),
  close_reason text,
  revenue_gross numeric(14,2),
  link_nonce text NOT NULL DEFAULT encode(extensions.gen_random_bytes(16),'hex'),
  link_expires_at timestamptz NOT NULL,
  link_revoked_at timestamptz,
  pdf_path text,
  pdf_sha256 text,
  CHECK (new_net <= old_net),
  UNIQUE (original_offer_id, batch_id)
);
CREATE UNIQUE INDEX lo_offers_one_open_per_original ON public.lo_offers (original_offer_id) WHERE closed_at IS NULL;
CREATE INDEX lo_offers_customer_idx ON public.lo_offers (customer_id);
CREATE INDEX lo_offers_followup_idx ON public.lo_offers (followup_state, followup_due_at);
CREATE INDEX lo_offers_batch_idx ON public.lo_offers (batch_id);
GRANT SELECT ON public.lo_offers TO authenticated;
GRANT ALL ON public.lo_offers TO service_role;
ALTER TABLE public.lo_offers ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_offers_super_admin_read ON public.lo_offers FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE TABLE public.lo_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lo_offer_id uuid NOT NULL REFERENCES public.lo_offers(id),
  is_test boolean NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','sms')),
  recipient text NOT NULL,
  subject text,
  body text NOT NULL,
  with_pdf boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('reserved','accepted','delivered','opened','read','failed','unknown','blocked')),
  block_reason text,
  provider text,
  provider_message_id text,
  attempt integer NOT NULL DEFAULT 1,
  reserved_at timestamptz,
  accepted_at timestamptz,
  delivered_at timestamptz,
  opened_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  replied_at timestamptz,
  error text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Kein Doppelversand: je Sonderangebot und Kanal höchstens eine laufende oder angenommene Nachricht.
CREATE UNIQUE INDEX lo_messages_one_active ON public.lo_messages (lo_offer_id, channel)
  WHERE status IN ('reserved','accepted','delivered','opened','read','unknown');
CREATE UNIQUE INDEX lo_messages_provider_id ON public.lo_messages (provider, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX lo_messages_offer_idx ON public.lo_messages (lo_offer_id);
GRANT SELECT ON public.lo_messages TO authenticated;
GRANT ALL ON public.lo_messages TO service_role;
ALTER TABLE public.lo_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_messages_super_admin_read ON public.lo_messages FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE TABLE public.lo_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lo_offer_id uuid REFERENCES public.lo_offers(id),
  message_id uuid REFERENCES public.lo_messages(id),
  is_test boolean NOT NULL,
  kind text NOT NULL,
  source text NOT NULL CHECK (source IN ('system','admin','provider','customer')),
  dedupe_key text UNIQUE,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lo_events_offer_idx ON public.lo_events (lo_offer_id, id);
CREATE INDEX lo_events_message_idx ON public.lo_events (message_id);
GRANT SELECT ON public.lo_events TO authenticated;
GRANT SELECT, INSERT ON public.lo_events TO service_role;
ALTER TABLE public.lo_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_events_super_admin_read ON public.lo_events FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE OR REPLACE FUNCTION public.lo_events_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'lo_events ist unveränderbar';
END $$;
CREATE TRIGGER lo_events_no_change BEFORE UPDATE OR DELETE ON public.lo_events
  FOR EACH ROW EXECUTE FUNCTION public.lo_events_immutable();
CREATE TRIGGER lo_events_no_truncate BEFORE TRUNCATE ON public.lo_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.lo_events_immutable();

CREATE TABLE public.lo_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_test boolean NOT NULL,
  customer_id uuid,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','sms')),
  contact text NOT NULL,
  basis text NOT NULL CHECK (basis IN ('einwilligung','bestandskunde','angebotsanfrage')),
  evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 5 AND 1000),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text
);
CREATE INDEX lo_permissions_lookup ON public.lo_permissions (channel, contact);
CREATE UNIQUE INDEX lo_permissions_one_active ON public.lo_permissions (is_test, channel, contact) WHERE revoked_at IS NULL;
GRANT SELECT ON public.lo_permissions TO authenticated;
GRANT ALL ON public.lo_permissions TO service_role;
ALTER TABLE public.lo_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_permissions_super_admin_read ON public.lo_permissions FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

-- ---------- Serverfunktionen (nur Serverdienst) ----------

CREATE OR REPLACE FUNCTION public.lo_next_number() RETURNS text
LANGUAGE sql SET search_path = '' AS $$
  SELECT 'LSO-' || to_char(now() AT TIME ZONE 'Europe/Berlin','YYYY') || '-' || lpad(nextval('public.lo_number_seq')::text, 5, '0');
$$;

CREATE OR REPLACE FUNCTION public.lo_refresh_status(p_offer uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers; s text; n_ok int; n_open int; n_fail int;
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) FILTER (WHERE status IN ('accepted','delivered','opened','read')),
         count(*) FILTER (WHERE status IN ('opened','read')),
         count(*) FILTER (WHERE status = 'failed')
    INTO n_ok, n_open, n_fail FROM public.lo_messages WHERE lo_offer_id = p_offer;
  s := CASE
    WHEN o.outcome IN ('accepted','order') THEN 'accepted'
    WHEN o.outcome = 'declined' THEN 'declined'
    WHEN o.outcome = 'withdrawn' THEN 'withdrawn'
    WHEN o.replied_at IS NOT NULL THEN 'replied'
    WHEN o.followup_state = 'due' THEN 'followup'
    WHEN o.expired_at IS NOT NULL THEN 'expired'
    WHEN n_open > 0 OR o.opened_at IS NOT NULL THEN 'opened'
    WHEN n_ok > 0 THEN 'sent'
    WHEN n_fail > 0 THEN 'failed'
    ELSE 'prepared' END;
  UPDATE public.lo_offers SET status = s WHERE id = p_offer AND status IS DISTINCT FROM s;
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.lo_reserve_message(
  p_offer uuid, p_channel text, p_recipient text, p_subject text, p_body text, p_with_pdf boolean, p_actor uuid
) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers; v_id uuid; v_attempt int;
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_NOT_FOUND'; END IF;
  IF o.closed_at IS NOT NULL OR o.outcome IS NOT NULL THEN RAISE EXCEPTION 'LO_CLOSED'; END IF;
  IF o.expired_at IS NOT NULL OR o.valid_until < (now() AT TIME ZONE 'Europe/Berlin')::date THEN RAISE EXCEPTION 'LO_EXPIRED'; END IF;
  IF o.link_revoked_at IS NOT NULL THEN RAISE EXCEPTION 'LO_LINK_REVOKED'; END IF;
  SELECT count(*) + 1 INTO v_attempt FROM public.lo_messages WHERE lo_offer_id = p_offer AND channel = p_channel AND status = 'failed';
  INSERT INTO public.lo_messages (lo_offer_id, is_test, channel, recipient, subject, body, with_pdf, status, attempt, reserved_at, created_by)
  VALUES (p_offer, o.is_test, p_channel, p_recipient, p_subject, p_body, coalesce(p_with_pdf,false), 'reserved', v_attempt, now(), p_actor)
  ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.lo_events (lo_offer_id, message_id, is_test, kind, source, actor, detail)
  VALUES (p_offer, v_id, o.is_test, 'send_reserved', 'admin', p_actor, jsonb_build_object('channel', p_channel, 'recipient', p_recipient, 'attempt', v_attempt, 'with_pdf', coalesce(p_with_pdf,false)));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.lo_after_accept(p_offer uuid, p_at timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers; v_due timestamptz;
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF o.first_accepted_at IS NULL THEN
    -- exakt 5 Kalendertage ab erstem erfolgreichen Versand (Ortszeit Berlin)
    v_due := ((p_at AT TIME ZONE 'Europe/Berlin') + interval '5 days') AT TIME ZONE 'Europe/Berlin';
    UPDATE public.lo_offers SET first_accepted_at = p_at,
      followup_due_at = v_due,
      followup_state = CASE WHEN replied_at IS NULL AND closed_at IS NULL THEN 'scheduled' ELSE followup_state END
    WHERE id = p_offer;
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail)
    VALUES (p_offer, o.is_test, 'followup_scheduled', 'system', jsonb_build_object('due_at', v_due, 'first_accepted_at', p_at));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lo_message_result(
  p_message uuid, p_result text, p_provider text, p_provider_id text, p_error text
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE m public.lo_messages; v_now timestamptz := now();
BEGIN
  IF p_result NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'LO_BAD_RESULT'; END IF;
  SELECT * INTO m FROM public.lo_messages WHERE id = p_message FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_MESSAGE_NOT_FOUND'; END IF;
  IF m.status <> 'reserved' THEN RETURN m.status; END IF;
  UPDATE public.lo_messages SET status = p_result, provider = p_provider, provider_message_id = p_provider_id,
    accepted_at = CASE WHEN p_result = 'accepted' THEN v_now END,
    failed_at = CASE WHEN p_result = 'failed' THEN v_now END,
    error = left(p_error, 500), updated_at = v_now
  WHERE id = p_message;
  INSERT INTO public.lo_events (lo_offer_id, message_id, is_test, kind, source, detail)
  VALUES (m.lo_offer_id, m.id, m.is_test, 'send_' || p_result, 'provider',
    jsonb_build_object('channel', m.channel, 'provider', p_provider, 'provider_message_id', p_provider_id, 'error', left(p_error,500)));
  IF p_result = 'accepted' THEN PERFORM public.lo_after_accept(m.lo_offer_id, v_now); END IF;
  PERFORM public.lo_refresh_status(m.lo_offer_id);
  RETURN p_result;
END $$;

CREATE OR REPLACE FUNCTION public.lo_provider_event(
  p_provider text, p_provider_id text, p_kind text, p_event_key text, p_at timestamptz, p_detail jsonb
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE m public.lo_messages; v_at timestamptz := coalesce(p_at, now()); v_rank int; v_new int; v_ins bigint;
BEGIN
  IF p_kind NOT IN ('accepted','delivered','opened','read','clicked','failed','delayed') THEN RETURN 'ignored'; END IF;
  IF coalesce(p_provider_id,'') = '' OR coalesce(p_event_key,'') = '' THEN RETURN 'ignored'; END IF;
  SELECT * INTO m FROM public.lo_messages WHERE provider = p_provider AND provider_message_id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unmatched'; END IF;
  INSERT INTO public.lo_events (lo_offer_id, message_id, is_test, kind, source, dedupe_key, detail, occurred_at)
  VALUES (m.lo_offer_id, m.id, m.is_test, 'provider_' || p_kind, 'provider',
    p_provider || ':' || p_provider_id || ':' || p_kind || ':' || p_event_key,
    jsonb_build_object('channel', m.channel, 'provider', p_provider) || coalesce(p_detail,'{}'::jsonb), v_at)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_ins;
  IF v_ins IS NULL THEN RETURN 'duplicate'; END IF;
  v_rank := CASE m.status WHEN 'reserved' THEN 0 WHEN 'unknown' THEN 0 WHEN 'accepted' THEN 1 WHEN 'delivered' THEN 2 WHEN 'opened' THEN 3 WHEN 'read' THEN 4 WHEN 'failed' THEN 9 ELSE 9 END;
  v_new := CASE p_kind WHEN 'accepted' THEN 1 WHEN 'delivered' THEN 2 WHEN 'opened' THEN 3 WHEN 'clicked' THEN 3 WHEN 'read' THEN 4 ELSE NULL END;
  IF p_kind = 'failed' THEN
    -- Fehler nach Annahme (z. B. Unzustellbarkeit) nur, solange nichts zugestellt/geöffnet wurde.
    IF v_rank <= 1 THEN
      UPDATE public.lo_messages SET status = 'failed', failed_at = v_at, error = left(coalesce(p_detail->>'error','Vom Anbieter als fehlgeschlagen gemeldet'),500), updated_at = now() WHERE id = m.id;
    END IF;
  ELSIF v_new IS NOT NULL AND m.status <> 'failed' AND m.status <> 'blocked' THEN
    UPDATE public.lo_messages SET
      status = CASE WHEN v_new > v_rank THEN (ARRAY['accepted','delivered','opened','read'])[v_new] ELSE status END,
      accepted_at = coalesce(accepted_at, CASE WHEN v_new >= 1 THEN v_at END),
      delivered_at = coalesce(delivered_at, CASE WHEN v_new = 2 THEN v_at END),
      opened_at = coalesce(opened_at, CASE WHEN v_new = 3 THEN v_at END),
      read_at = coalesce(read_at, CASE WHEN v_new = 4 THEN v_at END),
      updated_at = now()
    WHERE id = m.id;
    IF v_rank = 0 THEN PERFORM public.lo_after_accept(m.lo_offer_id, v_at); END IF;
    IF v_new >= 3 THEN UPDATE public.lo_offers SET opened_at = coalesce(opened_at, v_at) WHERE id = m.lo_offer_id; END IF;
  END IF;
  PERFORM public.lo_refresh_status(m.lo_offer_id);
  RETURN 'applied';
END $$;

CREATE OR REPLACE FUNCTION public.lo_reply(
  p_offer uuid, p_channel text, p_at timestamptz, p_source text, p_actor uuid, p_detail jsonb, p_dedupe text
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers; v_ins bigint; v_at timestamptz := coalesce(p_at, now());
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_NOT_FOUND'; END IF;
  INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, dedupe_key, actor, detail, occurred_at)
  VALUES (p_offer, o.is_test, 'reply', p_source, p_dedupe, p_actor, jsonb_build_object('channel', p_channel) || coalesce(p_detail,'{}'::jsonb), v_at)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_ins;
  IF v_ins IS NULL THEN RETURN 'duplicate'; END IF;
  UPDATE public.lo_offers SET replied_at = coalesce(replied_at, v_at), reply_channel = coalesce(reply_channel, p_channel),
    followup_state = CASE WHEN followup_state IN ('scheduled','due') THEN 'cancelled' ELSE followup_state END,
    followup_closed_at = CASE WHEN followup_state IN ('scheduled','due') THEN now() ELSE followup_closed_at END
  WHERE id = p_offer;
  UPDATE public.lo_messages SET replied_at = coalesce(replied_at, v_at), updated_at = now()
  WHERE lo_offer_id = p_offer AND channel = p_channel AND status IN ('accepted','delivered','opened','read');
  IF o.followup_state IN ('scheduled','due') THEN
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail) VALUES (p_offer, o.is_test, 'followup_cancelled', 'system', jsonb_build_object('because','reply'));
  END IF;
  PERFORM public.lo_refresh_status(p_offer);
  RETURN 'applied';
END $$;

CREATE OR REPLACE FUNCTION public.lo_close(
  p_offer uuid, p_outcome text, p_reason text, p_actor uuid, p_source text, p_revenue numeric
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers;
BEGIN
  IF p_outcome NOT IN ('accepted','order','declined','withdrawn') THEN RAISE EXCEPTION 'LO_BAD_OUTCOME'; END IF;
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_NOT_FOUND'; END IF;
  IF o.closed_at IS NOT NULL THEN RETURN 'already_closed'; END IF;
  UPDATE public.lo_offers SET closed_at = now(), outcome = p_outcome, close_reason = left(p_reason,500),
    revenue_gross = CASE WHEN p_outcome IN ('accepted','order') THEN coalesce(p_revenue, new_gross) END,
    followup_state = CASE WHEN followup_state IN ('scheduled','due') THEN 'cancelled' ELSE followup_state END,
    followup_closed_at = CASE WHEN followup_state IN ('scheduled','due') THEN now() ELSE followup_closed_at END
  WHERE id = p_offer;
  INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, actor, detail)
  VALUES (p_offer, o.is_test, 'closed_' || p_outcome, coalesce(p_source,'admin'), p_actor, jsonb_build_object('reason', left(p_reason,500), 'revenue_gross', p_revenue));
  IF o.followup_state IN ('scheduled','due') THEN
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail) VALUES (p_offer, o.is_test, 'followup_cancelled', 'system', jsonb_build_object('because', p_outcome));
  END IF;
  PERFORM public.lo_refresh_status(p_offer);
  RETURN 'closed';
END $$;

CREATE OR REPLACE FUNCTION public.lo_followup_done(p_offer uuid, p_note text, p_actor uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers;
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_NOT_FOUND'; END IF;
  IF o.followup_state NOT IN ('scheduled','due') THEN RETURN 'not_open'; END IF;
  UPDATE public.lo_offers SET followup_state = 'done', followup_closed_at = now(), followup_note = left(p_note,1000),
    closed_at = CASE WHEN expired_at IS NOT NULL AND closed_at IS NULL THEN now() ELSE closed_at END
  WHERE id = p_offer;
  INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, actor, detail)
  VALUES (p_offer, o.is_test, 'followup_done', 'admin', p_actor, jsonb_build_object('note', left(p_note,1000)));
  PERFORM public.lo_refresh_status(p_offer);
  RETURN 'done';
END $$;

CREATE OR REPLACE FUNCTION public.lo_link_opened(p_offer uuid, p_bucket text) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.lo_offers; v_ins bigint;
BEGIN
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, dedupe_key, detail)
  VALUES (p_offer, o.is_test, 'link_opened', 'customer', 'link:' || p_offer::text || ':' || p_bucket, '{}'::jsonb)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_ins;
  IF v_ins IS NOT NULL THEN
    UPDATE public.lo_offers SET opened_at = coalesce(opened_at, now()) WHERE id = p_offer;
    PERFORM public.lo_refresh_status(p_offer);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lo_tick() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; n_due int := 0; n_exp int := 0; n_closed int := 0; n_reply int := 0; n_cand int := 0; v_ins bigint; v_today date := (now() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  -- 1) Abschluss über das bestehende Angebot (Unterschrift, Auftrag, Ablehnung)
  FOR r IN SELECT l.id, o.status, o.accepted_at, o.declined_at, o.signed_at, o.total_gross
           FROM public.lo_offers l JOIN public.offers o ON o.id = l.original_offer_id
           WHERE NOT l.is_test AND l.closed_at IS NULL
             AND (o.status IN ('signed','order') OR o.accepted_at IS NOT NULL OR o.signed_at IS NOT NULL OR o.declined_at IS NOT NULL) LOOP
    IF r.declined_at IS NOT NULL AND r.status = 'draft' AND r.accepted_at IS NULL AND r.signed_at IS NULL THEN
      PERFORM public.lo_close(r.id, 'declined', 'Originalangebot wurde abgelehnt', NULL, 'system', NULL);
    ELSE
      PERFORM public.lo_close(r.id, CASE WHEN r.status = 'order' THEN 'order' ELSE 'accepted' END, 'Originalangebot wurde angenommen', NULL, 'system', r.total_gross);
    END IF;
    n_closed := n_closed + 1;
  END LOOP;

  -- 2) Antworten per E-Mail: eindeutig nur mit Sonderangebotsnummer, sonst als Hinweis zur manuellen Zuordnung
  FOR r IN SELECT l.id, l.is_test, l.lo_number, mm.id AS mail_id, mm.created_at AS at, mm.subject,
                  (coalesce(mm.subject,'') || ' ' || coalesce(mm.body_text,'')) ILIKE '%' || l.lo_number || '%' AS exact
           FROM public.lo_offers l
           JOIN public.mail_messages mm ON mm.direction = 'inbound' AND lower(mm.from_email) = lower(l.customer_email) AND mm.created_at > l.first_accepted_at
           WHERE NOT l.is_test AND l.closed_at IS NULL AND l.replied_at IS NULL AND l.first_accepted_at IS NOT NULL AND l.customer_email IS NOT NULL LOOP
    IF r.exact THEN
      IF public.lo_reply(r.id, 'email', r.at, 'system', NULL, jsonb_build_object('mail_message_id', r.mail_id, 'subject', left(r.subject,200)), 'reply:mail:' || r.mail_id::text) = 'applied' THEN n_reply := n_reply + 1; END IF;
    ELSE
      INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, dedupe_key, detail, occurred_at)
      VALUES (r.id, r.is_test, 'reply_candidate', 'system', 'cand:mail:' || r.mail_id::text || ':' || r.id::text,
        jsonb_build_object('channel','email','mail_message_id', r.mail_id, 'subject', left(r.subject,200)), r.at)
      ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_ins;
      IF v_ins IS NOT NULL THEN n_cand := n_cand + 1; END IF;
    END IF;
  END LOOP;

  -- 3) Eingehende WhatsApp-Nachrichten derselben Nummer: immer nur Hinweis zur manuellen Zuordnung
  FOR r IN SELECT l.id, l.is_test, wm.id AS wa_id, coalesce(wm.received_at, wm.created_at) AS at
           FROM public.lo_offers l
           JOIN public.whatsapp_messages wm ON wm.direction IN ('inbound','in') AND coalesce(wm.received_at, wm.created_at) > l.first_accepted_at
             AND regexp_replace(coalesce(wm.phone_number,''),'\D','','g') = regexp_replace(coalesce(l.customer_phone,''),'\D','','g')
           WHERE NOT l.is_test AND l.closed_at IS NULL AND l.replied_at IS NULL AND l.first_accepted_at IS NOT NULL AND coalesce(l.customer_phone,'') <> '' LOOP
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, dedupe_key, detail, occurred_at)
    VALUES (r.id, r.is_test, 'reply_candidate', 'system', 'cand:wa:' || r.wa_id::text || ':' || r.id::text, jsonb_build_object('channel','whatsapp','whatsapp_message_id', r.wa_id), r.at)
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_ins;
    IF v_ins IS NOT NULL THEN n_cand := n_cand + 1; END IF;
  END LOOP;

  -- 4) Ablauf der Gültigkeit (beendet die Wiedervorlage nicht)
  FOR r IN SELECT id, is_test FROM public.lo_offers WHERE closed_at IS NULL AND expired_at IS NULL AND valid_until < v_today FOR UPDATE LOOP
    UPDATE public.lo_offers SET expired_at = now(),
      closed_at = CASE WHEN followup_state IN ('none','done','cancelled') THEN now() ELSE closed_at END WHERE id = r.id;
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail) VALUES (r.id, r.is_test, 'expired', 'system', '{}'::jsonb);
    PERFORM public.lo_refresh_status(r.id);
    n_exp := n_exp + 1;
  END LOOP;

  -- 5) Fällige Wiedervorlagen: nur ohne Antwort und ohne Abschluss; keine Kundennachricht
  FOR r IN SELECT id, is_test, lo_number, customer_name, responsible_user_id, followup_due_at FROM public.lo_offers
           WHERE followup_state = 'scheduled' AND followup_due_at <= now() AND replied_at IS NULL AND outcome IS NULL FOR UPDATE LOOP
    UPDATE public.lo_offers SET followup_state = 'due', followup_notified_at = now() WHERE id = r.id;
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail) VALUES (r.id, r.is_test, 'followup_due', 'system', jsonb_build_object('due_at', r.followup_due_at));
    IF NOT r.is_test THEN
      INSERT INTO public.app_notifications (user_id, category, title, message, priority, action_url, metadata)
      VALUES (r.responsible_user_id, 'last_offer', 'Wiedervorlage Sonderangebot ' || r.lo_number,
        'Keine Antwort von ' || coalesce(r.customer_name,'Kunde') || ' seit 5 Tagen. Bitte persönlich nachfassen.', 'high',
        '/verkauf/letztes-angebot?tab=wiedervorlagen', jsonb_build_object('lo_offer_id', r.id));
    END IF;
    PERFORM public.lo_refresh_status(r.id);
    n_due := n_due + 1;
  END LOOP;
  RETURN jsonb_build_object('followups_due', n_due, 'expired', n_exp, 'closed', n_closed, 'replies', n_reply, 'reply_candidates', n_cand);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.lo_next_number()', 'public.lo_refresh_status(uuid)',
    'public.lo_reserve_message(uuid,text,text,text,text,boolean,uuid)', 'public.lo_after_accept(uuid,timestamptz)',
    'public.lo_message_result(uuid,text,text,text,text)', 'public.lo_provider_event(text,text,text,text,timestamptz,jsonb)',
    'public.lo_reply(uuid,text,timestamptz,text,uuid,jsonb,text)', 'public.lo_close(uuid,text,text,uuid,text,numeric)',
    'public.lo_followup_done(uuid,text,uuid)', 'public.lo_link_opened(uuid,text)', 'public.lo_tick()', 'public.lo_events_immutable()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.lo_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.lo_number_seq TO service_role;
