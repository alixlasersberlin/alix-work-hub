CREATE OR REPLACE FUNCTION public.security_finance_approval_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public
AS $$ DECLARE uid uuid:=auth.uid(); BEGIN
 IF NEW.status IS DISTINCT FROM 'pending' OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.second_approver_id IS NOT NULL OR NEW.second_approved_at IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Neue Freigaben beginnen ungeprüft ohne Genehmiger'; END IF;
 IF uid IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.user_profiles p WHERE p.id=uid AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Aktive Mitarbeiteranmeldung erforderlich'; END IF;
  NEW.requested_by:=uid;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.security_finance_approval_insert_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_finance_approval_insert_guard() TO service_role;
CREATE TRIGGER security_finance_approval_insert_guard BEFORE INSERT ON public.finance_approvals FOR EACH ROW EXECUTE FUNCTION public.security_finance_approval_insert_guard();
DO $$ DECLARE d text; BEGIN
 SELECT pg_get_functiondef('public.security_finance_approval_actor_guard()'::regprocedure) INTO d;
 d:=replace(d,'NEW.requires_dual_approval IS DISTINCT FROM OLD.requires_dual_approval THEN', 'NEW.requires_dual_approval IS DISTINCT FROM OLD.requires_dual_approval OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.threshold_amount IS DISTINCT FROM OLD.threshold_amount OR NEW.accounting_region IS DISTINCT FROM OLD.accounting_region THEN');
 EXECUTE d;
END $$;
DO $$ DECLARE id uuid; BEGIN
 BEGIN
  INSERT INTO public.finance_approvals(entity_type,entity_id,title,status,approved_by,approved_at) VALUES('invoice',gen_random_uuid(),'synthetic preapproved insert probe','approved',gen_random_uuid(),now());
  RAISE EXCEPTION 'Preapproved insert was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO public.finance_approvals(entity_type,entity_id,title,status,second_approver_id) VALUES('invoice',gen_random_uuid(),'synthetic forged approver probe','pending',gen_random_uuid());
  RAISE EXCEPTION 'Forged approver insert was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO public.finance_approvals(entity_type,entity_id,title,status) VALUES('invoice',gen_random_uuid(),'synthetic pending probe','pending') RETURNING finance_approvals.id INTO id;
  IF id IS NULL THEN RAISE EXCEPTION 'Pending insert failed'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback pending approval probe';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL; END;
END $$;