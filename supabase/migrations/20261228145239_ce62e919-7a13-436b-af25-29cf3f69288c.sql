DROP FUNCTION public.bank_release_statement(uuid, text);

CREATE FUNCTION public.bank_release_statement(p_import uuid, p_actor uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE v_imp public.bank_imports%rowtype; v_super boolean; v_email text; v_lines integer; v_id uuid;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'Nicht angemeldet'; END IF;
  IF length(btrim(coalesce(p_note, ''))) < 10 OR length(p_note) > 3000 THEN RAISE EXCEPTION 'Begründung der Freigabe erforderlich (mindestens 10 Zeichen)'; END IF;
  SELECT email INTO v_email FROM public.user_profiles
   WHERE id = p_actor AND is_active AND account_status = 'active' AND NOT coalesce(password_reset_required, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'Kein aktives Konto'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.user_roles u JOIN public.roles r ON r.id = u.role_id WHERE u.user_id = p_actor AND r.name = 'Super Admin') INTO v_super;
  IF NOT v_super AND NOT EXISTS (SELECT 1 FROM public.user_roles u JOIN public.roles r ON r.id = u.role_id WHERE u.user_id = p_actor AND r.name = 'Admin') THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;
  SELECT * INTO v_imp FROM public.bank_imports WHERE id = p_import FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kontoauszug nicht gefunden'; END IF;
  IF v_imp.tenant_id IS NOT NULL AND NOT v_super AND NOT EXISTS (
    SELECT 1 FROM public.user_tenant_access a JOIN public.tenants t ON t.id = a.tenant_id
     WHERE a.user_id = p_actor AND a.tenant_id = v_imp.tenant_id AND t.is_active) THEN
    RAISE EXCEPTION 'Firma nicht zugänglich';
  END IF;
  IF v_imp.status = 'freigegeben_manuell' THEN RETURN jsonb_build_object('state', 'already_released'); END IF;
  IF v_imp.status <> 'pruefung_erforderlich' THEN RAISE EXCEPTION 'Dieser Kontoauszug ist nicht in Prüfung'; END IF;
  IF coalesce(v_imp.file_path, '') = '' THEN RAISE EXCEPTION 'Originaldatei fehlt im Bankarchiv – bitte zuerst nachreichen'; END IF;
  SELECT count(*) INTO v_lines FROM public.bank_transactions WHERE bank_import_id = p_import;
  PERFORM set_config('alix.bank_release', p_import::text, true);
  UPDATE public.bank_imports SET status = 'freigegeben_manuell' WHERE id = p_import;
  PERFORM set_config('alix.bank_release', '', true);
  INSERT INTO public.bank_audit_log(action, tenant_id, company_id, user_id, user_email, new_value)
  VALUES ('auszug_freigegeben_manuell', v_imp.tenant_id, v_imp.company_id, p_actor, v_email,
          jsonb_build_object('bank_import_id', p_import, 'import_number', v_imp.import_number, 'note', btrim(p_note),
                             'lines', v_lines, 'collect_auto_booking', false, 'financial_actions', false))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('state', 'released', 'id', v_id, 'lines', v_lines);
END $$;

REVOKE ALL ON FUNCTION public.bank_release_statement(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_release_statement(uuid, uuid, text) TO service_role;