CREATE POLICY lo_audit_scope ON public.audit_logs AS RESTRICTIVE FOR SELECT TO authenticated
USING (module IS DISTINCT FROM 'last_offer' OR (SELECT public.has_role('Super Admin')));