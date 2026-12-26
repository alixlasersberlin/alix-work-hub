CREATE OR REPLACE FUNCTION public.a6_channel_creator() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF coalesce(auth.role(),'')='authenticated' THEN
    IF TG_OP='INSERT' THEN NEW.created_by:=auth.uid();
    ELSIF NEW.created_by IS DISTINCT FROM OLD.created_by THEN RAISE EXCEPTION 'Kanalersteller kann nicht umgeschrieben werden.' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a6_channel_creator BEFORE INSERT OR UPDATE ON public.ac_channels FOR EACH ROW EXECUTE FUNCTION public.a6_channel_creator();
CREATE OR REPLACE FUNCTION alix_security.a6_channel_join() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.ac_channels%ROWTYPE;
BEGIN
  IF coalesce(auth.role(),'')<>'authenticated' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.ac_channels WHERE id=NEW.channel_id;
  IF c.id IS NULL OR c.is_archived OR NOT alix_security.a4_active_account() OR NOT public.tenant_scope_id_ok(c.tenant_id) THEN
    RAISE EXCEPTION 'Kanal nicht zugänglich.' USING ERRCODE='42501';
  END IF;
  IF c.is_private AND NOT public.is_admin() AND c.created_by IS DISTINCT FROM auth.uid() AND NOT public.ac_is_channel_member(c.id,auth.uid()) THEN
    RAISE EXCEPTION 'Private Kanalmitgliedschaft ist nicht zugänglich.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alix_security.a6_channel_join() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER a6_channel_join BEFORE INSERT ON public.ac_channel_members FOR EACH ROW EXECUTE FUNCTION alix_security.a6_channel_join();