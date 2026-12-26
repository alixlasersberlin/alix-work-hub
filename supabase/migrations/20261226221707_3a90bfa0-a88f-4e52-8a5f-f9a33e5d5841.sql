-- eAnamnese Selfservice: eng begrenzter Zugriff auf genau zwei Tresor-Einträge (Signaturschlüssel des Kanals), nur für service_role.
-- Keine allgemeine Tresor-Lesefunktion: die Namen sind fest eingebaut, es gibt keinen Parameter. Keine Werte in Meldungen oder Protokollen.
CREATE OR REPLACE FUNCTION public.ea_ss_channel_secrets()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_in text; v_out text;
BEGIN
  IF coalesce((SELECT auth.role()), '') <> 'service_role' THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT s.decrypted_secret INTO v_in FROM vault.decrypted_secrets s WHERE s.name = 'EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET' LIMIT 1;
  SELECT s.decrypted_secret INTO v_out FROM vault.decrypted_secrets s WHERE s.name = 'EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET' LIMIT 1;
  RETURN jsonb_build_object('inbound', v_in, 'outbound', v_out);
END $$;
REVOKE ALL ON FUNCTION public.ea_ss_channel_secrets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ea_ss_channel_secrets() TO service_role;