CREATE OR REPLACE FUNCTION public.a6_channel_member_identity() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(auth.role(),'') = 'authenticated' AND (NEW.channel_id IS DISTINCT FROM OLD.channel_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'Eine Mitgliedschaft kann nicht auf einen anderen Kanal oder Nutzer umgeschrieben werden.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a6_channel_member_identity ON public.ac_channel_members;
CREATE TRIGGER a6_channel_member_identity BEFORE UPDATE ON public.ac_channel_members FOR EACH ROW EXECUTE FUNCTION public.a6_channel_member_identity();

CREATE OR REPLACE FUNCTION public.a6_plm_change_approval() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE approving boolean; qm boolean;
BEGIN
  IF coalesce(auth.role(),'') <> 'authenticated' OR public.has_role('Super Admin') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    approving := NEW.status = 'genehmigt' OR NEW.approved_by IS NOT NULL;
    qm := NEW.qm_approved_by IS NOT NULL OR NEW.qm_approved_at IS NOT NULL;
  ELSE
    IF OLD.requested_by IS NOT NULL AND NEW.requested_by IS DISTINCT FROM OLD.requested_by THEN
      RAISE EXCEPTION 'Der Antragsteller einer Änderung kann nicht nachträglich geändert werden.' USING ERRCODE = '42501';
    END IF;
    approving := (NEW.status = 'genehmigt' AND OLD.status IS DISTINCT FROM 'genehmigt') OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by);
    qm := (NEW.qm_approved_by IS NOT NULL AND NEW.qm_approved_by IS DISTINCT FROM OLD.qm_approved_by) OR (NEW.qm_approved_at IS NOT NULL AND NEW.qm_approved_at IS DISTINCT FROM OLD.qm_approved_at);
  END IF;
  IF approving OR qm THEN
    IF NEW.requested_by IS NULL OR NEW.requested_by = auth.uid() THEN
      RAISE EXCEPTION 'Eine selbst beantragte Änderung kann nicht selbst freigegeben werden.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF approving AND NEW.approved_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Die Freigabe muss auf den freigebenden Nutzer lauten.' USING ERRCODE = '42501';
  END IF;
  IF qm AND (NOT public.has_role('QM') OR NEW.qm_approved_by IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Die QM-Freigabe darf nur die Rolle QM im eigenen Namen erteilen.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a6_plm_change_approval ON public.plm_changes;
CREATE TRIGGER a6_plm_change_approval BEFORE INSERT OR UPDATE ON public.plm_changes FOR EACH ROW EXECUTE FUNCTION public.a6_plm_change_approval();

CREATE OR REPLACE FUNCTION public.a6_ph_queue_approval() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE advancing boolean;
BEGIN
  IF coalesce(auth.role(),'') <> 'authenticated' OR public.has_role('Super Admin') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    advancing := lower(coalesce(NEW.status,'')) IN ('approved','publishing','published') OR NEW.approved_by IS NOT NULL;
  ELSE
    IF OLD.requested_by IS NOT NULL AND NEW.requested_by IS DISTINCT FROM OLD.requested_by THEN
      RAISE EXCEPTION 'Der Anforderer eines Eintrags kann nicht nachträglich geändert werden.' USING ERRCODE = '42501';
    END IF;
    advancing := (lower(coalesce(NEW.status,'')) IN ('approved','publishing','published') AND lower(coalesce(OLD.status,'')) NOT IN ('approved','publishing','published'))
      OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by);
  END IF;
  IF advancing THEN
    IF NOT public.has_role('Admin') THEN
      RAISE EXCEPTION 'Freigaben im Product Hub dürfen nur Admin oder Super Admin erteilen.' USING ERRCODE = '42501';
    END IF;
    IF NEW.requested_by IS NOT DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Eine selbst angeforderte Änderung kann nicht selbst freigegeben werden.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a6_ph_queue_approval ON public.ph_publish_queue;
CREATE TRIGGER a6_ph_queue_approval BEFORE INSERT OR UPDATE ON public.ph_publish_queue FOR EACH ROW EXECUTE FUNCTION public.a6_ph_queue_approval();

CREATE OR REPLACE FUNCTION public.a6_ph_translation_approval() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE advancing boolean;
BEGIN
  IF coalesce(auth.role(),'') <> 'authenticated' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    advancing := NEW.status IN ('approved','published') OR NEW.approved_by IS NOT NULL;
  ELSE
    advancing := (NEW.status IN ('approved','published') AND NEW.status IS DISTINCT FROM OLD.status)
      OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by);
  END IF;
  IF advancing AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Übersetzungen dürfen nur Admin oder Super Admin freigeben.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a6_ph_translation_approval ON public.ph_product_translations;
CREATE TRIGGER a6_ph_translation_approval BEFORE INSERT OR UPDATE ON public.ph_product_translations FOR EACH ROW EXECUTE FUNCTION public.a6_ph_translation_approval();

CREATE OR REPLACE FUNCTION public.a6_commission_self_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE blocked boolean := false;
BEGIN
  IF coalesce(auth.role(),'') <> 'authenticated' OR NEW.employee_id IS DISTINCT FROM auth.uid() OR public.has_role('Super Admin') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'commission_entries' THEN
    IF TG_OP = 'INSERT' THEN
      blocked := NEW.status::text IN ('approved','payout_scheduled','paid','partially_paid','closed') OR coalesce(NEW.paid_amount,0) > 0;
    ELSE
      blocked := (NEW.status::text IN ('approved','payout_scheduled','paid','partially_paid','closed') AND NEW.status IS DISTINCT FROM OLD.status)
        OR coalesce(NEW.paid_amount,0) > coalesce(OLD.paid_amount,0)
        OR OLD.employee_id IS DISTINCT FROM NEW.employee_id;
    END IF;
  ELSE
    blocked := true;
  END IF;
  IF blocked THEN
    RAISE EXCEPTION 'Eigene Provisionen können nur vom Super Admin freigegeben, abgerechnet oder ausgezahlt werden.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a6_commission_self_guard ON public.commission_entries;
CREATE TRIGGER a6_commission_self_guard BEFORE INSERT OR UPDATE ON public.commission_entries FOR EACH ROW EXECUTE FUNCTION public.a6_commission_self_guard();
DROP TRIGGER IF EXISTS a6_commission_self_guard ON public.commission_statements;
CREATE TRIGGER a6_commission_self_guard BEFORE INSERT OR UPDATE ON public.commission_statements FOR EACH ROW EXECUTE FUNCTION public.a6_commission_self_guard();
DROP TRIGGER IF EXISTS a6_commission_self_guard ON public.commission_payments;
CREATE TRIGGER a6_commission_self_guard BEFORE INSERT OR UPDATE ON public.commission_payments FOR EACH ROW EXECUTE FUNCTION public.a6_commission_self_guard();

DROP POLICY IF EXISTS collect_stage_config_insert ON public.collect_stage_config;
DROP POLICY IF EXISTS collect_stage_config_update ON public.collect_stage_config;
CREATE POLICY collect_stage_config_insert ON public.collect_stage_config FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY collect_stage_config_update ON public.collect_stage_config FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));