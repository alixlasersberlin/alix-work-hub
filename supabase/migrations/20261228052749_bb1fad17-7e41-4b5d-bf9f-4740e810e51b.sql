-- finance-safety-regression-extension
CREATE OR REPLACE FUNCTION public.bank_allocation_amount_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE available numeric; used numeric;
BEGIN
 IF TG_OP='UPDATE' AND NEW.bank_transaction_id IS NOT DISTINCT FROM OLD.bank_transaction_id AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id AND NEW.allocated_amount IS NOT DISTINCT FROM OLD.allocated_amount AND NEW.allocation_type IS NOT DISTINCT FROM OLD.allocation_type THEN RETURN NEW; END IF;
 IF NEW.allocated_amount<=0 OR NEW.allocation_type NOT IN ('rechnung','invoice') THEN RETURN NEW; END IF;
 SELECT amount INTO available FROM public.bank_transactions WHERE id=NEW.bank_transaction_id FOR UPDATE;
 SELECT coalesce(sum(allocated_amount),0) INTO used FROM public.bank_transaction_allocations WHERE bank_transaction_id=NEW.bank_transaction_id AND id IS DISTINCT FROM NEW.id AND invoice_id IS NOT NULL AND allocation_type IN ('rechnung','invoice','gegenbuchung','ruecklastschrift');
 IF used+NEW.allocated_amount>available THEN RAISE EXCEPTION 'Zuordnungssumme übersteigt bestätigten Bankbetrag.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bank_allocation_amount_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER bank_alloc_amount_guard BEFORE INSERT OR UPDATE ON public.bank_transaction_allocations FOR EACH ROW EXECUTE FUNCTION public.bank_allocation_amount_guard();
CREATE OR REPLACE FUNCTION public.bank_future_fee_review_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.zoho_invoice_id LIKE 'rd-fee-%' AND NEW.zoho_invoice_id IS NOT DISTINCT FROM OLD.zoho_invoice_id THEN
  IF NEW.total IS DISTINCT FROM OLD.total OR NEW.currency IS DISTINCT FROM OLD.currency THEN RAISE EXCEPTION 'Historischer Gebührenbeleg bleibt unverändert.' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.zoho_invoice_id LIKE 'rd-fee-%' OR (TG_OP='UPDATE' AND OLD.zoho_invoice_id LIKE 'rd-fee-%') THEN
 RAISE EXCEPTION 'Neue Rücklastschriftgebühr: Vorgabe 42 EUR; konkrete Vertrags-/Rechts- und Komponentenfreigabe erforderlich. Keine Gebührenforderung erstellt.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER bank_future_fee_review ON public.zoho_invoices;
CREATE TRIGGER bank_future_fee_review BEFORE INSERT OR UPDATE ON public.zoho_invoices FOR EACH ROW EXECUTE FUNCTION public.bank_future_fee_review_guard();
CREATE OR REPLACE FUNCTION public.bank_return_fee_charge_review_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.customer_fee IS NOT DISTINCT FROM OLD.customer_fee AND NEW.charge_customer IS NOT DISTINCT FROM OLD.charge_customer THEN RETURN NEW; END IF;
 IF NEW.status IN ('bestaetigt','mahnprozess','erledigt') AND (NEW.charge_customer OR NEW.customer_fee>0) THEN
 RAISE EXCEPTION 'Rücklastschrift bestätigen ohne neue Kundengebühr; konkrete Vertrags-/Rechtsfreigabe fehlt (Vorgabe 42 EUR).' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bank_return_fee_charge_review_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER bank_return_fee_charge_review BEFORE INSERT OR UPDATE ON public.bank_return_debits FOR EACH ROW EXECUTE FUNCTION public.bank_return_fee_charge_review_guard();