CREATE OR REPLACE FUNCTION public.user_active_tenant_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
 SELECT COALESCE(array_agg(DISTINCT a.tenant_id), ARRAY[]::uuid[])
 FROM public.user_tenant_access a
 JOIN public.tenants t ON t.id = a.tenant_id
 JOIN public.user_profiles p ON p.id = a.user_id
 WHERE a.user_id = (SELECT auth.uid())
   AND t.is_active IS TRUE AND p.is_active IS TRUE
   AND p.account_status = 'active' AND p.invitation_status = 'accepted'
   AND p.password_reset_required IS FALSE;
$function$;

REVOKE EXECUTE ON FUNCTION public.user_active_tenant_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_active_tenant_ids() TO authenticated, service_role;

ALTER POLICY "finance can read zoho invoices" ON public.zoho_invoices
USING (
  (SELECT public.can_access_finance())
  AND ((SELECT public.is_admin())
       OR tenant_id = ANY ((SELECT public.user_active_tenant_ids())::uuid[]))
);

ALTER POLICY "finance can read recurring invoices" ON public.zoho_recurring_invoices
USING (
  (SELECT public.can_access_finance())
  AND ((SELECT public.has_role('Super Admin'::text))
       OR (SELECT public.has_role('Admin'::text))
       OR tenant_id IS NULL
       OR tenant_id = ANY ((SELECT public.user_active_tenant_ids())::uuid[]))
);

ALTER POLICY "finance_deposits_select" ON public.finance_deposits
USING (
  (SELECT public.can_view_finance_module())
  AND ((SELECT public.is_admin())
       OR tenant_id = ANY ((SELECT public.user_active_tenant_ids())::uuid[]))
);