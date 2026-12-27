CREATE OR REPLACE FUNCTION public.lo_inbound_record(p_provider text, p_channel text, p_msg_id text, p_from text, p_to text, p_text text, p_reply_ids text[], p_ref text, p_at timestamp with time zone, p_test boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    -- Aus dem Postfach-Abgleich wird ohne Nummer oder Bezug nie automatisch zugeordnet: die Mail kann ein anderes Thema betreffen.
    IF coalesce(array_length(v_cands, 1), 0) = 1 AND p_provider <> 'zoho_mail' THEN v_offer := v_cands[1]; v_match := 'unique_contact'; END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.lo_mail_reply_scan(p_test boolean DEFAULT false, p_mailbox text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_mail text; v_box text; v_since timestamptz; v_rcp text[]; r record; res jsonb;
  v_text text; v_up text; v_ref text; n_seen int := 0; n_assigned int := 0; n_queue int := 0; n_optout int := 0;
  c_stop constant text := '^(STOPP?|STOP ?ALL|ABMELDEN|ABBESTELLEN|UNSUBSCRIBE|KEINE WERBUNG)[\s.!]*($|AM \d|AM (MO|DI|MI|DO|FR|SA|SO)|ON |VON:|FROM:|GESENDET|-{2,}|>|MIT FREUNDLICH|VIELE GR|BESTE GR|MFG|LG\M)';
BEGIN
  v_mail := lower(btrim(coalesce(p_mailbox, (SELECT s.reply_mailbox FROM public.lo_settings s WHERE s.id), '')));
  IF v_mail = '' THEN RETURN jsonb_build_object('result','off'); END IF;
  SELECT array_agg(DISTINCT lower(m.recipient)), min(m.accepted_at) INTO v_rcp, v_since
  FROM public.lo_messages m JOIN public.lo_offers o ON o.id = m.lo_offer_id
  WHERE m.is_test = coalesce(p_test,false) AND m.channel = 'email' AND m.accepted_at IS NOT NULL
    AND (o.closed_at IS NULL OR o.closed_at > now() - interval '30 days');
  IF v_rcp IS NULL THEN RETURN jsonb_build_object('result','idle'); END IF;
  IF to_regclass('alix_zmail.box') IS NULL OR to_regclass('alix_zmail.message') IS NULL THEN RETURN jsonb_build_object('result','no_mailbox'); END IF;
  BEGIN
    SELECT b.id INTO v_box FROM alix_zmail.box b WHERE lower(b.email) = v_mail;
    IF v_box IS NULL THEN RETURN jsonb_build_object('result','no_mailbox'); END IF;
    FOR r IN
      SELECT z.id::text AS id, z.frm, z.meta->>'subject' AS subject, z.meta->>'summary' AS summary, to_timestamp(z.ms / 1000.0) AS at
      FROM (SELECT x.id, x.meta,
                   substring(lower(x.meta->>'fromAddress') from '[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}') AS frm,
                   CASE WHEN (x.meta->>'receivedTime') ~ '^\d{10,16}$' THEN (x.meta->>'receivedTime')::bigint END AS ms
            FROM alix_zmail.message x WHERE x.box = v_box) z
      WHERE z.frm = ANY (v_rcp) AND z.ms IS NOT NULL AND z.ms > extract(epoch FROM v_since) * 1000
        AND NOT EXISTS (SELECT 1 FROM public.lo_inbound i WHERE i.provider = 'zoho_mail' AND i.provider_message_id = z.id::text)
      ORDER BY z.ms LIMIT 500
    LOOP
      n_seen := n_seen + 1;
      v_up := upper(btrim(coalesce(r.summary,'')));
      v_ref := substring(upper(coalesce(r.subject,'') || ' ' || coalesce(r.summary,'')) from 'LSO-\d{4}-\d{5}');
      IF v_up ~ c_stop THEN v_text := substring(v_up from '^(STOPP?|STOP ?ALL|ABMELDEN|ABBESTELLEN|UNSUBSCRIBE|KEINE WERBUNG)');
      ELSE v_text := left(coalesce(r.subject,''), 150) || E'\n' || coalesce(r.summary,''); END IF;
      res := public.lo_inbound_record('zoho_mail', 'email', r.id, r.frm, NULL, v_text, '{}'::text[], v_ref, r.at, coalesce(p_test,false));
      IF res->>'result' = 'assigned' THEN n_assigned := n_assigned + 1; ELSIF res->>'result' = 'queue' THEN n_queue := n_queue + 1; END IF;
      IF coalesce((res->>'optout')::boolean, false) THEN n_optout := n_optout + 1; END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('result','error','seen',n_seen);
  END;
  RETURN jsonb_build_object('result','scanned','seen',n_seen,'assigned',n_assigned,'queue',n_queue,'optout',n_optout);
END $$;

CREATE OR REPLACE FUNCTION public.lo_mail_reply_status()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_mail text; v_run timestamptz; v_found boolean := false;
BEGIN
  v_mail := lower(btrim(coalesce((SELECT s.reply_mailbox FROM public.lo_settings s WHERE s.id), '')));
  IF v_mail = '' THEN RETURN jsonb_build_object('mailbox', NULL, 'connected', false, 'last_run', NULL); END IF;
  IF to_regclass('alix_zmail.box') IS NULL THEN RETURN jsonb_build_object('mailbox', v_mail, 'connected', false, 'last_run', NULL); END IF;
  BEGIN
    SELECT true, b.last_run INTO v_found, v_run FROM alix_zmail.box b WHERE lower(b.email) = v_mail AND b.credential IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('mailbox', v_mail, 'connected', false, 'last_run', NULL);
  END;
  RETURN jsonb_build_object('mailbox', v_mail, 'connected', coalesce(v_found, false), 'last_run', v_run);
END $$;

SELECT cron.schedule('last-offer-tick', '7 * * * *', 'SELECT public.lo_tick();');
SELECT cron.schedule('last-offer-reply-scan', '12 * * * *', 'SELECT public.lo_mail_reply_scan(false);');