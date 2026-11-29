BEGIN;
DO $test$
DECLARE aid uuid; sid uuid; known integer; v integer;
BEGIN
 SELECT p.id INTO aid FROM public.user_profiles p JOIN public.user_roles u ON u.user_id=p.id JOIN public.roles r ON r.id=u.role_id
 WHERE r.name='Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE
 AND NOT EXISTS(SELECT 1 FROM public.user_roles u2 JOIN public.roles r2 ON r2.id=u2.role_id WHERE u2.user_id=p.id AND r2.name='Super Admin') LIMIT 1;
 SELECT p.id INTO sid FROM public.user_profiles p JOIN public.user_roles u ON u.user_id=p.id JOIN public.roles r ON r.id=u.role_id
 WHERE r.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE LIMIT 1;
 IF aid IS NULL OR sid IS NULL THEN RAISE EXCEPTION 'Required role fixtures missing'; END IF;
 SELECT count(*) INTO known FROM public.security_audit_findings;
 IF known=0 THEN RAISE EXCEPTION 'Security read fixture missing'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',aid,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',aid::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF NOT public.has_role('Admin') OR public.has_role('Super Admin') THEN RAISE EXCEPTION 'Admin inherits Super Admin'; END IF;
 IF (SELECT count(*) FROM public.security_audit_findings)<>0 OR (SELECT count(*) FROM public.security_findings_overview)<>0 OR (SELECT count(*) FROM public.security_policy_details)<>0 THEN RAISE EXCEPTION 'Admin reads protected security details'; END IF;
 BEGIN
  INSERT INTO public.security_audit_findings(category,target,severity,title,status) VALUES('scc-correction-approval','scc:regression','info','Synthetic regression','planned');
  RAISE EXCEPTION 'Admin created correction approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',sid,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',sid::text,true);
 IF NOT public.has_role('Super Admin') THEN RAISE EXCEPTION 'Super Admin denied'; END IF;
 SELECT count(*) INTO v FROM public.security_audit_findings;
 IF v<>known OR (SELECT count(*) FROM public.security_policy_details)=0 THEN RAISE EXCEPTION 'Super Admin reads lost'; END IF;
 BEGIN
  INSERT INTO public.security_audit_findings(category,target,severity,title,status) VALUES('scc-correction-approval','scc:regression','info','Synthetic regression','planned');
  RAISE EXCEPTION 'Browser Super Admin bypassed protected approval path';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000000","role":"authenticated"}',true);
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000000',true);
 IF public.has_role('Super Admin') OR (SELECT count(*) FROM public.security_audit_findings)<>0 OR (SELECT count(*) FROM public.security_policy_details)<>0 THEN RAISE EXCEPTION 'Unknown account reads security'; END IF;
 EXECUTE 'RESET ROLE';
END $test$;
SET LOCAL ROLE service_role;
INSERT INTO public.security_audit_findings(id,category,target,severity,title,status)
VALUES('00000000-0000-4000-8000-000000000019','scc-correction-approval','scc:regression','info','Synthetic server approval regression','planned');
DO $test$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.security_audit_findings WHERE id='00000000-0000-4000-8000-000000000019') THEN RAISE EXCEPTION 'Server approval readback lost'; END IF;
END $test$;
RESET ROLE;
DO $test$
DECLARE sid uuid;
BEGIN
 SELECT p.id INTO sid FROM public.user_profiles p JOIN public.user_roles u ON u.user_id=p.id JOIN public.roles r ON r.id=u.role_id
 WHERE r.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE LIMIT 1;
 IF sid IS NULL THEN RAISE EXCEPTION 'Super Admin fixture missing'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',sid,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',sid::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN
  UPDATE public.security_audit_findings SET category='ordinary',target='ordinary' WHERE id='00000000-0000-4000-8000-000000000019';
  RAISE EXCEPTION 'Browser changed correction approval identity';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  UPDATE public.security_audit_findings SET status='resolved' WHERE id='00000000-0000-4000-8000-000000000019';
  RAISE EXCEPTION 'Browser changed correction approval status';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  DELETE FROM public.security_audit_findings WHERE id='00000000-0000-4000-8000-000000000019';
  RAISE EXCEPTION 'Browser deleted correction approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;