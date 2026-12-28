-- bank-scope-first-assignment: additive refinement, tested by bank-scope-backfill-regression.py before use.
-- 1) A first tenant assignment (NULL -> tenant) on a bank transaction changes the booked-payment evidence only
--    for invoices of a DIFFERENT tenant (evidence filter: bank tenant NULL, invoice tenant NULL or equal tenants
--    all count). Master-data completion therefore no longer re-evaluates invoices of the same tenant.
--    Every other change (status, return-debit flag, currency, tenant change/removal) refreshes exactly as before.
CREATE OR REPLACE FUNCTION public.bank_invoice_refresh_allocated_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ids text[]; v_id text;
BEGIN
 IF TG_TABLE_NAME='bank_transactions' THEN
   IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_return_debit IS NOT DISTINCT FROM OLD.is_return_debit AND NEW.currency IS NOT DISTINCT FROM OLD.currency AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN RETURN NULL; END IF;
   SELECT array_agg(DISTINCT invoice_id) INTO v_ids FROM public.bank_transaction_allocations WHERE bank_transaction_id=NEW.id AND invoice_id IS NOT NULL;
   IF TG_OP='UPDATE' AND OLD.tenant_id IS NULL AND NEW.tenant_id IS NOT NULL AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_return_debit IS NOT DISTINCT FROM OLD.is_return_debit AND NEW.currency IS NOT DISTINCT FROM OLD.currency THEN
     SELECT array_agg(x) INTO v_ids FROM unnest(coalesce(v_ids,ARRAY[]::text[])) x
     WHERE EXISTS(SELECT 1 FROM public.zoho_invoices i WHERE i.id::text=x AND i.tenant_id IS NOT NULL AND i.tenant_id<>NEW.tenant_id)
        OR EXISTS(SELECT 1 FROM public.zoho_recurring_invoices i WHERE i.id::text=x AND i.tenant_id IS NOT NULL AND i.tenant_id<>NEW.tenant_id);
   END IF;
 ELSE
   IF TG_OP='INSERT' THEN v_ids:=ARRAY[NEW.invoice_id];
   ELSIF TG_OP='DELETE' THEN v_ids:=ARRAY[OLD.invoice_id];
   ELSE v_ids:=ARRAY[OLD.invoice_id,NEW.invoice_id]; END IF;
 END IF;
 FOR v_id IN SELECT DISTINCT unnest(v_ids) LOOP
   UPDATE public.zoho_invoices i SET balance=i.balance WHERE i.id::text=v_id;
   UPDATE public.zoho_recurring_invoices i SET balance=i.balance WHERE i.id::text=v_id;
   -- Mirror documents use the same source-scoped Zoho invoice identity, not invoice numbers.
   UPDATE public.zoho_invoices i SET balance=i.balance FROM public.zoho_recurring_invoices r WHERE r.id::text=v_id AND i.source_system=r.source_system AND i.zoho_invoice_id=r.zoho_invoice_id AND i.currency=r.currency AND i.tenant_id IS NOT DISTINCT FROM r.tenant_id;
   UPDATE public.zoho_recurring_invoices r SET balance=r.balance FROM public.zoho_invoices i WHERE i.id::text=v_id AND i.source_system=r.source_system AND i.zoho_invoice_id=r.zoho_invoice_id AND i.currency=r.currency AND i.tenant_id IS NOT DISTINCT FROM r.tenant_id;
 END LOOP;
 RETURN NULL;
END;
$function$;

-- 2) Bank-data hold: only a complete account statement proves freshness. Filtered or partial exports
--    (e.g. "..._nur_Kunden.csv"), reconciliation sheets and PDF lists never count as a current statement.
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
     -- part of the automation: it must have automatic booking off; any line on it still blocks below (no tenant).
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
