CREATE OR REPLACE FUNCTION public.bank_financial_data_held()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT NOT EXISTS (SELECT 1 FROM public.bank_accounts WHERE active)
 OR EXISTS (SELECT 1 FROM public.bank_accounts a LEFT JOIN public.tenants t ON t.id=a.tenant_id
   WHERE a.active AND (a.tenant_id IS NULL OR nullif(btrim(a.company_id),'') IS NULL
     OR nullif(btrim(a.iban),'') IS NULL OR nullif(btrim(t.legal_name),'') IS NULL
     OR NOT coalesce(t.is_active,false)
     OR NOT EXISTS(SELECT 1 FROM public.bank_imports i WHERE i.bank_account_id=a.id
       AND i.tenant_id=a.tenant_id AND i.company_id=a.company_id AND i.status='verarbeitet'
       AND i.period_to BETWEEN current_date-2 AND current_date AND i.imported_at <= now())))
 OR EXISTS(SELECT 1 FROM public.bank_transactions x LEFT JOIN public.bank_accounts b ON b.id=x.bank_account_id WHERE b.id IS NULL OR x.tenant_id IS NULL OR x.company_id IS NULL OR x.tenant_id IS DISTINCT FROM b.tenant_id OR x.company_id IS DISTINCT FROM b.company_id OR upper(x.currency) IS DISTINCT FROM upper(b.currency));
$$;
REVOKE ALL ON FUNCTION public.bank_financial_data_held() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bank_financial_data_held() TO service_role;
CREATE OR REPLACE FUNCTION public.bank_payment_scope_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t public.bank_transactions%ROWTYPE; a public.bank_accounts%ROWTYPE; i record; n integer;
BEGIN
 IF TG_OP='UPDATE' AND NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id
 AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount
 AND NEW.currency IS NOT DISTINCT FROM OLD.currency AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN RETURN NEW; END IF;
 IF NEW.allocated_amount<=0 OR NEW.allocation_type NOT IN ('invoice','rechnung') THEN RETURN NEW; END IF;
 SELECT * INTO t FROM public.bank_transactions WHERE id=NEW.bank_transaction_id FOR UPDATE;
 SELECT * INTO a FROM public.bank_accounts WHERE id=t.bank_account_id;
 IF t.id IS NULL OR a.id IS NULL OR NOT a.active OR t.tenant_id IS NULL OR a.tenant_id IS DISTINCT FROM t.tenant_id
 OR nullif(btrim(a.company_id),'') IS NULL OR a.company_id IS DISTINCT FROM t.company_id
 OR nullif(btrim(a.iban),'') IS NULL THEN RAISE EXCEPTION 'Bankkonto und Gesellschaft nicht eindeutig belegt.' USING ERRCODE='23514'; END IF;
 SELECT count(*) INTO n FROM (SELECT id FROM public.zoho_invoices WHERE id::text=NEW.invoice_id UNION ALL SELECT id FROM public.zoho_recurring_invoices WHERE id::text=NEW.invoice_id) s;
 IF n<>1 THEN RAISE EXCEPTION 'Rechnungsidentität nicht eindeutig.' USING ERRCODE='23514'; END IF;
 SELECT tenant_id,currency,status INTO i FROM (SELECT tenant_id,currency,status FROM public.zoho_invoices WHERE id::text=NEW.invoice_id UNION ALL SELECT tenant_id,currency,status FROM public.zoho_recurring_invoices WHERE id::text=NEW.invoice_id) s;
 IF i.tenant_id IS DISTINCT FROM t.tenant_id OR nullif(btrim(t.currency),'') IS NULL OR upper(i.currency) IS DISTINCT FROM upper(t.currency)
 OR upper(a.currency) IS DISTINCT FROM upper(t.currency) OR upper(NEW.currency) IS DISTINCT FROM upper(t.currency)
 OR lower(coalesce(i.status,'')) IN ('draft','entwurf','void','storniert','cancelled') OR t.is_return_debit OR t.is_duplicate
 OR t.amount<=0 OR NEW.allocated_amount>t.amount THEN RAISE EXCEPTION 'Gesellschaft, Währung oder Zahlungsnachweis unzulässig.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bank_payment_scope_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER bank_alloc_scope_guard BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION public.bank_payment_scope_guard();
DO $patch$
DECLARE d text; anchor text := 'SELECT coalesce(sum(al.allocated_amount),0) INTO v_existing'; guard text := $guard$
IF v_tx.tenant_id IS NULL OR NOT public.tenant_scope_id_ok(v_tx.tenant_id) OR v_tx.bank_account_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.bank_accounts b WHERE b.id=v_tx.bank_account_id AND b.active
 AND b.tenant_id=v_tx.tenant_id AND nullif(btrim(b.company_id),'') IS NOT NULL AND b.company_id=v_tx.company_id
 AND nullif(btrim(b.iban),'') IS NOT NULL AND upper(b.currency)=upper(v_tx.currency))
 OR v_tx.amount<=0 OR v_tx.is_duplicate OR v_tx.is_return_debit THEN
 RAISE EXCEPTION 'Bankkonto und Gesellschaft nicht eindeutig belegt.' USING ERRCODE='23514'; END IF;
IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations) e LEFT JOIN public.zoho_invoices i ON i.id=(e->>'invoice_id')::uuid
 WHERE i.id IS NULL OR i.tenant_id IS DISTINCT FROM v_tx.tenant_id OR upper(i.currency) IS DISTINCT FROM upper(v_tx.currency)
 OR coalesce((e->>'amount')::numeric,0)<=0) THEN
 RAISE EXCEPTION 'Fremde Gesellschaft, Währung oder ungültige Rechnung.' USING ERRCODE='23514'; END IF;
$guard$;
BEGIN
 d:=pg_get_functiondef('public.fibu_light_bank_confirm(uuid,jsonb,text,text)'::regprocedure);
 IF strpos(d,anchor)=0 THEN RAISE EXCEPTION 'FIBU-Definition unerwartet'; END IF;
 EXECUTE replace(d,anchor,guard||E'\n  '||anchor);
END $patch$;
CREATE OR REPLACE FUNCTION public.bank_future_fee_review_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.zoho_invoice_id LIKE 'rd-fee-%' THEN
 RAISE EXCEPTION 'Neue Rücklastschriftgebühr: Vorgabe 42 EUR; konkrete Vertrags-/Rechts- und Komponentenfreigabe erforderlich. Keine Gebührenforderung erstellt.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bank_future_fee_review_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER bank_future_fee_review BEFORE INSERT ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION public.bank_future_fee_review_guard();
DO $patch$
DECLARE d text; anchor text := 'SELECT details INTO v_prior';
BEGIN
 d:=pg_get_functiondef('public.fibu_light_book_payment(uuid,numeric,date,text,text,text,boolean)'::regprocedure);
 IF strpos(d,anchor)=0 THEN RAISE EXCEPTION 'Zahlungsfunktion unerwartet'; END IF;
 EXECUTE replace(d,anchor,$guard$IF nullif(btrim(v_note->>'currency'),'') IS NULL OR upper(v_note->>'currency') IS DISTINCT FROM upper(v_inv.currency) THEN RAISE EXCEPTION 'Währung des Zahlungsnachweises stimmt nicht mit Rechnung überein.' USING ERRCODE='23514'; END IF;
 $guard$||anchor);
 d:=pg_get_functiondef('public.fibu_light_bank_confirm(uuid,jsonb,text,text)'::regprocedure);
 IF strpos(d,$anchor$'note', 'Bankzuordnung FIBU LIGHT · Transaktion ' || v_tx.id::text$anchor$)=0 THEN RAISE EXCEPTION 'Banknachweis unerwartet'; END IF;
 EXECUTE replace(d,$anchor$'note', 'Bankzuordnung FIBU LIGHT · Transaktion ' || v_tx.id::text$anchor$,$guard$'currency', v_tx.currency, 'note', 'Bankzuordnung FIBU LIGHT · Transaktion ' || v_tx.id::text$guard$);
END $patch$;