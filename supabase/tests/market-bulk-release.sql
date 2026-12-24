-- Sammelfreigabe Deutschland: authorisation, gates, evidence, block/grant protection, partial results, idempotent retry, audit.
-- Rollback-only: the block always ends with RAISE, so no grant, compliance fixture or audit row is persisted.
-- Expected outcome: ERROR "ROLLBACK_OK market bulk checks passed". Any other message is a failed check.
DO $test$ DECLARE sa uuid; p1 uuid; p2 uuid; p3 uuid; closed uuid; r jsonb; e jsonb; cnt integer; unsafe boolean; note text:=''; items jsonb; ts timestamptz:='2026-12-24T00:00:00Z'; ghost text:='00000000-0000-4000-8000-000000000099';
BEGIN
 SELECT p.id INTO sa FROM public.user_profiles p JOIN public.user_roles ur ON ur.user_id=p.id JOIN public.roles ro ON ro.id=ur.role_id JOIN public.user_tenant_access a ON a.user_id=p.id JOIN public.tenants t ON t.id=a.tenant_id WHERE ro.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE AND t.code='DE' AND t.is_active IS TRUE LIMIT 1;
 IF sa IS NULL THEN RAISE EXCEPTION 'no_fixture_identity'; END IF;
 SELECT count(*) INTO cnt FROM public.ph_products WHERE status IS DISTINCT FROM 'archived';
 SELECT p.id INTO closed FROM public.ph_products p WHERE p.status NOT IN ('published','archived') AND NOT EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p.id) AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') LIMIT 1;
 unsafe:=EXISTS(SELECT 1 FROM pg_proc WHERE proname IN ('ph2_change_trigger') AND prosrc ~* '(http|dblink)');
 PERFORM set_config('request.jwt.claims','{"sub":"'||ghost||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',ghost,true); EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.ph_market_release_bulk_overview(); RAISE EXCEPTION 'overview allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',ghost,'expected_version',0)),'Synthetic evidence',ts,NULL,true); RAISE EXCEPTION 'bulk allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM alix_security.ph_market_gates(ghost::uuid); RAISE EXCEPTION 'gates accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
 IF NOT unsafe THEN
  SELECT (array_agg(id))[1],(array_agg(id))[2],(array_agg(id))[3] INTO p1,p2,p3 FROM (SELECT p.id FROM public.ph_products p WHERE p.status='published' AND p.price_public IS NOT TRUE AND NOT EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p.id) AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') AND (alix_security.ph_market_gates(p.id)->>'commerce_online')::boolean ORDER BY p.id LIMIT 3) q;
  IF p2 IS NULL THEN RAISE EXCEPTION 'no_fixture_products'; END IF;
  INSERT INTO public.ph_compliance(product_id,approval_status) VALUES(p1,'approved'),(p2,'approved');
 ELSE note:=' (grant path skipped: change trigger not provably local)'; END IF;
 IF NOT alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100.0}',true) OR NOT alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"gross","vat_rate":19,"special_price":99}',true)
  OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100}',false)
  OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":120}',true)
  OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"CHF","input_mode":"gross","vat_rate":19,"special_price":99}',true)
  OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"gross","vat_rate":19,"special_price":99,"power_tiers":{"a":{"value":5}}}',true)
  OR alix_security.ph_market_public_eur_price('{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"promo_active":true,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100}',true)
  OR alix_security.ph_market_public_eur_price('{"public":false,"currency":"EUR","input_mode":"gross","vat_rate":19,"special_price":99}',true)
  OR alix_security.ph_market_public_eur_price(NULL,true) THEN RAISE EXCEPTION 'price rule mismatch'; END IF;
 PERFORM set_config('request.jwt.claims','{"sub":"'||sa::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',sa::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
 items:=jsonb_build_array(jsonb_build_object('product_id',closed,'expected_version',0));
 BEGIN PERFORM public.ph_market_release_bulk_de(items,'Synthetic evidence',ts,NULL,false); RAISE EXCEPTION 'unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_de('[]','Synthetic evidence',ts,NULL,true); RAISE EXCEPTION 'empty accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_item_count' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_de(items||items,'Synthetic evidence',ts,NULL,true); RAISE EXCEPTION 'duplicates accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'duplicate_items' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_de(items,'Synthetic evidence',ts,ts,true); RAISE EXCEPTION 'empty interval accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_release_evidence_or_interval' THEN RAISE; END IF; END;
 IF jsonb_array_length(public.ph_market_release_bulk_overview())<>cnt THEN RAISE EXCEPTION 'overview incomplete'; END IF;
 r:=public.ph_market_release_bulk_de(items||jsonb_build_array(jsonb_build_object('product_id',ghost,'expected_version',0)),'Synthetic evidence',ts,NULL,true);
 IF r->'results'->0->>'outcome'<>'skipped' OR r->'results'->0->>'reason' NOT LIKE 'master_not_published%' OR r->'results'->0->>'reason' LIKE '%compliance%' OR r->'results'->1->>'outcome'<>'failed' OR r->'results'->1->>'reason'<>'product_not_found' OR (r->>'granted')::int<>0 THEN RAISE EXCEPTION 'gate/unknown result wrong: %',r; END IF;
 r:=public.ph_market_release_bulk_de(items,'short',ts,NULL,true);
 IF r->'results'->0->>'reason'<>'evidence_missing' THEN RAISE EXCEPTION 'missing evidence not rejected: %',r; END IF;
 IF p1 IS NOT NULL THEN
  r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',closed,'expected_version',0),jsonb_build_object('product_id',p1,'expected_version',0),jsonb_build_object('product_id',p2,'expected_version',7)),'Synthetic evidence',ts,NULL,true);
  IF (r->>'granted')::int<>1 OR (r->>'skipped')::int<>1 OR (r->>'failed')::int<>1 OR r->'results'->1->>'outcome'<>'granted' OR r->'results'->2->>'reason'<>'version_conflict' THEN RAISE EXCEPTION 'partial result wrong: %',r; END IF;
  r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0),jsonb_build_object('product_id',p2,'expected_version',0)),'Synthetic evidence',ts,NULL,true,true,ts,NULL,'Synthetic price evidence');
  IF r->'results'->0->>'outcome'<>'unchanged' OR r->'results'->1->>'outcome'<>'granted' OR (r->'results'->1->>'price_confirmed')::boolean THEN RAISE EXCEPTION 'retry not idempotent: %',r; END IF;
  r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1)),'Other synthetic evidence',ts,NULL,true);
  IF r->'results'->0->>'reason'<>'already_granted_differs' THEN RAISE EXCEPTION 'grant overwritten: %',r; END IF;
  PERFORM public.ph_market_release_save(p1,'DE','blocked','Synthetic revoke reason',ts,NULL,1);
  r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',2)),'Synthetic evidence',ts,NULL,true);
  IF r->'results'->0->>'reason'<>'blocked_existing' THEN RAISE EXCEPTION 'block overwritten: %',r; END IF;
  SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_read(p1)) x WHERE x->>'country_code'='DE';
  IF e->>'status'<>'blocked' OR (e->>'version')::int<>2 THEN RAISE EXCEPTION 'blocked record changed: %',e; END IF;
  IF p3 IS NOT NULL THEN
   -- Missing compliance: saved without a compliance export blocker (checked below as owner).
   r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',0)),'Synthetic evidence',ts,NULL,true);
   IF r->'results'->0->>'outcome'<>'granted' OR r->'results'->0->>'export_blocked' IS NOT NULL THEN RAISE EXCEPTION 'unchecked device not saved without blocker: %',r; END IF;
  END IF;
  SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p2::text;
  IF e->>'market_status'<>'granted' OR (e->>'market_version')::int<>1 OR NOT (e->>'compliance_approved')::boolean THEN RAISE EXCEPTION 'overview state wrong: %',e; END IF;
 END IF;
 EXECUTE 'RESET ROLE';
 IF EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:'||closed::text||':DE') THEN RAISE EXCEPTION 'gate-closed device written'; END IF;
 IF p3 IS NOT NULL THEN
  SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p3::text AND x->>'country_code'='DE';
  IF e IS NULL OR e->>'status'<>'granted' OR (e->>'gate_open')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'export gate closed solely for missing compliance: %',e; END IF;
  INSERT INTO public.ph_compliance(product_id,approval_status) VALUES(p3,'pending');
  SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p3::text AND x->>'country_code'='DE';
  IF (e->>'gate_open')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'pending compliance blocks export'; END IF;
  SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p2::text AND x->>'country_code'='DE';
  IF (e->>'gate_open')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'approved device gate closed: %',e; END IF;
 END IF;
 IF p1 IS NOT NULL AND ((SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text)<>2 OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p2::text)<>1) THEN RAISE EXCEPTION 'per-device audit wrong'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id='bulk:DE')<(CASE WHEN p1 IS NULL THEN 2 ELSE 6 END) THEN RAISE EXCEPTION 'bulk audit missing'; END IF;
 RAISE EXCEPTION 'ROLLBACK_OK market bulk checks passed%',note;
END $test$;
