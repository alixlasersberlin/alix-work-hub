ALTER TABLE public.lo_settings
  ADD COLUMN IF NOT EXISTS live_channels jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS test_recipients jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sms_prefixes text[] NOT NULL DEFAULT ARRAY['+49'],
  ADD COLUMN IF NOT EXISTS readiness jsonb,
  ADD COLUMN IF NOT EXISTS readiness_at timestamptz,
  ADD COLUMN IF NOT EXISTS whatsapp_content_sid text;

ALTER TABLE public.lo_messages ADD COLUMN IF NOT EXISTS sender text;

ALTER TABLE public.lo_offers
  ADD COLUMN IF NOT EXISTS contract_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS contract_offer_id uuid,
  ADD COLUMN IF NOT EXISTS contract_offer_number text;
CREATE UNIQUE INDEX IF NOT EXISTS lo_offers_contract_offer ON public.lo_offers (contract_offer_id) WHERE contract_offer_id IS NOT NULL;

CREATE TABLE public.lo_optouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_test boolean NOT NULL DEFAULT false,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','sms')),
  contact text NOT NULL CHECK (length(contact) BETWEEN 3 AND 254),
  source text NOT NULL CHECK (source IN ('reply','link','admin','provider')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text
);
CREATE UNIQUE INDEX lo_optouts_active ON public.lo_optouts (is_test, channel, contact) WHERE revoked_at IS NULL;
REVOKE ALL ON public.lo_optouts FROM PUBLIC, anon;
GRANT SELECT ON public.lo_optouts TO authenticated;
GRANT ALL ON public.lo_optouts TO service_role;
ALTER TABLE public.lo_optouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_optouts_super_admin_read ON public.lo_optouts FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE TABLE public.lo_inbound (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_test boolean NOT NULL DEFAULT false,
  provider text NOT NULL,
  provider_message_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','sms')),
  from_contact text NOT NULL,
  to_contact text,
  preview text,
  received_at timestamptz NOT NULL DEFAULT now(),
  lo_offer_id uuid REFERENCES public.lo_offers(id),
  match text NOT NULL CHECK (match IN ('context','reference','unique_contact','manual','none')),
  status text NOT NULL CHECK (status IN ('assigned','queue','ignored')),
  is_optout boolean NOT NULL DEFAULT false,
  candidates uuid[] NOT NULL DEFAULT '{}',
  handled_by uuid,
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_message_id)
);
CREATE INDEX lo_inbound_queue_idx ON public.lo_inbound (status, received_at);
CREATE INDEX lo_inbound_offer_idx ON public.lo_inbound (lo_offer_id);
REVOKE ALL ON public.lo_inbound FROM PUBLIC, anon;
GRANT SELECT ON public.lo_inbound TO authenticated;
GRANT ALL ON public.lo_inbound TO service_role;
ALTER TABLE public.lo_inbound ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_inbound_super_admin_read ON public.lo_inbound FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

CREATE TABLE public.lo_channel_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('email','whatsapp','sms')),
  recipient text NOT NULL,
  sender text,
  provider text,
  provider_message_id text,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','accepted','delivered','read','failed','unknown')),
  error text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz
);
CREATE UNIQUE INDEX lo_channel_tests_provider_id ON public.lo_channel_tests (provider, provider_message_id) WHERE provider_message_id IS NOT NULL;
REVOKE ALL ON public.lo_channel_tests FROM PUBLIC, anon;
GRANT SELECT ON public.lo_channel_tests TO authenticated;
GRANT ALL ON public.lo_channel_tests TO service_role;
ALTER TABLE public.lo_channel_tests ENABLE ROW LEVEL SECURITY;
CREATE POLICY lo_channel_tests_super_admin_read ON public.lo_channel_tests FOR SELECT TO authenticated USING ((SELECT public.has_role('Super Admin')));

-- Rückmeldung des Anbieters zu einer internen Testnachricht (nie rückwärts, Fehler nur vor Zustellung)
CREATE FUNCTION public.lo_channel_test_event(p_provider text, p_provider_id text, p_kind text, p_at timestamptz, p_error text)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE t public.lo_channel_tests; v_at timestamptz := coalesce(p_at, now());
BEGIN
  SELECT * INTO t FROM public.lo_channel_tests WHERE provider = p_provider AND provider_message_id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unmatched'; END IF;
  IF p_kind = 'failed' THEN
    IF t.status IN ('reserved','accepted','unknown') THEN
      UPDATE public.lo_channel_tests SET status = 'failed', failed_at = v_at, error = left(coalesce(p_error,'Vom Anbieter als fehlgeschlagen gemeldet'),300) WHERE id = t.id;
    END IF;
  ELSIF p_kind = 'delivered' AND t.status IN ('reserved','accepted','unknown') THEN
    UPDATE public.lo_channel_tests SET status = 'delivered', delivered_at = v_at, accepted_at = coalesce(accepted_at, v_at) WHERE id = t.id;
  ELSIF p_kind = 'read' AND t.status <> 'failed' THEN
    UPDATE public.lo_channel_tests SET status = 'read', delivered_at = coalesce(delivered_at, v_at), accepted_at = coalesce(accepted_at, v_at) WHERE id = t.id;
  ELSIF p_kind = 'accepted' AND t.status IN ('reserved','unknown') THEN
    UPDATE public.lo_channel_tests SET status = 'accepted', accepted_at = v_at WHERE id = t.id;
  ELSE RETURN 'ignored';
  END IF;
  RETURN 'applied';
END $$;

-- Eingegangene Antwort: einmalig verbuchen, STOP sofort sperren, nur eindeutige Treffer automatisch zuordnen.
CREATE FUNCTION public.lo_inbound_record(
  p_provider text, p_channel text, p_msg_id text, p_from text, p_to text, p_text text,
  p_reply_ids text[], p_ref text, p_at timestamptz, p_test boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_at timestamptz := coalesce(p_at, now());
  v_test boolean := coalesce(p_test, false);
  v_word text := upper(btrim(regexp_replace(coalesce(p_text,''), '[\s.!]+$', '')));
  v_stop boolean;
  v_offer uuid; v_match text := 'none'; v_cands uuid[] := '{}'; v_known boolean; v_id uuid; v_status text;
BEGIN
  IF p_channel NOT IN ('email','whatsapp','sms') OR coalesce(p_msg_id,'') = '' OR coalesce(p_from,'') = '' OR coalesce(p_provider,'') = '' THEN
    RETURN jsonb_build_object('result','ignored');
  END IF;
  v_stop := v_word IN ('STOP','STOPP','STOPALL','STOP ALL','UNSUBSCRIBE','ABMELDEN','ABBESTELLEN','CANCEL','END','QUIT','KEINE WERBUNG');

  -- 1) Bezug auf unsere Nachricht (WhatsApp context.id, E-Mail In-Reply-To/References)
  IF p_reply_ids IS NOT NULL AND array_length(p_reply_ids, 1) > 0 THEN
    SELECT array_agg(DISTINCT m.lo_offer_id) INTO v_cands FROM public.lo_messages m
    WHERE m.channel = p_channel AND m.is_test = v_test AND m.provider_message_id = ANY (p_reply_ids);
    IF coalesce(array_length(v_cands, 1), 0) = 1 THEN v_offer := v_cands[1]; v_match := 'context'; END IF;
  END IF;
  -- 2) Sonderangebotsnummer im Text – nur wenn der Absender Empfänger dieses Sonderangebots war
  IF v_offer IS NULL AND coalesce(p_ref,'') <> '' THEN
    SELECT array_agg(DISTINCT o.id) INTO v_cands FROM public.lo_offers o
    WHERE o.lo_number = upper(p_ref) AND o.is_test = v_test
      AND EXISTS (SELECT 1 FROM public.lo_messages m WHERE m.lo_offer_id = o.id AND m.channel = p_channel AND m.recipient = p_from AND m.accepted_at IS NOT NULL);
    IF coalesce(array_length(v_cands, 1), 0) = 1 THEN v_offer := v_cands[1]; v_match := 'reference'; END IF;
  END IF;
  -- 3) Genau ein laufendes Sonderangebot für diesen Kontakt auf diesem Kanal (und diese Absenderkennung)
  IF v_offer IS NULL THEN
    SELECT array_agg(DISTINCT o.id) INTO v_cands FROM public.lo_offers o JOIN public.lo_messages m ON m.lo_offer_id = o.id
    WHERE o.is_test = v_test AND o.closed_at IS NULL AND m.channel = p_channel AND m.recipient = p_from
      AND m.accepted_at IS NOT NULL AND m.accepted_at <= v_at
      AND (p_to IS NULL OR m.sender IS NULL OR m.sender = p_to);
    IF coalesce(array_length(v_cands, 1), 0) = 1 THEN v_offer := v_cands[1]; v_match := 'unique_contact'; END IF;
  END IF;
  v_cands := coalesce(v_cands, '{}');

  SELECT EXISTS (SELECT 1 FROM public.lo_messages m WHERE m.is_test = v_test AND m.channel = p_channel AND m.recipient = p_from AND m.accepted_at IS NOT NULL) INTO v_known;
  -- Nachrichten ohne jeden Bezug zu diesem Modul werden hier nicht gespeichert.
  IF v_offer IS NULL AND array_length(v_cands, 1) IS NULL AND NOT v_known THEN RETURN jsonb_build_object('result','unrelated'); END IF;

  v_status := CASE WHEN v_offer IS NOT NULL THEN 'assigned' WHEN array_length(v_cands, 1) > 1 THEN 'queue' WHEN v_stop THEN 'ignored' ELSE 'queue' END;
  INSERT INTO public.lo_inbound (is_test, provider, provider_message_id, channel, from_contact, to_contact, preview, received_at, lo_offer_id, match, status, is_optout, candidates)
  VALUES (v_test, p_provider, p_msg_id, p_channel, p_from, p_to, left(coalesce(p_text,''), 300), v_at, v_offer, v_match, v_status, v_stop,
    CASE WHEN v_offer IS NULL THEN v_cands ELSE '{}'::uuid[] END)
  ON CONFLICT (provider, provider_message_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('result','duplicate'); END IF;

  IF v_stop THEN
    INSERT INTO public.lo_optouts (is_test, channel, contact, source, detail)
    VALUES (v_test, p_channel, p_from, 'reply', jsonb_build_object('inbound_id', v_id, 'word', v_word))
    ON CONFLICT (is_test, channel, contact) WHERE revoked_at IS NULL DO NOTHING;
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, detail, occurred_at)
    SELECT c, v_test, 'optout', 'customer', jsonb_build_object('channel', p_channel, 'inbound_id', v_id), v_at
    FROM unnest(CASE WHEN v_offer IS NOT NULL THEN ARRAY[v_offer] ELSE v_cands END) c;
  END IF;
  IF v_offer IS NOT NULL THEN
    PERFORM public.lo_reply(v_offer, p_channel, v_at, 'customer', NULL,
      jsonb_build_object('inbound_id', v_id, 'match', v_match, 'optout', v_stop), 'inbound:' || p_provider || ':' || p_msg_id);
  ELSE
    INSERT INTO public.lo_events (lo_offer_id, is_test, kind, source, dedupe_key, detail, occurred_at)
    SELECT c, v_test, 'reply_candidate', 'system', 'cand:in:' || v_id::text || ':' || c::text, jsonb_build_object('channel', p_channel, 'inbound_id', v_id), v_at
    FROM unnest(v_cands) c ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('result', v_status, 'match', v_match, 'offer', v_offer, 'optout', v_stop, 'id', v_id);
END $$;

CREATE FUNCTION public.lo_inbound_handle(p_inbound uuid, p_offer uuid, p_actor uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE i public.lo_inbound; o public.lo_offers;
BEGIN
  SELECT * INTO i FROM public.lo_inbound WHERE id = p_inbound FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LO_INBOUND_NOT_FOUND'; END IF;
  IF i.status <> 'queue' THEN RETURN 'already_handled'; END IF;
  IF p_offer IS NULL THEN
    UPDATE public.lo_inbound SET status = 'ignored', handled_by = p_actor, handled_at = now() WHERE id = i.id;
    RETURN 'ignored';
  END IF;
  SELECT * INTO o FROM public.lo_offers WHERE id = p_offer;
  IF NOT FOUND OR o.is_test <> i.is_test THEN RAISE EXCEPTION 'LO_NOT_FOUND'; END IF;
  UPDATE public.lo_inbound SET status = 'assigned', match = 'manual', lo_offer_id = p_offer, handled_by = p_actor, handled_at = now() WHERE id = i.id;
  PERFORM public.lo_reply(p_offer, i.channel, i.received_at, 'admin', p_actor,
    jsonb_build_object('inbound_id', i.id, 'match', 'manual', 'optout', i.is_optout), 'inbound:' || i.provider || ':' || i.provider_message_id);
  RETURN 'assigned';
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.lo_channel_test_event(text,text,text,timestamptz,text)',
    'public.lo_inbound_record(text,text,text,text,text,text,text[],text,timestamptz,boolean)',
    'public.lo_inbound_handle(uuid,uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;