-- Kundenzahlungen (Rechnung, Anzahlung, Guthaben) dürfen nur aus einem belegten Zahlungseingang
-- der nachgewiesenen Gesellschaft entstehen. Ausgänge, Gebühren, Lieferanten, Erstattungen,
-- Rücklastschriften und Gegenbuchungen bleiben über ihre eigenen Buchungsarten unverändert möglich.
CREATE OR REPLACE FUNCTION public.bank_order_tenant(_order uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $fn$
DECLARE v_src text; v_ids uuid[];
BEGIN
  SELECT nullif(btrim(source_system),'') INTO v_src FROM public.orders WHERE id=_order;
  IF v_src IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(id) INTO v_ids FROM public.tenants WHERE is_active AND zoho_source_system=v_src;
  IF cardinality(v_ids)=1 THEN RETURN v_ids[1]; END IF;
  IF cardinality(v_ids)>1 OR v_src LIKE 'zoho\_%' THEN RETURN NULL; END IF;
  -- In AlixWork angelegte Aufträge gehören zur deutschen Gesellschaft (wie source_to_tenant_code / parent-tenant).
  SELECT array_agg(id) INTO v_ids FROM public.tenants WHERE is_active AND code='DE';
  IF cardinality(v_ids)=1 THEN RETURN v_ids[1]; END IF;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.bank_order_tenant(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bank_order_tenant(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.bank_customer_payment_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $fn$
DECLARE t public.bank_transactions%ROWTYPE; a public.bank_accounts%ROWTYPE; v_n integer; v_tenant uuid; v_cur text; v_used numeric;
BEGIN
  IF TG_OP='UPDATE' AND NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id
     AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id AND NEW.order_id IS NOT DISTINCT FROM OLD.order_id
     AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount AND NEW.currency IS NOT DISTINCT FROM OLD.currency
     AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN RETURN NEW; END IF;
  IF lower(btrim(coalesce(NEW.allocation_type,''))) NOT IN ('rechnung','invoice','anzahlung','guthaben') THEN RETURN NEW; END IF;
  IF NEW.allocated_amount IS NULL OR NEW.allocated_amount='NaN'::numeric OR NEW.allocated_amount<=0 THEN
    RAISE EXCEPTION 'Kundenzahlung braucht einen positiven Betrag; Korrekturen nur als Gegenbuchung oder Rücklastschrift.' USING ERRCODE='23514';
  END IF;
  SELECT * INTO t FROM public.bank_transactions WHERE id=NEW.bank_transaction_id FOR UPDATE;
  IF t.id IS NULL OR t.amount IS NULL OR t.amount='NaN'::numeric OR t.amount<=0
     OR lower(btrim(coalesce(t.transaction_type,'')))<>'eingang'
     OR upper(btrim(coalesce(t.currency,''))) NOT IN ('EUR','CHF')
     OR coalesce(t.is_duplicate,false) OR coalesce(t.is_return_debit,false) THEN
    RAISE EXCEPTION 'Nur ein belegter Zahlungseingang kann als Kundenzahlung zugeordnet werden (kein Ausgang, keine Rücklastschrift, keine Dublette).' USING ERRCODE='23514';
  END IF;
  SELECT * INTO a FROM public.bank_accounts WHERE id=t.bank_account_id;
  IF a.id IS NULL OR NOT coalesce(a.active,false) OR t.tenant_id IS NULL OR a.tenant_id IS DISTINCT FROM t.tenant_id
     OR nullif(btrim(a.company_id),'') IS NULL OR a.company_id IS DISTINCT FROM t.company_id
     OR upper(NEW.currency) IS DISTINCT FROM upper(t.currency) THEN
    RAISE EXCEPTION 'Bankkonto und Gesellschaft nicht eindeutig belegt.' USING ERRCODE='23514';
  END IF;
  IF NEW.invoice_id IS NOT NULL THEN
    SELECT count(*), min(tenant_id::text)::uuid, min(currency) INTO v_n, v_tenant, v_cur FROM (
      SELECT tenant_id,currency FROM public.zoho_invoices WHERE id::text=NEW.invoice_id
      UNION ALL SELECT tenant_id,currency FROM public.zoho_recurring_invoices WHERE id::text=NEW.invoice_id) s;
    IF v_n<>1 OR v_tenant IS DISTINCT FROM t.tenant_id OR upper(v_cur) IS DISTINCT FROM upper(t.currency) THEN
      RAISE EXCEPTION 'Rechnung gehört nicht nachweislich zur Gesellschaft dieses Bankkontos – Einzelprüfung.' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.order_id IS NOT NULL THEN
    IF public.bank_order_tenant(NEW.order_id) IS DISTINCT FROM t.tenant_id THEN
      RAISE EXCEPTION 'Auftrag gehört nicht nachweislich zur Gesellschaft dieses Bankkontos – Einzelprüfung.' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT coalesce(sum(allocated_amount),0) INTO v_used FROM public.bank_transaction_allocations
   WHERE bank_transaction_id=NEW.bank_transaction_id AND id IS DISTINCT FROM NEW.id
     AND lower(allocation_type) IN ('rechnung','invoice','anzahlung','guthaben','gegenbuchung','ruecklastschrift');
  IF v_used+NEW.allocated_amount>t.amount THEN
    RAISE EXCEPTION 'Zuordnungssumme übersteigt bestätigten Bankbetrag.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.bank_customer_payment_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS a1_bank_alloc_customer_payment ON public.bank_transaction_allocations;
CREATE TRIGGER a1_bank_alloc_customer_payment BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations
  FOR EACH ROW EXECUTE FUNCTION public.bank_customer_payment_guard();
