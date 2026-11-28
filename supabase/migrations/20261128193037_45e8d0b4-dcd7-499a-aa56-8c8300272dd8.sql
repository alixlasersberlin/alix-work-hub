-- Non-sending regression. Every synthetic write is rolled back in a subtransaction.
-- Migration-owner/synthetic claim probes are NOT authenticated employee-role tests.
DO $$ DECLARE v_def text; BEGIN SELECT pg_get_functiondef('public.collect_security_hold_guard()'::regprocedure) INTO v_def; v_def:=replace(v_def,'NEW.block_type=''security_hold_zoho_20261128''','(to_jsonb(NEW)->>''block_type'')=''security_hold_zoho_20261128'''); EXECUTE v_def; END $$;
DO $$
DECLARE
 c uuid; n integer; before_fee numeric; before_interest numeric; other_id uuid;
BEGIN
 SELECT count(*) INTO n FROM public.collect_blocks WHERE block_type='security_hold_zoho_20261128' AND active;
 IF n<>14 THEN RAISE EXCEPTION 'Expected exactly 14 permanent incident holds, got %',n; END IF;
 SELECT case_id INTO c FROM public.collect_blocks WHERE block_type='security_hold_zoho_20261128' AND active ORDER BY case_id LIMIT 1;
 IF NOT public.collect_security_hold_active(c) THEN RAISE EXCEPTION 'Permanent hold not active'; END IF;
 IF public.collect_security_hold_active(gen_random_uuid()) THEN RAISE EXCEPTION 'Unrelated case incorrectly held'; END IF;
 BEGIN
  UPDATE public.collect_blocks SET active=false WHERE case_id=c AND block_type='security_hold_zoho_20261128';
  RAISE EXCEPTION 'Direct hold release was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  DELETE FROM public.collect_blocks WHERE case_id=c AND block_type='security_hold_zoho_20261128';
  RAISE EXCEPTION 'Hold deletion was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  DELETE FROM public.collect_cases WHERE id=c;
  RAISE EXCEPTION 'Held case deletion was allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  SELECT fee_amount,interest_amount INTO before_fee,before_interest FROM public.collect_cases WHERE id=c;
  UPDATE public.collect_cases SET fee_amount=COALESCE(fee_amount,0)+99,interest_amount=COALESCE(interest_amount,0)+99 WHERE id=c;
  IF EXISTS(SELECT 1 FROM public.collect_cases WHERE id=c AND (fee_amount IS DISTINCT FROM before_fee OR interest_amount IS DISTINCT FROM before_interest)) THEN RAISE EXCEPTION 'Held fees changed'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback fee probe';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 BEGIN
  INSERT INTO public.collect_events(case_id,event_type,channel,subject) VALUES(c,'proposal','system','synthetic hold regression');
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Scheduled proposal was allowed'; END IF;
  INSERT INTO public.collect_tasks(case_id,task_type,title,status) VALUES(c,'escalation','synthetic hold regression','open');
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Scheduled escalation task was allowed'; END IF;
  INSERT INTO public.collect_blocks(case_id,block_type,active,reason) VALUES(c,'comfort_features',true,'synthetic hold regression');
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Scheduled device block was allowed'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback scheduled probes';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 BEGIN
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000099',true);
  BEGIN
   INSERT INTO public.collect_events(case_id,event_type,channel,subject) VALUES(c,'email_requested','email','synthetic manual bypass');
   RAISE EXCEPTION 'Manual communication bypass was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback synthetic claim';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 BEGIN
  INSERT INTO public.collect_events(case_id,event_type,channel,subject) VALUES(c,'note','system','synthetic non-dunning note');
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Normal notes were blocked'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback note probe';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 BEGIN
  other_id:=gen_random_uuid();
  INSERT INTO public.collect_cases(id,customer_key,customer_name,status) VALUES(other_id,'security-regression-'||other_id,'Synthetic regression only','active');
  INSERT INTO public.collect_events(case_id,event_type,channel,subject) VALUES(other_id,'proposal','system','synthetic unrelated case');
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Unrelated case proposal was blocked'; END IF;
  RAISE EXCEPTION USING ERRCODE='P0999',MESSAGE='rollback unrelated case';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 IF (SELECT count(*) FROM public.collect_blocks WHERE block_type='security_hold_zoho_20261128' AND active)<>14 THEN RAISE EXCEPTION 'Hold set changed during regression'; END IF;
 RAISE NOTICE '13 permanent hold regression assertions passed; all synthetic writes rolled back; no provider or engine run';
END $$;