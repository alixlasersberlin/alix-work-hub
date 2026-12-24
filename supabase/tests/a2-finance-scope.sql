-- No profiles, memberships, payments or other business rows are created/changed.
DO $test$ DECLARE old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true); name text; n bigint; BEGIN
 IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id='00000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'Synthetic identity exists'; END IF;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF cardinality(alix_security.a2_tenants())<>0 OR cardinality(alix_security.a2_regions())<>0 OR cardinality(alix_security.a2_customers())<>0 OR cardinality(alix_security.a2_orders())<>0 OR cardinality(alix_security.a2_bank_ibans())<>0 THEN RAISE EXCEPTION 'A2 unknown identity has financial scope'; END IF;
 FOREACH name IN ARRAY ARRAY['finance_accounts','finance_transactions','finance_qr_invoices','finance_bank_lines','finance_ch_dd_run_items','finance_ch_dd_runs','finance_camt054_entries','collect_cases','collect_case_items','collect_events','commission_entries','zoho_recurring_profiles','ratenplan_sync_items','ratenplan_sync_backups','finance_consolidation_runs'] LOOP
 EXECUTE format('SELECT count(*) FROM public.%I',name) INTO n; IF n<>0 THEN RAISE EXCEPTION 'A2 unauthorized financial read: %',name; END IF; END LOOP;
 BEGIN INSERT INTO public.finance_qr_invoices(id,amount,accounting_region) VALUES('00000000-0000-4000-8000-000000000002',1,'CH'); RAISE EXCEPTION 'A2 unauthorized insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE'; PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true); PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
END $test$;
