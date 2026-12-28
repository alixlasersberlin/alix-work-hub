-- finance-safety-regression-legacy-fee
CREATE OR REPLACE FUNCTION public.bank_return_fee_charge_review_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.customer_fee IS NOT DISTINCT FROM OLD.customer_fee AND NEW.charge_customer IS NOT DISTINCT FROM OLD.charge_customer AND (NEW.status IS NOT DISTINCT FROM OLD.status OR OLD.status IN ('bestaetigt','mahnprozess','erledigt')) THEN RETURN NEW; END IF;
 IF NEW.status IN ('bestaetigt','mahnprozess','erledigt') AND (NEW.charge_customer OR NEW.customer_fee>0) THEN
 RAISE EXCEPTION 'Rücklastschrift bestätigen ohne neue Kundengebühr; konkrete Vertrags-/Rechtsfreigabe fehlt (Vorgabe 42 EUR).' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bank_return_fee_charge_review_guard() FROM PUBLIC,anon,authenticated;