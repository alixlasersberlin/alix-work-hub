-- bank-scope-first-assignment (hold refinement 3): a not-released account is exempt only while it has no lines at all.
CREATE OR REPLACE FUNCTION public.bank_financial_data_held()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT NOT EXISTS (SELECT 1 FROM public.bank_accounts WHERE active)
 OR EXISTS (SELECT 1 FROM public.bank_accounts a LEFT JOIN public.tenants t ON t.id=a.tenant_id
   WHERE a.active
     -- An account the owner explicitly keeps but does not release (app_settings.bank_accounts_not_released) is not
     -- part of the automation: it must have automatic booking off and no lines at all.
     AND NOT (NOT coalesce(a.automatic_booking_enabled,false)
          AND NOT EXISTS(SELECT 1 FROM public.bank_transactions x WHERE x.bank_account_id=a.id)
          AND EXISTS(SELECT 1 FROM public.app_settings s
          CROSS JOIN LATERAL jsonb_array_elements(s.value::jsonb->'accounts') e
          WHERE s.key='bank_accounts_not_released' AND e->>'id'=a.id::text))
     AND (a.tenant_id IS NULL OR nullif(btrim(a.company_id),'') IS NULL
     OR nullif(btrim(a.iban),'') IS NULL OR nullif(btrim(t.legal_name),'') IS NULL
     OR NOT coalesce(t.is_active,false)
     OR NOT EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id=a.id
       AND i.tenant_id=a.tenant_id AND i.company_id=a.company_id AND i.status='verarbeitet'
       AND lower(coalesce(i.file_format,'')) IN ('csv','mt940','camt053')
       AND coalesce(i.file_name,'') !~* '((^|[^a-z])nur([^a-z]|$)|gefiltert|filter|teil|abgleich|abstimm)'
       AND i.period_to BETWEEN current_date-2 AND current_date AND i.imported_at <= now())))
 OR EXISTS(SELECT 1 FROM public.bank_transactions x LEFT JOIN public.bank_accounts b ON b.id=x.bank_account_id WHERE b.id IS NULL OR x.tenant_id IS NULL OR x.company_id IS NULL OR x.tenant_id IS DISTINCT FROM b.tenant_id OR x.company_id IS DISTINCT FROM b.company_id OR upper(x.currency) IS DISTINCT FROM upper(b.currency));
$function$;