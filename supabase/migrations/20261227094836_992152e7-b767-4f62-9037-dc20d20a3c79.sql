ALTER TABLE public.lo_permissions ADD COLUMN IF NOT EXISTS open_tracking boolean NOT NULL DEFAULT false;
ALTER TABLE public.lo_settings ADD COLUMN IF NOT EXISTS reply_mailbox text;
UPDATE public.lo_settings SET reply_mailbox = 'rde@alix-lasers.com' WHERE id AND reply_mailbox IS NULL;

CREATE OR REPLACE FUNCTION public.lo_mail_reply_scan(p_test boolean DEFAULT false, p_mailbox text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_mail text; v_box text; v_since timestamptz; v_rcp text[]; r record; res jsonb;
  v_text text; v_up text; v_ref text; n_seen int := 0; n_assigned int := 0; n_queue int := 0; n_optout int := 0;
  c_stop constant text := '^(STOPP?|STOP ?ALL|ABMELDEN|ABBESTELLEN|UNSUBSCRIBE|KEINE WERBUNG)[\s.!]*($|AM \d|AM (MO|DI|MI|DO|FR|SA|SO)|ON |VON:|FROM:|GESENDET|-{2,}|>|MIT FREUNDLICH|VIELE GR|BESTE GR|MFG|LG\M)';
BEGIN
  v_mail := lower(btrim(coalesce(p_mailbox, (SELECT s.reply_mailbox FROM public.lo_settings s WHERE s.id), '')));
  IF v_mail = '' THEN RETURN jsonb_build_object('result','off'); END IF;
  -- Nur Empfänger, denen ein Sonderangebot per E-Mail tatsächlich zugegangen ist (laufend oder in den letzten 30 Tagen beendet).
  SELECT array_agg(DISTINCT lower(m.recipient)), min(m.accepted_at) INTO v_rcp, v_since
  FROM public.lo_messages m JOIN public.lo_offers o ON o.id = m.lo_offer_id
  WHERE m.is_test = coalesce(p_test,false) AND m.channel = 'email' AND m.accepted_at IS NOT NULL
    AND (o.closed_at IS NULL OR o.closed_at > now() - interval '30 days');
  IF v_rcp IS NULL THEN RETURN jsonb_build_object('result','idle'); END IF;
  SELECT b.id INTO v_box FROM alix_zmail.box b WHERE lower(b.email) = v_mail;
  IF v_box IS NULL THEN RETURN jsonb_build_object('result','no_mailbox'); END IF;

  FOR r IN
    SELECT z.id, z.frm, z.meta->>'subject' AS subject, z.meta->>'summary' AS summary, to_timestamp(z.ms / 1000.0) AS at
    FROM (SELECT x.id, x.meta,
                 substring(lower(x.meta->>'fromAddress') from '[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}') AS frm,
                 CASE WHEN (x.meta->>'receivedTime') ~ '^\d{10,16}$' THEN (x.meta->>'receivedTime')::bigint END AS ms
          FROM alix_zmail.message x WHERE x.box = v_box) z
    WHERE z.frm = ANY (v_rcp) AND z.ms IS NOT NULL AND z.ms > extract(epoch FROM v_since) * 1000
      AND NOT EXISTS (SELECT 1 FROM public.lo_inbound i WHERE i.provider = 'zoho_mail' AND i.provider_message_id = z.id)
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
  RETURN jsonb_build_object('result','scanned','seen',n_seen,'assigned',n_assigned,'queue',n_queue,'optout',n_optout);
END $$;
REVOKE ALL ON FUNCTION public.lo_mail_reply_scan(boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lo_mail_reply_scan(boolean, text) TO service_role;

SELECT cron.schedule('last-offer-tick', '7 * * * *', 'SELECT public.lo_tick(); SELECT public.lo_mail_reply_scan(false);');