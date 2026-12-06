CREATE OR REPLACE FUNCTION public.calc_media_package_progress(_mp_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE score INT := 0;
BEGIN
  -- Signed-in callers need media-package read access and the package's company; jobs without a user session are unchanged.
  IF auth.uid() IS NOT NULL THEN
    IF NOT coalesce(public.can_read_media_packages(), false)
       OR NOT EXISTS (
         SELECT 1 FROM public.media_packages m
         WHERE m.id = _mp_id
           AND (NOT coalesce(public.tenant_scope_restricted(), true) OR coalesce(public.tenant_scope_id_ok(m.tenant_id), false))
       ) THEN
      RAISE EXCEPTION 'Kein Zugriff auf dieses Mediapaket' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_services WHERE media_package_id = _mp_id AND selected = true) THEN score := score + 10; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_studio_data WHERE media_package_id = _mp_id AND studio_name IS NOT NULL AND studio_name <> '') THEN score := score + 15; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_devices WHERE media_package_id = _mp_id) THEN score := score + 10; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_prices WHERE media_package_id = _mp_id)
     OR EXISTS (SELECT 1 FROM public.media_package_files WHERE media_package_id = _mp_id AND category = 'Preisliste') THEN score := score + 15; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_contact_data WHERE media_package_id = _mp_id AND email IS NOT NULL AND email <> '') THEN score := score + 10; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_opening_hours WHERE media_package_id = _mp_id) THEN score := score + 5; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_treatments WHERE media_package_id = _mp_id) THEN score := score + 5; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_branding WHERE media_package_id = _mp_id AND (about_me IS NOT NULL OR team_intro IS NOT NULL)) THEN score := score + 10; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_team_members WHERE media_package_id = _mp_id) THEN score := score + 5; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_files WHERE media_package_id = _mp_id AND category = 'Logo') THEN score := score + 5; END IF;
  IF EXISTS (SELECT 1 FROM public.media_package_consents WHERE media_package_id = _mp_id AND accepted = true) THEN score := score + 10; END IF;
  RETURN LEAST(score, 100);
END; $function$;

CREATE OR REPLACE FUNCTION public.alixdocs_soft_delete(_doc_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public.has_role('Super Admin') OR public.has_role('Admin')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  -- Administrators may only bin documents of companies they are assigned to.
  IF NOT coalesce(public.alixdocs_doc_tenant_ok(_doc_id), false) THEN
    RAISE EXCEPTION 'Dokument außerhalb der freigegebenen Firma' USING ERRCODE = '42501';
  END IF;
  UPDATE public.alixdocs_documents
     SET deleted_at = now()
   WHERE id = _doc_id;
END;
$function$;