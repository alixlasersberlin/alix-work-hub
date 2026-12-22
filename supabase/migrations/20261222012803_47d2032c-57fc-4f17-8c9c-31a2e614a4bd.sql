DO $job$
DECLARE v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF coalesce(v_secret, '') = '' THEN RAISE EXCEPTION 'Existing scheduling credential missing'; END IF;
  PERFORM net.http_post(
    url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/product-cloud-shadow',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',v_secret),
    body := '{"mode":"run","limit":80}'::jsonb,
    timeout_milliseconds := 120000
  );
END $job$;