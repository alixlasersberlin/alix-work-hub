CREATE OR REPLACE FUNCTION public.bank_import_status_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF OLD.status IN ('pruefung_erforderlich', 'freigegeben_manuell') AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status = 'pruefung_erforderlich' AND NEW.status = 'freigegeben_manuell'
        AND coalesce(current_setting('alix.bank_release', true), '') = OLD.id::text) IS NOT TRUE THEN
      RAISE EXCEPTION 'Der Status dieses Kontoauszugs kann nur über die ausdrückliche Freigabe geändert werden.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'freigegeben_manuell' AND OLD.status IS DISTINCT FROM 'freigegeben_manuell' THEN
    RAISE EXCEPTION 'Hand-Freigabe ist nur für Kontoauszüge in Prüfung möglich.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.bank_import_status_guard() FROM PUBLIC, anon, authenticated;