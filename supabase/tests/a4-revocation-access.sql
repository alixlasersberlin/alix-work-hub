-- Synthetic JWT only, no accounts, roles or memberships are changed.
BEGIN;
DO $test$ DECLARE n bigint; tbl text; BEGIN
 IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id='00000000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Synthetic identity exists'; END IF;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF alix_security.a4_active_account() IS NOT FALSE THEN RAISE EXCEPTION 'Missing account accepted'; END IF;
 FOREACH tbl IN ARRAY ARRAY['ac_channels','ac_channel_members','ac_messages'] LOOP
 EXECUTE format('select count(*) from public.%I',tbl) INTO n;
 IF n<>0 THEN RAISE EXCEPTION 'Revoked account reads %',tbl; END IF;
 END LOOP;
 IF public.ac_is_channel_member('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Missing membership accepted'; END IF;
 EXECUTE 'RESET ROLE';
 IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('ac_channels','ac_channel_members','ac_messages') AND policyname='a4_active_account' AND permissive='RESTRICTIVE')<>3 THEN RAISE EXCEPTION 'Missing restrictive guards'; END IF;
END $test$;
ROLLBACK;
