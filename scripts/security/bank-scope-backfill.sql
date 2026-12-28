-- One atomic, idempotent statement: assigns the evidenced account holder to one bank account, its imports and
-- its transactions, and writes one audit row per changed record. Changes nothing unless every precondition holds.
-- Placeholders are replaced by the caller (live values documented in the finance report; synthetic values in tests).
WITH cfg AS (
 SELECT '__ACCOUNT__'::uuid AS account_id, '__TENANT__'::uuid AS tenant_id, '__TENANT__'::text AS company_id,
        '__IBAN_MD5__'::text AS iban_md5, '__SHEET_IMPORT__'::uuid AS sheet_import, __TX_COUNT__::int AS tx_n,
        __IMPORT_COUNT__::int AS imp_n, '__LEGAL__'::text AS legal, '__SOURCE__'::text AS source_system,
        '__EVIDENCE__'::jsonb AS evidence, '__ACTOR__'::text AS actor
), guard AS (
 SELECT cfg.* FROM cfg
 WHERE EXISTS(SELECT 1 FROM public.bank_accounts a WHERE a.id=cfg.account_id AND a.active AND a.tenant_id IS NULL
        AND nullif(btrim(a.company_id),'') IS NULL AND upper(a.currency)='EUR'
        AND md5(regexp_replace(upper(a.iban),'\s','','g'))=cfg.iban_md5)
   AND EXISTS(SELECT 1 FROM public.tenants t WHERE t.id=cfg.tenant_id AND t.is_active AND t.zoho_source_system=cfg.source_system
        AND (nullif(btrim(t.legal_name),'') IS NULL OR t.legal_name=cfg.legal))
   AND (SELECT count(*) FROM public.bank_transactions x WHERE x.bank_account_id=cfg.account_id)=cfg.tx_n
   AND NOT EXISTS(SELECT 1 FROM public.bank_transactions x WHERE x.bank_account_id=cfg.account_id AND (
        x.tenant_id IS NOT NULL OR x.company_id IS NOT NULL OR upper(x.currency) IS DISTINCT FROM 'EUR'
        OR x.bank_import_id IS NULL
        OR NOT EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.id=x.bank_import_id AND i.bank_account_id=cfg.account_id)
        OR NOT coalesce(md5(regexp_replace(upper(x.raw_data->>'Konto'),'\s','','g'))=cfg.iban_md5,
                        x.bank_import_id=cfg.sheet_import)))
   AND (SELECT count(*) FROM public.bank_imports i WHERE i.bank_account_id=cfg.account_id)=cfg.imp_n
   AND NOT EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id=cfg.account_id AND (i.tenant_id IS NOT NULL OR i.company_id IS NOT NULL))
   AND NOT EXISTS(SELECT 1 FROM public.bank_transaction_allocations al
        JOIN public.bank_transactions x ON x.id=al.bank_transaction_id
        LEFT JOIN (SELECT id::text AS id, tenant_id, currency FROM public.zoho_invoices
                   UNION ALL SELECT id::text, tenant_id, currency FROM public.zoho_recurring_invoices) inv ON inv.id=al.invoice_id
        WHERE x.bank_account_id=cfg.account_id AND al.invoice_id IS NOT NULL
          AND (inv.id IS NULL OR inv.tenant_id IS DISTINCT FROM cfg.tenant_id OR upper(inv.currency) IS DISTINCT FROM 'EUR'))
), upd_tenant AS (
 UPDATE public.tenants t SET legal_name=g.legal FROM guard g WHERE t.id=g.tenant_id AND nullif(btrim(t.legal_name),'') IS NULL RETURNING t.id
), upd_acc AS (
 UPDATE public.bank_accounts a SET tenant_id=g.tenant_id, company_id=g.company_id FROM guard g WHERE a.id=g.account_id RETURNING a.id
), upd_imp AS (
 UPDATE public.bank_imports i SET tenant_id=g.tenant_id, company_id=g.company_id FROM guard g WHERE i.bank_account_id=g.account_id RETURNING i.id
), upd_tx AS (
 UPDATE public.bank_transactions x SET tenant_id=g.tenant_id, company_id=g.company_id FROM guard g WHERE x.bank_account_id=g.account_id RETURNING x.id, x.bank_import_id
)
INSERT INTO public.bank_audit_log(tenant_id, company_id, bank_transaction_id, bank_import_id, action, old_value, new_value, user_email)
SELECT g.tenant_id, g.company_id, r.tx_id, r.imp_id, 'gesellschaft_zugeordnet',
       CASE WHEN r.record='tenants' THEN jsonb_build_object('record',r.record,'record_id',r.record_id,'legal_name',NULL)
            ELSE jsonb_build_object('record',r.record,'record_id',r.record_id,'tenant_id',NULL,'company_id',NULL) END,
       CASE WHEN r.record='tenants' THEN jsonb_build_object('record',r.record,'record_id',r.record_id,'legal_name',g.legal,'evidence',g.evidence)
            ELSE jsonb_build_object('record',r.record,'record_id',r.record_id,'tenant_id',g.tenant_id,'company_id',g.company_id,
                                    'bank_account_id',g.account_id,'legal_name',g.legal,'evidence',g.evidence) END,
       g.actor
FROM guard g CROSS JOIN LATERAL (
 SELECT 'bank_transactions'::text AS record, u.id AS record_id, u.id AS tx_id, u.bank_import_id AS imp_id FROM upd_tx u
 UNION ALL SELECT 'bank_imports', u.id, NULL::uuid, u.id FROM upd_imp u
 UNION ALL SELECT 'bank_accounts', u.id, NULL::uuid, NULL::uuid FROM upd_acc u
 UNION ALL SELECT 'tenants', u.id, NULL::uuid, NULL::uuid FROM upd_tenant u
) r;
