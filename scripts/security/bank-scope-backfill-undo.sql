-- Fallback only (NOT executed): removes exactly the assignment recorded by bank-scope-backfill.sql, without deleting
-- anything, and records the withdrawal. Removing a tenant re-evaluates linked invoices through the existing trigger.
WITH cfg AS (SELECT '__ACCOUNT__'::uuid AS account_id, '__TENANT__'::uuid AS tenant_id, '__TENANT__'::text AS company_id, '__ACTOR__'::text AS actor),
logged AS (SELECT (l.new_value->>'record') AS record, (l.new_value->>'record_id')::uuid AS record_id FROM public.bank_audit_log l, cfg
           WHERE l.action='gesellschaft_zugeordnet' AND l.new_value->>'bank_account_id'=cfg.account_id::text),
upd_tx AS (UPDATE public.bank_transactions x SET tenant_id=NULL, company_id=NULL FROM cfg WHERE x.tenant_id=cfg.tenant_id AND x.company_id=cfg.company_id
           AND x.id IN (SELECT record_id FROM logged WHERE record='bank_transactions') RETURNING x.id, x.bank_import_id),
upd_imp AS (UPDATE public.bank_imports i SET tenant_id=NULL, company_id=NULL FROM cfg WHERE i.tenant_id=cfg.tenant_id AND i.company_id=cfg.company_id
           AND i.id IN (SELECT record_id FROM logged WHERE record='bank_imports') RETURNING i.id),
upd_acc AS (UPDATE public.bank_accounts a SET tenant_id=NULL, company_id=NULL FROM cfg WHERE a.id=cfg.account_id AND a.tenant_id=cfg.tenant_id
           AND a.id IN (SELECT record_id FROM logged WHERE record='bank_accounts') RETURNING a.id)
INSERT INTO public.bank_audit_log(bank_transaction_id, bank_import_id, action, old_value, new_value, user_email)
SELECT r.tx_id, r.imp_id, 'gesellschaft_zuordnung_zurueckgenommen',
       jsonb_build_object('record',r.record,'record_id',r.record_id,'tenant_id',cfg.tenant_id,'company_id',cfg.company_id),
       jsonb_build_object('record',r.record,'record_id',r.record_id,'tenant_id',NULL,'company_id',NULL), cfg.actor
FROM cfg CROSS JOIN LATERAL (
 SELECT 'bank_transactions'::text AS record, u.id AS record_id, u.id AS tx_id, u.bank_import_id AS imp_id FROM upd_tx u
 UNION ALL SELECT 'bank_imports', u.id, NULL::uuid, u.id FROM upd_imp u
 UNION ALL SELECT 'bank_accounts', u.id, NULL::uuid, NULL::uuid FROM upd_acc u) r;
