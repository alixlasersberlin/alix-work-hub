DO $$
DECLARE v jsonb;
BEGIN
  IF to_regprocedure('public.ea_ss_settings()') IS NULL THEN
    RAISE NOTICE 'Selfservice-Kanal ist in dieser Datenbank nicht eingerichtet – nichts zu tun'; RETURN; END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.ea_ss_issuer(text, boolean) FROM PUBLIC, anon, authenticated';
  EXECUTE 'REVOKE ALL ON FUNCTION public.ea_ss_accept(text, text, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated';
  SELECT value::jsonb INTO v FROM public.app_settings WHERE key = 'eanamnese_selfservice' FOR UPDATE;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RAISE NOTICE 'Einstellung eanamnese_selfservice fehlt – nichts zu tun'; RETURN; END IF;
  IF v->'enabled' IS DISTINCT FROM 'false'::jsonb OR v->'collection_enabled' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Kanal- oder Einzugsschalter ist nicht AUS – Abbruch ohne Änderung'; END IF;
  UPDATE public.app_settings SET value = (v - 'mail')::text WHERE key = 'eanamnese_selfservice';
END $$;