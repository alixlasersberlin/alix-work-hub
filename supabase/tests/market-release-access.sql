-- Pure authorization checks; no products, accounts, prices or market grants are persisted.
DO $test$ DECLARE old_claims text:=current_setting('request.jwt.claims',true);old_sub text:=current_setting('request.jwt.claim.sub',true);BEGIN
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099","role":"authenticated"}',true);PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000099',true);EXECUTE 'SET LOCAL ROLE authenticated';
 IF alix_security.ph_market_allowed() THEN RAISE EXCEPTION 'unknown identity can manage market grants';END IF;
 BEGIN PERFORM public.ph_market_release_read('00000000-0000-4000-8000-000000000099');RAISE EXCEPTION 'read allowed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE;END IF;END;
 BEGIN PERFORM public.ph_market_release_save('00000000-0000-4000-8000-000000000099','DE','granted','Synthetic evidence','2026-12-24T00:00:00Z',NULL,0);RAISE EXCEPTION 'write allowed';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE;END IF;END;
 IF EXISTS(SELECT 1 FROM public.app_settings WHERE key LIKE 'ph_market_release:%') THEN RAISE EXCEPTION 'market internal settings exposed';END IF;
 BEGIN PERFORM public.ph_market_release_snapshot();RAISE EXCEPTION 'service snapshot reader accessible';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 EXECUTE 'RESET ROLE';PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
END $test$;
