REVOKE SELECT ON public.zoho_recurring_profiles FROM authenticated;
GRANT SELECT (id, source_system, zoho_recurring_invoice_id, recurrence_name, reference_number, status, customer_id, customer_name, company_name, email, salesperson_name, recurrence_frequency, repeat_every, start_date, end_date, next_invoice_date, last_sent_date, total, sub_total, currency, device_name, line_items, synced_at, created_at, updated_at, tenant_id, accounting_region, delivery_date, delivery_source, delivery_document_id, document_type) ON public.zoho_recurring_profiles TO authenticated;
CREATE OR REPLACE FUNCTION public.a6_recurring_raw_data(profile_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() OR NOT alix_security.a4_active_account() THEN
    RAISE EXCEPTION 'Rohdaten sind nur aktiven Admins zugänglich.' USING ERRCODE='42501';
  END IF;
  SELECT raw_data INTO result FROM public.zoho_recurring_profiles p
  WHERE p.id=profile_id AND (alix_security.a1_document_super_admin() OR (p.tenant_id = ANY(alix_security.a2_tenants()) AND p.accounting_region=ANY(public.user_accounting_regions())));
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.a6_recurring_raw_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.a6_recurring_raw_data(uuid) TO authenticated;