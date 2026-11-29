ALTER POLICY sec_find_read_super ON public.security_audit_findings USING ((SELECT public.has_role('Super Admin')));
ALTER POLICY sec_find_insert_super ON public.security_audit_findings WITH CHECK ((SELECT public.has_role('Super Admin')));
ALTER POLICY sec_find_update_super ON public.security_audit_findings USING ((SELECT public.has_role('Super Admin'))) WITH CHECK ((SELECT public.has_role('Super Admin')));
ALTER POLICY sec_find_delete_super ON public.security_audit_findings USING ((SELECT public.has_role('Super Admin')));
CREATE OR REPLACE VIEW public.security_policy_details WITH (security_invoker=on) AS
SELECT n.nspname AS schema_name,c.relname AS table_name,p.polname AS policy_name,
CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' WHEN '*' THEN 'ALL' END AS cmd,
pg_get_expr(p.polqual,p.polrelid) AS using_expr,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expr,
(SELECT string_agg(pg_roles.rolname::text,','::text) FROM pg_roles WHERE pg_roles.oid=ANY(p.polroles)) AS roles
FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND (SELECT public.has_role('Super Admin'));
