-- Preisbestätigung Deutschland (Sammelaktion): authorisation, confirmations, version/price-change checks, validity inside the release,
-- revocation protection, idempotent retry, audit, compliance as information only, and the unchanged signed-export source.
-- Rollback-only: fixtures (status, synthetic price, grants, compliance rows) exist only inside this transaction; the block always ends with RAISE.
-- Expected outcome: ERROR "ROLLBACK_OK market bulk price checks passed". Any other message is a failed check.
DO $test$ DECLARE sa uuid; p1 uuid; p2 uuid; p3 uuid; none_id uuid; r jsonb; e jsonb; h1 text; h3 text; h2 text; pub2 boolean; ts timestamptz:=date_trunc('second',now())-interval '1 hour'; later timestamptz:=date_trunc('second',now())+interval '30 days'; ghost text:='00000000-0000-4000-8000-000000000099';
 price jsonb:='{"public":true,"currency":"EUR","input_mode":"net","vat_rate":19,"vk_min_mode":"fixed","vk_max_mode":"fixed","vk_min_value":100,"vk_max_value":100,"promo_active":false}';
BEGIN
 SELECT p.id INTO sa FROM public.user_profiles p JOIN public.user_roles ur ON ur.user_id=p.id JOIN public.roles ro ON ro.id=ur.role_id JOIN public.user_tenant_access a ON a.user_id=p.id JOIN public.tenants t ON t.id=a.tenant_id WHERE ro.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE AND t.code='DE' AND t.is_active IS TRUE LIMIT 1;
 IF sa IS NULL THEN RAISE EXCEPTION 'no_fixture_identity'; END IF;
 -- price information mirrors the unchanged export rule and names the first reason
 IF (alix_security.ph_market_price_info(price,true)->>'eligible')::boolean IS NOT TRUE OR (alix_security.ph_market_price_info(price,true)->>'amount')::numeric<>100 OR alix_security.ph_market_price_info(price,true)->>'reason' IS NOT NULL
  OR alix_security.ph_market_price_info(NULL,true)->>'reason'<>'price_missing' OR alix_security.ph_market_price_info(price,false)->>'reason'<>'price_not_public_global'
  OR alix_security.ph_market_price_info(price||'{"public":false}',true)->>'reason'<>'price_not_public_de' OR alix_security.ph_market_price_info(price||'{"currency":"CHF"}',true)->>'reason'<>'price_currency_not_eur'
  OR alix_security.ph_market_price_info(price-'vat_rate',true)->>'reason'<>'price_vat_missing' OR alix_security.ph_market_price_info(price||'{"vk_max_value":120}',true)->>'reason'<>'price_not_fixed'
  OR alix_security.ph_market_price_info(price||'{"promo_active":true}',true)->>'reason'<>'price_promo_active' OR alix_security.ph_market_price_info(price||'{"power_tiers":{"a":{"value":5}}}',true)->>'reason'<>'price_variant_dependent'
  OR alix_security.ph_market_price_info(price||'{"special_price":"x"}',true)->>'reason'<>'price_special_invalid' OR (alix_security.ph_market_price_info(price||'{"special_price":80}',true)->>'amount')::numeric<>80
  OR (alix_security.ph_market_price_info(price||'{"vk_max_value":120}',true)->>'amount') IS NOT NULL THEN RAISE EXCEPTION 'price info mismatch'; END IF;
 SELECT (array_agg(id))[1],(array_agg(id))[2],(array_agg(id))[3],(array_agg(id))[4] INTO p1,p2,p3,none_id FROM (SELECT p.id FROM public.ph_products p WHERE p.status IS DISTINCT FROM 'archived' AND p.price_public IS NOT TRUE AND NOT EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p.id) AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key LIKE 'ph_market_release:'||p.id::text||':%') AND (alix_security.ph_market_gates(p.id)->>'commerce_online')::boolean ORDER BY p.id LIMIT 4) q;
 IF none_id IS NULL THEN RAISE EXCEPTION 'no_fixture_products'; END IF;
 -- Synthetic fixture state inside this rolled-back transaction only.
 PERFORM set_config('request.jwt.claims','{"sub":"'||sa::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',sa::text,true);
 UPDATE public.ph_products SET status='published' WHERE id IN (p1,p2,p3,none_id) AND status<>'published';
 UPDATE public.ph_products SET price_public=true,price_countries=coalesce(price_countries,'{}'::jsonb)||jsonb_build_object('de',price) WHERE id IN (p1,p3);
 SELECT price_public INTO pub2 FROM public.ph_products WHERE id=p2;
 -- unknown identity
 PERFORM set_config('request.jwt.claims','{"sub":"'||ghost||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',ghost,true); EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash','x')),'Synthetic price evidence',ts,NULL,true,true); RAISE EXCEPTION 'price bulk allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM alix_security.ph_market_price_info(price,true); RAISE EXCEPTION 'price info accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims','{"sub":"'||sa::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',sa::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
 r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0),jsonb_build_object('product_id',p2,'expected_version',0)),'Synthetic release evidence',ts,NULL,true);
 IF (r->>'granted')::int<>2 THEN RAISE EXCEPTION 'fixture grant failed: %',r; END IF;
 r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',0)),'Synthetic release evidence',ts,later,true);
 IF (r->>'granted')::int<>1 THEN RAISE EXCEPTION 'fixture grant 3 failed: %',r; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text; h1:=e->>'price_hash';
 IF (e->'price'->>'eligible')::boolean IS NOT TRUE OR (e->'price'->>'amount')::numeric<>100 OR e->'price'->>'currency'<>'EUR' OR (e->>'export_expected')::boolean IS NOT TRUE OR (e->>'export_price_expected')::boolean OR e->>'compliance_status'<>'none' OR e->>'commerce_state'<>'on' OR (e->>'price_confirmed')::boolean OR e->>'export_reason' IS NOT NULL THEN RAISE EXCEPTION 'overview before wrong: %',e; END IF;
 SELECT x->>'price_hash' INTO h3 FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p3::text;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p2::text; h2:=e->>'price_hash';
 IF (e->'price'->>'eligible')::boolean OR e->'price'->>'reason' IS NULL THEN RAISE EXCEPTION 'non-public price shown eligible: %',e; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=none_id::text;
 IF e->>'export_reason'<>'no_release' OR (e->>'export_expected')::boolean THEN RAISE EXCEPTION 'unreleased shown exportable: %',e; END IF;
 -- request validation
 BEGIN PERFORM public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',ts,NULL,false,true); RAISE EXCEPTION 'unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',ts,NULL,true,false); RAISE EXCEPTION 'transfer unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_price_de('[]','Synthetic price evidence',ts,NULL,true,true); RAISE EXCEPTION 'empty accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_item_count' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1),jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',ts,NULL,true,true); RAISE EXCEPTION 'duplicates accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'duplicate_items' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',NULL,NULL,true,true); RAISE EXCEPTION 'missing validity accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_price_attestation' THEN RAISE; END IF; END;
 -- unreleased, non-public and unknown devices are never written
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',none_id,'expected_version',0,'expected_price_hash','x'),jsonb_build_object('product_id',p2,'expected_version',1,'expected_price_hash',h2),jsonb_build_object('product_id',ghost,'expected_version',0,'expected_price_hash','x')),'Synthetic price evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'no_release' OR r->'results'->1->>'outcome'<>'skipped' OR r->'results'->1->>'reason' NOT LIKE 'price_%' OR r->'results'->2->>'reason'<>'product_not_found' OR (r->>'confirmed')::int<>0 THEN RAISE EXCEPTION 'skip result wrong: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash','stale')),'Synthetic price evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'price_changed' THEN RAISE EXCEPTION 'changed price accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',7,'expected_price_hash',h1)),'Synthetic price evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'version_conflict' THEN RAISE EXCEPTION 'version conflict missed: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'short',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'price_evidence_missing' THEN RAISE EXCEPTION 'missing evidence accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',ts-interval '1 day',NULL,true,true);
 IF r->'results'->0->>'reason'<>'price_before_release' THEN RAISE EXCEPTION 'early price accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',1,'expected_price_hash',h3)),'Synthetic price evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'price_exceeds_release' THEN RAISE EXCEPTION 'unbounded price accepted: %',r; END IF;
 -- partial success: one confirmed, one conflict; the grant itself stays untouched
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1),jsonb_build_object('product_id',p3,'expected_version',9,'expected_price_hash',h3)),'Synthetic price evidence',ts,later,true,true);
 IF (r->>'confirmed')::int<>1 OR (r->>'failed')::int<>1 OR r->'results'->0->>'outcome'<>'confirmed' OR (r->'results'->0->>'version')::int<>2 THEN RAISE EXCEPTION 'partial price result wrong: %',r; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_read(p1)) x WHERE x->>'country_code'='DE';
 IF e->>'status'<>'granted' OR e->>'evidence'<>'Synthetic release evidence' OR (e->>'valid_from')::timestamptz<>ts OR e->>'valid_until' IS NOT NULL OR (e->>'version')::int<>2 OR jsonb_array_length(e->'history')<>2 OR e->'history'->0->>'evidence'<>'Synthetic release evidence' OR e->'history'->0->>'kind' IS NOT NULL OR e->'history'->1->>'kind'<>'price_confirmation' OR e->>'price_source_hash'<>h1 OR e->>'price_evidence'<>'Synthetic price evidence' OR e->>'revoked_at' IS NOT NULL THEN RAISE EXCEPTION 'grant changed by price confirmation: %',e; END IF;
 -- idempotent retry (even with the old version) and no silent overwrite
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_price_hash',h1)),'Synthetic price evidence',ts,later,true,true);
 IF r->'results'->0->>'outcome'<>'unchanged' OR (r->'results'->0->>'version')::int<>2 THEN RAISE EXCEPTION 'retry not idempotent: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',2,'expected_price_hash',h1)),'Other synthetic price evidence',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'price_already_confirmed_differs' THEN RAISE EXCEPTION 'price confirmation overwritten: %',r; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text;
 IF (e->>'price_confirmed')::boolean IS NOT TRUE OR (e->>'export_price_expected')::boolean IS NOT TRUE OR e->>'price_confirmed_at' IS NULL OR (e->>'price_stale')::boolean OR (e->>'market_version')::int<>2 THEN RAISE EXCEPTION 'overview after wrong: %',e; END IF;
 -- revocation is never overwritten
 PERFORM public.ph_market_release_save(p3,'DE','blocked','Synthetic revoke reason',ts,later,1);
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',2,'expected_price_hash',h3)),'Synthetic price evidence',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'blocked_existing' THEN RAISE EXCEPTION 'revocation overwritten: %',r; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_read(p3)) x WHERE x->>'country_code'='DE';
 IF e->>'status'<>'blocked' OR (e->>'version')::int<>2 OR e->>'price_valid_from' IS NOT NULL THEN RAISE EXCEPTION 'blocked record changed: %',e; END IF;
 EXECUTE 'RESET ROLE';
 -- nothing made public, nothing written for skipped devices
 IF (SELECT price_public FROM public.ph_products WHERE id=p2) IS DISTINCT FROM pub2 OR EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:'||none_id::text||':DE') OR (SELECT value::jsonb->>'price_valid_from' FROM public.app_settings WHERE key='ph_market_release:'||p2::text||':DE') IS NOT NULL THEN RAISE EXCEPTION 'skipped device changed'; END IF;
 -- signed-export source: confirmed price verified, revoked excluded by status, gate unchanged by compliance
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF e->>'status'<>'granted' OR (e->>'gate_open')::boolean IS NOT TRUE OR (e->>'price_verified')::boolean IS NOT TRUE OR (e->>'price_public')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'snapshot price not verified: %',e; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p2::text AND x->>'country_code'='DE';
 IF (e->>'price_verified')::boolean IS TRUE OR e->>'price_valid_from' IS NOT NULL THEN RAISE EXCEPTION 'unconfirmed price exported: %',e; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p3::text AND x->>'country_code'='DE';
 IF e->>'status'<>'blocked' THEN RAISE EXCEPTION 'revoked release exportable: %',e; END IF;
 INSERT INTO public.ph_compliance(product_id,approval_status) VALUES(p1,'in_review');
 EXECUTE 'SET LOCAL ROLE authenticated';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text;
 IF e->>'compliance_status'<>'pending' OR (e->>'export_expected')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'pending compliance display/export wrong: %',e; END IF;
 EXECUTE 'RESET ROLE'; UPDATE public.ph_compliance SET approval_status='rejected' WHERE product_id=p1; EXECUTE 'SET LOCAL ROLE authenticated';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text;
 IF e->>'compliance_status'<>'not_approved' OR (e->>'export_expected')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'rejected compliance display/export wrong: %',e; END IF;
 EXECUTE 'RESET ROLE'; UPDATE public.ph_compliance SET approval_status='approved' WHERE product_id=p1; EXECUTE 'SET LOCAL ROLE authenticated';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text;
 IF e->>'compliance_status'<>'approved' THEN RAISE EXCEPTION 'approved compliance display wrong: %',e; END IF;
 EXECUTE 'RESET ROLE';
 -- a later price edit invalidates the confirmation; re-confirmation needs the new price fingerprint
 UPDATE public.ph_products SET price_countries=jsonb_set(jsonb_set(price_countries,'{de,vk_min_value}','120'),'{de,vk_max_value}','120') WHERE id=p1;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF (e->>'price_verified')::boolean IS TRUE THEN RAISE EXCEPTION 'edited price still verified'; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_bulk_overview()) x WHERE x->>'product_id'=p1::text;
 IF (e->>'price_stale')::boolean IS NOT TRUE OR (e->>'price_confirmed')::boolean OR (e->>'export_price_expected')::boolean THEN RAISE EXCEPTION 'stale price not shown: %',e; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',2,'expected_price_hash',h1)),'Synthetic price evidence 2',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'price_changed' THEN RAISE EXCEPTION 'old fingerprint accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_price_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',2,'expected_price_hash',e->>'price_hash')),'Synthetic price evidence 2',ts,later,true,true);
 IF r->'results'->0->>'outcome'<>'confirmed' OR (r->'results'->0->>'version')::int<>3 THEN RAISE EXCEPTION 're-confirmation failed: %',r; END IF;
 EXECUTE 'RESET ROLE';
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text)<>3 OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text AND details->>'kind'='price_confirmation')<>2 OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p2::text)<>1 THEN RAISE EXCEPTION 'per-device price audit wrong'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id='bulk-price:DE')<12 THEN RAISE EXCEPTION 'bulk price audit missing'; END IF;
 RAISE EXCEPTION 'ROLLBACK_OK market bulk price checks passed';
END $test$;
