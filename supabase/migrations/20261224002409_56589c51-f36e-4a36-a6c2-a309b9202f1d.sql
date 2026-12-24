CREATE SCHEMA IF NOT EXISTS alix_security;
REVOKE ALL ON SCHEMA alix_security FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA alix_security TO authenticated,service_role;
ALTER FUNCTION public.a1_document_super_admin() SET SCHEMA alix_security;
ALTER FUNCTION public.a1_document_tenants() SET SCHEMA alix_security;
DROP INDEX IF EXISTS public.a1_documents2_tenant_idx;