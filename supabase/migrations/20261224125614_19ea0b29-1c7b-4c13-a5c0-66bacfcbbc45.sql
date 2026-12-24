DO $test$
BEGIN
 BEGIN
  DECLARE sa uuid; pid uuid; pid2 uuid; closed uuid; r jsonb; e jsonb; ts timestamptz:='2026-12-24T00:00:00Z'; ghost uuid:='00000000-0000-4000-8000-000000000099'; items jsonb;
  BEGIN
   SELECT p.id INTO sa FROM public.user_profiles p JOIN public.user_roles ur ON ur.user_id=p.id JOIN public.roles ro ON ro.id=ur.role_id JOIN public.user_tenant_access a ON a.user_id=p.id JOIN public.tenants t ON t.id=a.tenant_id WHERE ro.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE AND t.code='DE' AND t.is_active IS TRUE LIMIT 1;
   IF sa IS NULL THEN RAISE EXCEPTION 'no_fixture_identity'; END IF;
   SELECT (array_agg(id))[1],(array_agg(id))[2] INTO pid,pid2 FROM (SELECT p.id FROM public.ph_products p WHERE p.status='published' AND NOT EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p.id) AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') AND (alix_security.ph_market_gates(p.id)->>'commerce_online')::boolean ORDER BY p.id LIMIT 2) q;
   SELECT p.id INTO closed FROM public.ph_products p WHERE p.status NOT IN ('published','archived') AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') LIMIT 1;
   IF pid IS NULL OR pid2 IS NULL OR closed IS NULL THEN RAISE EXCEPTION 'no_fixture_products'; END IF;
   PERFORM set_config('request.jwt.claims','{"sub":"'||ghost::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',ghost::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
   BEGIN PERFORM public.ph_market_release_bulk_overview(); RAISE EXCEPTION 'unauthorized overview allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
   BEGIN PERFORM public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',pid,'expected_version',0)),'Synthetic evidence',ts,NULL,true); RAISE EXCEPTION 'unauthorized write allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
   BEGIN PERFORM public.ph_market_release_snapshot(); RAISE EXCEPTION 'snapshot accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   EXECUTE 'RESET ROLE';
   IF NOT alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100}',true)
    OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100}',false)
    OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"CHF","input_mode":"gross","vat_rate":19,"special_price":99}',true)
    OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":120}',true)
    OR alix_security.ph_market_public_eur_price(NULL,true) THEN RAISE EXCEPTION 'price gates changed'; END IF;
   PERFORM set_config('request.jwt.claims','{"sub":"'||sa::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',sa::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
   items:=jsonb_build_array(jsonb_build_object('product_id',pid,'expected_version',0));
   BEGIN PERFORM public.ph_market_release_bulk_de(items,'Synthetic evidence',ts,NULL,false); RAISE EXCEPTION 'unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
   BEGIN PERFORM public.ph_market_release_bulk_de(items||items,'Synthetic evidence',ts,NULL,true); RAISE EXCEPTION 'duplicate accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'duplicate_items' THEN RAISE; END IF; END;
   r:=public.ph_market_release_bulk_de(items,'short',ts,NULL,true);
   IF r->'results'->0->>'reason' IS DISTINCT FROM 'evidence_missing' THEN RAISE EXCEPTION 'missing evidence allowed'; END IF;
   r:=public.ph_market_release_bulk_de(items||jsonb_build_array(jsonb_build_object('product_id',closed,'expected_version',0),jsonb_build_object('product_id',pid2,'expected_version',7)),'Synthetic evidence',ts,NULL,true);
   IF (r->>'granted')::int<>1 OR (r->>'skipped')::int<>1 OR (r->>'failed')::int<>1 OR r->'results'->0->>'export_blocked' IS NOT NULL OR r->'results'->1->>'reason' NOT LIKE 'master_not_published%' OR r->'results'->2->>'reason' IS DISTINCT FROM 'version_conflict' THEN RAISE EXCEPTION 'partial result/gates wrong: %',r; END IF;
   r:=public.ph_market_release_bulk_de(items,'Synthetic evidence',ts,NULL,true);
   IF (r->>'unchanged')::int<>1 OR (r->>'granted')::int<>0 OR r->'results'->0->>'export_blocked' IS NOT NULL THEN RAISE EXCEPTION 'retry not idempotent: %',r; END IF;
   EXECUTE 'RESET ROLE';
   SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=pid::text AND x->>'country_code'='DE';
   IF e IS NULL OR e->>'status' IS DISTINCT FROM 'granted' OR (e->>'gate_open')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'missing compliance still blocks export: %',e; END IF;
   INSERT INTO public.ph_compliance(product_id,approval_status) VALUES(pid,'pending');
   SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=pid::text AND x->>'country_code'='DE';
   IF (e->>'gate_open')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'unapproved compliance still blocks export'; END IF;
   PERFORM set_config('request.jwt.claim.sub',sa::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
   PERFORM public.ph_market_release_save(pid,'DE','blocked','Synthetic revoke evidence',ts,NULL,1);
   r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',pid,'expected_version',2)),'Synthetic evidence',ts,NULL,true);
   IF r->'results'->0->>'reason' IS DISTINCT FROM 'blocked_existing' THEN RAISE EXCEPTION 'revocation overwritten'; END IF;
   EXECUTE 'RESET ROLE';
   SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=pid::text AND x->>'country_code'='DE';
   IF e->>'status' IS DISTINCT FROM 'blocked' THEN RAISE EXCEPTION 'snapshot lost revocation'; END IF;
   IF EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:'||closed::text||':DE') THEN RAISE EXCEPTION 'unpublished product released'; END IF;
   IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=pid::text)<>2 THEN RAISE EXCEPTION 'audit missing'; END IF;
   RAISE EXCEPTION 'ROLLBACK_OK compliance removal authorization evidence partial retry revocation price snapshot checks passed';
  END;
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'ROLLBACK_OK compliance removal authorization evidence partial retry revocation price snapshot checks passed' THEN RAISE; END IF;
  RAISE NOTICE '%',SQLERRM;
 END;
END $test$;