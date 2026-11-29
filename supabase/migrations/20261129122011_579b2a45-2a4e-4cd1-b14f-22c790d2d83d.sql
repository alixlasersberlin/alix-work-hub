DROP POLICY IF EXISTS sec_find_read_admin ON public.security_audit_findings;
DROP POLICY IF EXISTS sec_find_manage_super ON public.security_audit_findings;
CREATE POLICY sec_find_read_super ON public.security_audit_findings FOR SELECT TO authenticated USING ((SELECT public.ph2_release_admin()));
CREATE POLICY sec_find_insert_super ON public.security_audit_findings FOR INSERT TO authenticated WITH CHECK ((SELECT public.ph2_release_admin()));
CREATE POLICY sec_find_update_super ON public.security_audit_findings FOR UPDATE TO authenticated USING ((SELECT public.ph2_release_admin())) WITH CHECK ((SELECT public.ph2_release_admin()));
CREATE POLICY sec_find_delete_super ON public.security_audit_findings FOR DELETE TO authenticated USING ((SELECT public.ph2_release_admin()));
CREATE OR REPLACE FUNCTION public.security_guard_correction_approval() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF ((TG_OP<>'INSERT' AND (OLD.category='scc-correction-approval' OR OLD.target LIKE 'scc:%')) OR (TG_OP<>'DELETE' AND (NEW.category='scc-correction-approval' OR NEW.target LIKE 'scc:%'))) AND current_user NOT IN ('postgres','supabase_admin','service_role') THEN
  RAISE EXCEPTION 'Korrekturfreigaben nur über die geschützte Systemsicherheitsverwaltung' USING ERRCODE='42501';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END; $$;
REVOKE ALL ON FUNCTION public.security_guard_correction_approval() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_correction_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON public.security_audit_findings FOR EACH ROW EXECUTE FUNCTION public.security_guard_correction_approval();
CREATE OR REPLACE VIEW public.security_policy_details WITH (security_invoker=on) AS
SELECT n.nspname AS schema_name,c.relname AS table_name,p.polname AS policy_name,
CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' WHEN '*' THEN 'ALL' END AS cmd,
pg_get_expr(p.polqual,p.polrelid) AS using_expr,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expr,
(SELECT string_agg(pg_roles.rolname::text,','::text) FROM pg_roles WHERE pg_roles.oid=ANY(p.polroles)) AS roles
FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND (SELECT public.ph2_release_admin());
REVOKE ALL ON public.security_policy_details FROM PUBLIC,anon;
GRANT SELECT ON public.security_policy_details TO authenticated;
