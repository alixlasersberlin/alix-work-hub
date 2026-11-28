CREATE OR REPLACE FUNCTION public.collect_financial_recipient_held(p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS $$ SELECT EXISTS(SELECT 1 FROM public.collect_cases c JOIN public.collect_blocks b ON b.case_id=c.id AND b.active IS TRUE AND b.block_type='security_hold_zoho_20261128' LEFT JOIN public.customers cu ON cu.id=c.customer_id OR (cu.source_system='zoho_eu_1' AND cu.external_customer_id=c.customer_key) WHERE lower(trim(c.customer_email))=lower(trim(p_email)) OR lower(trim(cu.email))=lower(trim(p_email))) $$;
REVOKE ALL ON FUNCTION public.collect_financial_recipient_held(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_financial_recipient_held(text) TO service_role;

CREATE OR REPLACE FUNCTION public.collect_recurring_hold_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public
AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.collect_cases c JOIN public.collect_blocks b ON b.case_id=c.id AND b.active IS TRUE AND b.block_type='security_hold_zoho_20261128' WHERE c.customer_key=NEW.customer_id AND NEW.source_system='zoho_eu_1') OR public.collect_invoice_security_held(NEW.invoice_id) THEN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dauerhafte Sicherheitssperre verbietet Zahlungserinnerung'; END IF;
  RETURN NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collect_recurring_hold_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_recurring_hold_guard() TO service_role;
CREATE TRIGGER collect_security_hold_recurring BEFORE INSERT OR UPDATE ON public.rz_reminders FOR EACH ROW EXECUTE FUNCTION public.collect_recurring_hold_guard();