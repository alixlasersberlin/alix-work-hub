DO $$
DECLARE c public.ph_product_channels%ROWTYPE; pid uuid := '0ac184fb-54eb-497f-8d9d-8fe26bc5c770';
BEGIN
  SELECT * INTO c FROM public.ph_product_channels WHERE product_id = pid AND channel_code = 'com' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'COM-Kanal für Alix Alexion AI fehlt'; END IF;
  IF c.remote_snapshot ? 'global_pending' THEN
    IF c.remote_snapshot->'global_failure'->>'publish_id' IS DISTINCT FROM c.remote_snapshot->'global_pending'->>'publish_id'
       OR c.remote_snapshot->'global_failure'->>'status' IS DISTINCT FROM 'reverted'
       OR c.remote_snapshot->'global_failure'->>'online' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'COM-Reservierung ohne eindeutigen Rücknahmenachweis; nicht freigeben';
    END IF;
  END IF;
  IF c.remote_snapshot ? 'global_offline' OR c.remote_snapshot ? 'global_offline_pending' THEN
    RAISE EXCEPTION 'COM-Abschaltung offen; nicht freigeben';
  END IF;
  UPDATE public.ph_product_channels
     SET remote_snapshot = (remote_snapshot - 'global_pending')
           || jsonb_build_object('global_pending_released', jsonb_build_object(
                'publish_id', c.remote_snapshot->'global_pending'->>'publish_id',
                'reason', 'receiver_confirmed_reverted', 'released_at', now())),
         hold = false
   WHERE id = c.id;
  UPDATE public.ph_products SET active_com = true WHERE id = pid;
  INSERT INTO public.ph_sync_log(channel_code, direction, operation, product_id, status, message, payload)
  VALUES ('com', 'local', 'global_pending_release', pid, 'ok',
          'Alte COM-Reservierung nach bestätigter Rücknahme gelöst; COM lokal aktiviert (keine Übertragung)',
          jsonb_build_object('publish_id', c.remote_snapshot->'global_pending'->>'publish_id', 'requested_by', 'user_chat_2026-11-29'));
END $$;