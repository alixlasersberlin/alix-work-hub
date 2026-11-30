-- Regression probe (rolls back): stage-role guard on delivery_approvals,
-- category-scoped mail templates, no self-service Alix-ID updates.
-- Replace the UUIDs with an active Tourenplanung-only user, a Super Admin and any approval row.
DO $$
DECLARE res text := ''; tour uuid := '097de9a9-99d2-48fc-ba8f-8a2195420587'; sa uuid := '587ff294-b34a-4c45-a8c0-a14a04ba3a8a'; da uuid := 'b29e2b5d-dab9-4d2b-8483-25dbf77e0e4d'; n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tour, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN UPDATE delivery_approvals SET warehouse_comment = coalesce(warehouse_comment,'')||'x' WHERE id=da; RAISE EXCEPTION 'FAIL tour edited warehouse'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE delivery_approvals SET dispatch_comment = coalesce(dispatch_comment,'')||'x' WHERE id=da; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FAIL tour dispatch'; END IF;
  BEGIN UPDATE delivery_approvals SET unlock_reason = 'test' WHERE id=da; RAISE EXCEPTION 'FAIL tour unlocked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.can_manage_mail_template_category('finance') THEN RAISE EXCEPTION 'FAIL tour finance template'; END IF;
  BEGIN UPDATE alix_identities SET account_status='active' WHERE auth_user_id=tour; RAISE EXCEPTION 'FAIL identity self-update'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE delivery_approvals SET warehouse_comment = coalesce(warehouse_comment,'')||'x', unlock_reason='t' WHERE id=da; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FAIL super admin'; END IF;
  IF NOT public.can_manage_mail_template_category('finance') THEN RAISE EXCEPTION 'FAIL super admin template'; END IF;
  RESET ROLE;
  RAISE EXCEPTION 'ALL PASSED (rolled back)';
END $$;
