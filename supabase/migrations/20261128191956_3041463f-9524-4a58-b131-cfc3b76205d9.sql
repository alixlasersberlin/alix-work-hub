CREATE OR REPLACE FUNCTION public.collect_security_hold_active(p_case_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS $$ SELECT EXISTS (SELECT 1 FROM public.collect_blocks WHERE case_id=p_case_id AND block_type='security_hold_zoho_20261128' AND active IS TRUE) $$;
REVOKE ALL ON FUNCTION public.collect_security_hold_active(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_security_hold_active(uuid) TO service_role;

DO $$ DECLARE v_ids uuid[]:=ARRAY['c960a650-50ed-4490-aa7b-3ad8998f660c','1148a210-2fab-4c58-9c2c-428704d1811c','be514894-0be1-489a-a375-049b6042731c','bdb99264-8a79-49bf-a07e-1a3e234b835c','459b3a6b-7577-43b6-bc89-16ea1013c078','7f5308ea-cb90-410a-b009-86290549071e','091bd841-10d1-4f2f-8399-cdda0d388cf1','0a7d734b-7438-45d5-b648-24804110fd70','c430db41-07ee-4866-ad57-d9e40e08b9a5','a4213c5d-eabc-40a2-96fa-f216a79d8764','e85cdc75-80ed-40f8-81c8-9f856def0e51','615b0428-cf40-44ae-888e-9f6046ef6ae7','3032a2e1-6323-45d8-8425-36d28d564e23','802f4650-a484-4dd5-bd0f-57ca2adcfe10']::uuid[];
BEGIN
 IF (SELECT count(*) FROM public.collect_cases WHERE id=ANY(v_ids) AND paused_until='2026-12-28')<>14 THEN RAISE EXCEPTION 'Unexpected incident case set'; END IF;
 INSERT INTO public.collect_blocks(case_id,block_type,active,reason,set_automatically)
 SELECT id,'security_hold_zoho_20261128',true,'V10: dauerhafter Sicherheitsstopp bis bestätigtem Zoho-Rechnungsabgleich und ausdrücklicher Buchhaltungsfreigabe; kein automatisches Ablaufdatum',false FROM public.collect_cases c WHERE id=ANY(v_ids) AND NOT EXISTS(SELECT 1 FROM public.collect_blocks b WHERE b.case_id=c.id AND b.block_type='security_hold_zoho_20261128');
 INSERT INTO public.collect_events(case_id,event_type,channel,subject,body,automated,meta)
 SELECT id,'security_hold_set','system','Dauerhafter Sicherheitsstopp des Zoho-Vorfalls','Genehmigt durch Gesamtauftrag V10; Aufhebung nur nach bestätigtem Abgleich und ausdrücklicher Buchhaltungsfreigabe.',false,jsonb_build_object('incident','7012f728-a809-42ed-830f-a66cd62b6c78','expires',NULL,'authority','V10 user authorization') FROM public.collect_cases WHERE id=ANY(v_ids);
END $$;

CREATE OR REPLACE FUNCTION public.collect_security_hold_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public
AS $$ DECLARE v_case uuid; v_held boolean;
BEGIN
 IF TG_TABLE_NAME='collect_blocks' AND TG_OP IN ('UPDATE','DELETE') AND OLD.block_type='security_hold_zoho_20261128' THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dauerhafte Sicherheitssperre: bestätigter Rechnungsabgleich und gesonderte Buchhaltungsfreigabe erforderlich';
 END IF;
 IF TG_TABLE_NAME='collect_cases' THEN
  v_case:=OLD.id;
 ELSE
  IF TG_OP='DELETE' THEN v_case:=OLD.case_id; ELSE v_case:=NEW.case_id; END IF;
 END IF;
 v_held:=public.collect_security_hold_active(v_case);
 IF TG_OP='UPDATE' AND TG_TABLE_NAME<>'collect_cases' THEN v_held:=v_held OR public.collect_security_hold_active(OLD.case_id); END IF;
 IF NOT v_held THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_TABLE_NAME='collect_cases' THEN
  IF TG_OP='DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_key IS DISTINCT FROM OLD.customer_key OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Sicherheitsgesperrten Fall nicht entfernen oder umhängen'; END IF;
  NEW.fee_amount:=OLD.fee_amount; NEW.interest_amount:=OLD.interest_amount;
  NEW.stage_code:=OLD.stage_code; NEW.stage_day:=OLD.stage_day; NEW.status:=OLD.status;
  NEW.next_action:=OLD.next_action; NEW.next_action_at:=OLD.next_action_at;
  NEW.paused_until:=OLD.paused_until;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='collect_events' AND TG_OP='INSERT' AND NEW.event_type IN ('security_hold_set','security_hold_denied','security_reconciliation_note','payment_received','bank_matched') THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='collect_blocks' AND TG_OP='INSERT' AND NEW.block_type='security_hold_zoho_20261128' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Sicherheitssperren sind revisionsgebunden'; END IF;
 IF TG_TABLE_NAME='collect_device_links' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NOT COALESCE(NEW.spare_parts_block,false) AND NOT COALESCE(NEW.comfort_features_block,false) AND NEW.push_status IS DISTINCT FROM 'pending' THEN RETURN NEW; END IF;
 END IF;
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fall dauerhaft sicherheitsgesperrt: kein Mahn-, Eskalations- oder Gerätesperrvorgang'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.collect_security_hold_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_security_hold_guard() TO service_role;
CREATE TRIGGER collect_security_hold_cases BEFORE UPDATE OR DELETE ON public.collect_cases FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();
CREATE TRIGGER collect_security_hold_blocks BEFORE INSERT OR UPDATE OR DELETE ON public.collect_blocks FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();
CREATE TRIGGER collect_security_hold_events BEFORE INSERT OR UPDATE OR DELETE ON public.collect_events FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();
CREATE TRIGGER collect_security_hold_tasks BEFORE INSERT OR UPDATE ON public.collect_tasks FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();
CREATE TRIGGER collect_security_hold_documents BEFORE INSERT OR UPDATE ON public.collect_documents FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();
CREATE TRIGGER collect_security_hold_devices BEFORE INSERT OR UPDATE ON public.collect_device_links FOR EACH ROW EXECUTE FUNCTION public.collect_security_hold_guard();

CREATE OR REPLACE FUNCTION public.collect_invoice_security_held(p_invoice_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS $$ SELECT EXISTS(SELECT 1 FROM public.collect_cases c JOIN public.collect_blocks b ON b.case_id=c.id AND b.active IS TRUE AND b.block_type='security_hold_zoho_20261128' JOIN public.zoho_invoices i ON c.customer_key=COALESCE(NULLIF(i.customer_id,''),i.customer_name) WHERE i.id=p_invoice_id) $$;
REVOKE ALL ON FUNCTION public.collect_invoice_security_held(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_invoice_security_held(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.collect_security_device_event_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public
AS $$ BEGIN
 IF NEW.event_type='collect_block' AND (public.collect_security_hold_active(NULLIF(NEW.payload->>'case_id','')::uuid) OR EXISTS(SELECT 1 FROM public.collect_device_links l WHERE (l.serial_number=NEW.device_serial OR l.serial_number=NEW.payload->>'serial_number') AND public.collect_security_hold_active(l.case_id))) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Sicherheitssperre verbietet Gerätesperre';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collect_security_device_event_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collect_security_device_event_guard() TO service_role;
CREATE TRIGGER collect_security_hold_remote_event BEFORE INSERT ON public.alixsmart_events FOR EACH ROW EXECUTE FUNCTION public.collect_security_device_event_guard();