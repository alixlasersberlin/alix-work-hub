CREATE OR REPLACE FUNCTION public.lo_mail_reply_status()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_mail text; v_run timestamptz; v_found boolean := false;
BEGIN
  v_mail := lower(btrim(coalesce((SELECT s.reply_mailbox FROM public.lo_settings s WHERE s.id), '')));
  IF v_mail = '' THEN RETURN jsonb_build_object('mailbox', NULL, 'connected', false, 'last_run', NULL); END IF;
  SELECT true, b.last_run INTO v_found, v_run FROM alix_zmail.box b WHERE lower(b.email) = v_mail AND b.credential IS NOT NULL;
  RETURN jsonb_build_object('mailbox', v_mail, 'connected', coalesce(v_found, false), 'last_run', v_run);
END $$;
REVOKE ALL ON FUNCTION public.lo_mail_reply_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lo_mail_reply_status() TO service_role;