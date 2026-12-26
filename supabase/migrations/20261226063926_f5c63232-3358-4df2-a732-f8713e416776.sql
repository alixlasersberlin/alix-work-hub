CREATE OR REPLACE FUNCTION public.a6_independent_approval() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE author uuid; approving boolean; content_changed boolean;
BEGIN
  IF coalesce(auth.role(),'')<>'authenticated' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='ph_product_translations' THEN
    IF TG_OP='INSERT' THEN
      NEW.updated_by:=auth.uid(); NEW.translated_by:=auth.uid();
      IF NEW.status IN ('approved','published') OR NEW.approved_by IS NOT NULL THEN RAISE EXCEPTION 'Eine selbst erstellte Übersetzung kann nicht selbst freigegeben werden.' USING ERRCODE='42501'; END IF;
    ELSE
      content_changed := (to_jsonb(NEW)-ARRAY['status','updated_at','updated_by','reviewed_by','approved_by','approved_at','translated_by','translated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','updated_at','updated_by','reviewed_by','approved_by','approved_at','translated_by','translated_at']);
      author:=coalesce(OLD.translated_by,OLD.updated_by);
      approving := (NEW.status IN ('approved','published') AND NEW.status IS DISTINCT FROM OLD.status) OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by);
      IF approving AND (author=auth.uid() OR content_changed) THEN RAISE EXCEPTION 'Eine selbst bearbeitete Übersetzung kann nicht selbst freigegeben werden.' USING ERRCODE='42501'; END IF;
      IF content_changed THEN NEW.status:='review'; NEW.approved_by:=NULL; NEW.approved_at:=NULL; NEW.translated_by:=auth.uid(); NEW.translated_at:=now();
      ELSE NEW.translated_by:=OLD.translated_by; NEW.translated_at:=OLD.translated_at; END IF;
      NEW.updated_by:=auth.uid();
    END IF;
  ELSE
    IF TG_OP='INSERT' THEN NEW.requested_by:=auth.uid(); ELSE
      IF NEW.requested_by IS DISTINCT FROM OLD.requested_by THEN RAISE EXCEPTION 'Antragsteller kann nicht umgeschrieben werden.' USING ERRCODE='42501'; END IF;
    END IF;
    IF TG_TABLE_NAME='plm_changes' THEN
      approving := NEW.status='genehmigt' OR NEW.approved_by IS NOT NULL OR NEW.qm_approved_by IS NOT NULL;
      IF TG_OP='UPDATE' THEN approving := (NEW.status='genehmigt' AND OLD.status IS DISTINCT FROM NEW.status) OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by) OR (NEW.qm_approved_by IS NOT NULL AND NEW.qm_approved_by IS DISTINCT FROM OLD.qm_approved_by); END IF;
    ELSE
      approving := lower(coalesce(NEW.status,'')) IN ('approved','publishing','published') OR NEW.approved_by IS NOT NULL;
      IF TG_OP='UPDATE' THEN approving := (lower(coalesce(NEW.status,'')) IN ('approved','publishing','published') AND lower(coalesce(OLD.status,'')) NOT IN ('approved','publishing','published')) OR (NEW.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by); END IF;
    END IF;
    IF approving AND NEW.requested_by=auth.uid() THEN RAISE EXCEPTION 'Eigene Anforderungen oder Änderungen können nicht selbst freigegeben werden.' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a0_independent_approval BEFORE INSERT OR UPDATE ON public.plm_changes FOR EACH ROW EXECUTE FUNCTION public.a6_independent_approval();
CREATE TRIGGER a0_independent_approval BEFORE INSERT OR UPDATE ON public.ph_publish_queue FOR EACH ROW EXECUTE FUNCTION public.a6_independent_approval();
CREATE TRIGGER a0_independent_approval BEFORE INSERT OR UPDATE ON public.ph_product_translations FOR EACH ROW EXECUTE FUNCTION public.a6_independent_approval();