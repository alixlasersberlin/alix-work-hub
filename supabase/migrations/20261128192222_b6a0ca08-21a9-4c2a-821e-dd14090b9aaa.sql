CREATE OR REPLACE FUNCTION public.collect_customer_security_held(p_customer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS $$ SELECT EXISTS(SELECT 1 FROM public.collect_cases c JOIN public.collect_blocks b ON b.case_id=c.id AND b.active IS TRUE AND b.block_type='security_hold_zoho_20261128' LEFT JOIN public.customers cu ON cu.id=p_customer_id WHERE c.customer_id=p_customer_id OR (cu.source_system='zoho_eu_1' AND cu.external_customer_id=c.customer_key)) $$;
REVOKE ALL ON FUNCTION public.collect_customer_security_held(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_customer_security_held(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.collect_invoice_security_held(p_invoice_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS $$ SELECT EXISTS(SELECT 1 FROM public.collect_cases c JOIN public.collect_blocks b ON b.case_id=c.id AND b.active IS TRUE AND b.block_type='security_hold_zoho_20261128' JOIN (SELECT id,customer_id,customer_name FROM public.zoho_invoices UNION ALL SELECT id,customer_id,customer_name FROM public.zoho_recurring_invoices) i ON c.customer_key=COALESCE(NULLIF(i.customer_id,''),i.customer_name) WHERE i.id=p_invoice_id) $$;
REVOKE ALL ON FUNCTION public.collect_invoice_security_held(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_invoice_security_held(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.collect_financial_hold_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public
AS $$ DECLARE j jsonb:=to_jsonb(NEW); v_held boolean:=false;
BEGIN
 IF TG_TABLE_NAME IN ('finance_reminders') THEN v_held:=public.collect_customer_security_held(NULLIF(j->>'customer_id','')::uuid);
 ELSIF TG_TABLE_NAME='finance_reminder_items' THEN
  SELECT public.collect_customer_security_held(r.customer_id) INTO v_held FROM public.finance_reminders r WHERE r.id=(j->>'reminder_id')::uuid;
 ELSE v_held:=public.collect_invoice_security_held(NULLIF(j->>'invoice_id','')::uuid); END IF;
 IF NOT COALESCE(v_held,false) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='device_locks' AND j->>'status' IN ('released','cancelled','inactive') THEN RETURN NEW; END IF;
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dauerhafter Sicherheitsstopp verbietet Mahnungen und Eskalationen'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.collect_financial_hold_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_financial_hold_guard() TO service_role;
CREATE TRIGGER collect_security_hold_finance_reminders BEFORE INSERT OR UPDATE ON public.finance_reminders FOR EACH ROW EXECUTE FUNCTION public.collect_financial_hold_guard();
CREATE TRIGGER collect_security_hold_finance_items BEFORE INSERT OR UPDATE ON public.finance_reminder_items FOR EACH ROW EXECUTE FUNCTION public.collect_financial_hold_guard();
CREATE TRIGGER collect_security_hold_op_dunning BEFORE INSERT OR UPDATE ON public.op_light_dunning_log FOR EACH ROW EXECUTE FUNCTION public.collect_financial_hold_guard();
CREATE TRIGGER collect_security_hold_op_escalations BEFORE INSERT OR UPDATE ON public.op_light_escalations FOR EACH ROW EXECUTE FUNCTION public.collect_financial_hold_guard();
CREATE TRIGGER collect_security_hold_invoice_device BEFORE INSERT OR UPDATE ON public.device_locks FOR EACH ROW EXECUTE FUNCTION public.collect_financial_hold_guard();
CREATE TRIGGER collect_security_hold_payment_links BEFORE INSERT OR UPDATE ON public.collect_payment_links FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();

DO $$ DECLARE v_def text; BEGIN
 SELECT pg_get_functiondef('public.collect_security_hold_guard()'::regprocedure) INTO v_def;
 v_def:=replace(v_def,'IF TG_OP=''DELETE'' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_key IS DISTINCT FROM OLD.customer_key OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN', 'IF TG_OP=''DELETE'' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_key IS DISTINCT FROM OLD.customer_key THEN');
 v_def:=replace(v_def,'NEW.fee_amount:=OLD.fee_amount;', 'IF auth.uid() IS NOT NULL AND (NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Sicherheitsgesperrten Fall nicht umhängen''; END IF; NEW.customer_id:=OLD.customer_id; NEW.tenant_id:=OLD.tenant_id; NEW.fee_amount:=OLD.fee_amount;');
 EXECUTE v_def;
END $$;