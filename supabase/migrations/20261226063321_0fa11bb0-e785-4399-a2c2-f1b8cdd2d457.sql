CREATE OR REPLACE FUNCTION public.a6_device_reauthentication() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE manage boolean:=false; fresh boolean:=false; m jsonb; ts numeric;
BEGIN
  IF coalesce(auth.role(),'')<>'authenticated' THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  IF TG_OP='DELETE' THEN manage:=OLD.user_id IS DISTINCT FROM auth.uid();
  ELSIF TG_OP='INSERT' THEN manage:=NEW.approval_status IS DISTINCT FROM 'pending' OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.blocked_at IS NOT NULL;
  ELSE manage:=NEW.approval_status IS DISTINCT FROM OLD.approval_status OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at; END IF;
  IF manage THEN
    IF (auth.jwt()->>'aal')='aal2' AND jsonb_typeof(auth.jwt()->'amr')='array' THEN
      FOR m IN SELECT value FROM jsonb_array_elements(auth.jwt()->'amr') LOOP
        IF m->>'method'='totp' AND coalesce(m->>'timestamp','') ~ '^[0-9]+(\.[0-9]+)?$' THEN
          ts:=(m->>'timestamp')::numeric;
          IF ts BETWEEN extract(epoch FROM now())-300 AND extract(epoch FROM now())+30 THEN fresh:=true; END IF;
        END IF;
      END LOOP;
    END IF;
    IF NOT fresh THEN RAISE EXCEPTION 'Gerätefreigabe erfordert eine aktuelle Authenticator-Bestätigung.' USING ERRCODE='42501'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER a6_device_reauthentication BEFORE INSERT OR UPDATE OR DELETE ON public.mobile_push_subscriptions FOR EACH ROW EXECUTE FUNCTION public.a6_device_reauthentication();