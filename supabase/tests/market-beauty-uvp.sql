-- UVP-Anzeige Beauty Shop Deutschland: authorisation, confirmations, version/fingerprint checks, validity inside the release,
-- exclusion precedence, idempotent retry, audit, untouched releases/prices/public flags, and the signed-export source.
-- Rollback-only: fixtures (status, synthetic UVP, grants) exist only inside this transaction; the block always ends with RAISE.
-- Expected outcome: ERROR "ROLLBACK_OK market beauty uvp checks passed". Any other message is a failed check.
DO $test$ DECLARE sa uuid; p1 uuid; p2 uuid; p3 uuid; none_id uuid; r jsonb; e jsonb; h1 text; h3 text; before_rel jsonb; k1 text; sw text:='ph_market_release:beauty-uvp-export'; ts timestamptz:=date_trunc('second',now())-interval '1 hour'; later timestamptz:=date_trunc('second',now())+interval '30 days'; ghost text:='00000000-0000-4000-8000-000000000099';
 price jsonb:='{"public":false,"currency":"EUR","input_mode":"net","vat_rate":19,"uvp":18900,"vk_min_mode":"percent","vk_min_value":10,"vk_max_mode":"fixed","vk_max_value":null,"promo_active":false,"promo_name":"intern"}';
BEGIN
 SELECT p.id INTO sa FROM public.user_profiles p JOIN public.user_roles ur ON ur.user_id=p.id JOIN public.roles ro ON ro.id=ur.role_id JOIN public.user_tenant_access a ON a.user_id=p.id JOIN public.tenants t ON t.id=a.tenant_id WHERE ro.name='Super Admin' AND p.is_active IS TRUE AND p.account_status='active' AND p.invitation_status='accepted' AND p.password_reset_required IS FALSE AND t.code='DE' AND t.is_active IS TRUE LIMIT 1;
 IF sa IS NULL THEN RAISE EXCEPTION 'no_fixture_identity'; END IF;
 -- UVP information: only the stored UVP with EUR, basis and VAT; never a selling or minimum price
 e:=alix_security.ph_market_uvp_info(price);
 IF (e->>'eligible')::boolean IS NOT TRUE OR (e->>'amount')::numeric<>18900 OR e->>'basis'<>'net' OR (e->>'vat_rate')::numeric<>19 OR e->>'reason' IS NOT NULL OR (e->>'tiered')::boolean
  OR alix_security.ph_market_uvp_info(NULL)->>'reason'<>'uvp_missing' OR alix_security.ph_market_uvp_info(price-'uvp')->>'reason'<>'uvp_missing' OR alix_security.ph_market_uvp_info(price||'{"uvp":"18900"}')->>'reason'<>'uvp_missing'
  OR alix_security.ph_market_uvp_info(price||'{"uvp":0}')->>'reason'<>'uvp_amount_invalid' OR alix_security.ph_market_uvp_info(price||'{"uvp":1.005}')->>'reason'<>'uvp_amount_invalid'
  OR alix_security.ph_market_uvp_info(price||'{"currency":"CHF"}')->>'reason'<>'uvp_currency_not_eur' OR alix_security.ph_market_uvp_info(price-'input_mode')->>'reason'<>'uvp_basis_missing'
  OR alix_security.ph_market_uvp_info(price-'vat_rate')->>'reason'<>'uvp_vat_missing' OR alix_security.ph_market_uvp_info(price||'{"special_price":2999}')->>'reason'<>'uvp_special_price_active'
  OR alix_security.ph_market_uvp_info(price||'{"promo_active":true}')->>'reason'<>'uvp_promo_active'
  OR (alix_security.ph_market_uvp_info(price||'{"power_tiers":{"a":{"enabled":true,"value":22900}}}')->>'tiered')::boolean IS NOT TRUE
  OR alix_security.ph_market_uvp_info(price)->>'hash'<>alix_security.ph_market_uvp_info(price||'{"vk_min_value":55,"rent_active":true}')->>'hash'
  OR alix_security.ph_market_uvp_info(price)->>'hash'=alix_security.ph_market_uvp_info(price||'{"uvp":19900}')->>'hash' THEN RAISE EXCEPTION 'uvp info mismatch: %',e; END IF;
 SELECT (array_agg(id))[1],(array_agg(id))[2],(array_agg(id))[3],(array_agg(id))[4] INTO p1,p2,p3,none_id FROM (SELECT p.id FROM public.ph_products p WHERE p.status IS DISTINCT FROM 'archived' AND p.price_public IS NOT TRUE AND NOT EXISTS(SELECT 1 FROM public.app_settings s WHERE s.key LIKE 'ph_market_release:'||p.id::text||':%' OR s.key='ph_market_release:beauty-uvp:'||p.id::text||':DE') AND (alix_security.ph_market_gates(p.id)->>'commerce_online')::boolean ORDER BY p.id LIMIT 4) q;
 IF none_id IS NULL THEN RAISE EXCEPTION 'no_fixture_products'; END IF;
 k1:='ph_market_release:beauty-uvp:'||p1::text||':DE';
 DELETE FROM public.app_settings WHERE key=sw; -- fixture only: the roll-out switch starts off inside this rolled-back transaction
 UPDATE public.ph_products SET status='published' WHERE id IN (p1,p2,p3,none_id) AND status<>'published';
 UPDATE public.ph_products SET price_countries=coalesce(price_countries,'{}'::jsonb)||jsonb_build_object('de',price) WHERE id IN (p1,p3,none_id);
 UPDATE public.ph_products SET price_countries=coalesce(price_countries,'{}'::jsonb)-'de' WHERE id=p2;
 -- unknown identity
 PERFORM set_config('request.jwt.claims','{"sub":"'||ghost||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',ghost,true); EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN PERFORM public.ph_market_release_uvp_overview(); RAISE EXCEPTION 'overview allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash','x')),'Synthetic UVP evidence',ts,NULL,true,true); RAISE EXCEPTION 'uvp bulk allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'exclude','Synthetic exclusion reason',0,true); RAISE EXCEPTION 'uvp set allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_export_state(); RAISE EXCEPTION 'switch state allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_export_set(true,'Synthetic switch reason',0,true); RAISE EXCEPTION 'switch allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 BEGIN PERFORM alix_security.ph_market_uvp_export_enabled(); RAISE EXCEPTION 'switch reader accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM alix_security.ph_market_uvp_info(price); RAISE EXCEPTION 'uvp info accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.ph_market_release_snapshot(); RAISE EXCEPTION 'snapshot accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims','{"sub":"'||sa::text||'","role":"authenticated"}',true); PERFORM set_config('request.jwt.claim.sub',sa::text,true); EXECUTE 'SET LOCAL ROLE authenticated';
 r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0),jsonb_build_object('product_id',p2,'expected_version',0)),'Synthetic release evidence',ts,NULL,true);
 IF (r->>'granted')::int<>2 THEN RAISE EXCEPTION 'fixture grant failed: %',r; END IF;
 r:=public.ph_market_release_bulk_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',0)),'Synthetic release evidence',ts,later,true);
 IF (r->>'granted')::int<>1 THEN RAISE EXCEPTION 'fixture grant 3 failed: %',r; END IF;
 SELECT x INTO before_rel FROM jsonb_array_elements(public.ph_market_release_read(p1)) x WHERE x->>'country_code'='DE';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_uvp_overview()) x WHERE x->>'product_id'=p1::text; h1:=e->>'uvp_hash';
 IF (e->'uvp'->>'eligible')::boolean IS NOT TRUE OR (e->'uvp'->>'amount')::numeric<>18900 OR e->>'uvp_status' IS NOT NULL OR (e->>'uvp_version')::int<>0 OR (e->>'uvp_export_expected')::boolean OR (e->>'beauty_excluded')::boolean OR (e->>'release_active')::boolean IS NOT TRUE OR e::text ~ 'vk_min|promo_name|evidence' THEN RAISE EXCEPTION 'overview before wrong: %',e; END IF;
 SELECT x->>'uvp_hash' INTO h3 FROM jsonb_array_elements(public.ph_market_release_uvp_overview()) x WHERE x->>'product_id'=p3::text;
 -- request validation
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts,NULL,false,true); RAISE EXCEPTION 'unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts,NULL,true,false); RAISE EXCEPTION 'display unconfirmed accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de('[]','Synthetic UVP evidence',ts,NULL,true,true); RAISE EXCEPTION 'empty accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_item_count' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1),jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts,NULL,true,true); RAISE EXCEPTION 'duplicates accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'duplicate_items' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',NULL,NULL,true,true); RAISE EXCEPTION 'missing validity accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_uvp_attestation' THEN RAISE; END IF; END;
 -- unreleased devices, devices without UVP and unknown devices are never written
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',none_id,'expected_version',0,'expected_uvp_hash','x'),jsonb_build_object('product_id',p2,'expected_version',0,'expected_uvp_hash','x'),jsonb_build_object('product_id',ghost,'expected_version',0,'expected_uvp_hash','x')),'Synthetic UVP evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'no_release' OR r->'results'->1->>'reason'<>'uvp_missing' OR r->'results'->2->>'reason'<>'product_not_found' OR (r->>'confirmed')::int<>0 THEN RAISE EXCEPTION 'skip result wrong: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash','stale')),'Synthetic UVP evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'uvp_changed' THEN RAISE EXCEPTION 'changed uvp accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',7,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'version_conflict' THEN RAISE EXCEPTION 'version conflict missed: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'short',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'uvp_evidence_missing' THEN RAISE EXCEPTION 'missing evidence accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts-interval '1 day',NULL,true,true);
 IF r->'results'->0->>'reason'<>'uvp_before_release' THEN RAISE EXCEPTION 'early uvp accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',0,'expected_uvp_hash',h3)),'Synthetic UVP evidence',ts,NULL,true,true);
 IF r->'results'->0->>'reason'<>'uvp_exceeds_release' THEN RAISE EXCEPTION 'unbounded uvp accepted: %',r; END IF;
 -- partial success: one confirmed, one conflict
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1),jsonb_build_object('product_id',p3,'expected_version',9,'expected_uvp_hash',h3)),'Synthetic UVP evidence',ts,later,true,true);
 IF (r->>'confirmed')::int<>1 OR (r->>'failed')::int<>1 OR r->'results'->0->>'outcome'<>'confirmed' OR (r->'results'->0->>'version')::int<>1 THEN RAISE EXCEPTION 'partial uvp result wrong: %',r; END IF;
 -- the release itself, the price and every public flag stay exactly as they were
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_read(p1)) x WHERE x->>'country_code'='DE';
 IF e IS DISTINCT FROM before_rel OR jsonb_array_length(public.ph_market_release_read(p1))<>1 THEN RAISE EXCEPTION 'release changed by uvp confirmation: %',e; END IF;
 -- idempotent retry and no silent overwrite
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',0,'expected_uvp_hash',h1)),'Synthetic UVP evidence',ts,later,true,true);
 IF r->'results'->0->>'outcome'<>'unchanged' OR (r->'results'->0->>'version')::int<>1 THEN RAISE EXCEPTION 'retry not idempotent: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_uvp_hash',h1)),'Other synthetic UVP evidence',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'uvp_already_confirmed_differs' THEN RAISE EXCEPTION 'uvp confirmation overwritten: %',r; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_uvp_overview()) x WHERE x->>'product_id'=p1::text;
 IF (e->>'uvp_current')::boolean IS NOT TRUE OR (e->>'uvp_export_expected')::boolean IS NOT TRUE OR e->>'uvp_status'<>'confirmed' OR (e->>'uvp_stale')::boolean OR (e->>'uvp_version')::int<>1 THEN RAISE EXCEPTION 'overview after wrong: %',e; END IF;
 -- direct writes to the reserved record stay impossible, even for the authorised person
 BEGIN UPDATE public.app_settings SET value='{}' WHERE key=k1; EXCEPTION WHEN OTHERS THEN NULL; END;
 BEGIN INSERT INTO public.app_settings(key,value) VALUES('ph_market_release:beauty-uvp:'||none_id::text||':DE','{"status":"confirmed"}'); EXCEPTION WHEN OTHERS THEN NULL; END;
 EXECUTE 'RESET ROLE';
 IF (SELECT value::jsonb->>'status' FROM public.app_settings WHERE key=k1) IS DISTINCT FROM 'confirmed' OR EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:beauty-uvp:'||none_id::text||':DE') THEN RAISE EXCEPTION 'direct write possible'; END IF;
 IF (SELECT price_public FROM public.ph_products WHERE id=p1) IS TRUE OR (SELECT price_countries->'de' FROM public.ph_products WHERE id=p1) IS DISTINCT FROM price OR EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:beauty-uvp:'||p2::text||':DE') THEN RAISE EXCEPTION 'price, flag or skipped device changed'; END IF;
 -- signed-export source: one release row per device, attested UVP source only, no selling/minimum price in the UVP group, fixed price still closed
 -- roll-out switch off (default): the export source carries no Beauty field at all, even for a confirmed UVP
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF e ? 'uvp_status' OR e ? 'uvp_country' OR e ? 'uvp_verified' THEN RAISE EXCEPTION 'beauty fields exported while switched off: %',e; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF (public.ph_market_release_uvp_export_state()->>'enabled')::boolean OR (public.ph_market_release_uvp_export_state()->>'version')::int<>0 THEN RAISE EXCEPTION 'switch not off by default'; END IF;
 BEGIN PERFORM public.ph_market_release_uvp_export_set(true,'Synthetic switch reason',0,false); RAISE EXCEPTION 'unconfirmed switch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_export_set(true,'short',0,true); RAISE EXCEPTION 'unreasoned switch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'uvp_evidence_missing' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_export_set(true,'Synthetic switch reason',5,true); RAISE EXCEPTION 'stale switch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'version_conflict' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_export_set(false,'Synthetic switch reason',0,true); RAISE EXCEPTION 'no-op switch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'export_switch_unchanged' THEN RAISE; END IF; END;
 r:=public.ph_market_release_uvp_export_set(true,'Synthetic switch reason',0,true);
 IF (r->>'enabled')::boolean IS NOT TRUE OR (r->>'version')::int<>1 OR (public.ph_market_release_uvp_export_state()->>'enabled')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'switch on failed: %',r; END IF;
 EXECUTE 'RESET ROLE';
 IF (SELECT count(*) FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text)<>1 THEN RAISE EXCEPTION 'auxiliary record read as release'; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF e->>'uvp_status'<>'confirmed' OR (e->>'uvp_verified')::boolean IS NOT TRUE OR (e->'uvp_country'->>'uvp')::numeric<>18900 OR (SELECT count(*) FROM jsonb_object_keys(e->'uvp_country'))<>6 OR (e->'uvp_country')::text ~ 'vk_|promo_name|public' OR (e->>'price_verified')::boolean IS TRUE OR (e->>'price_public')::boolean IS TRUE OR e->>'status'<>'granted' THEN RAISE EXCEPTION 'snapshot uvp wrong: %',e; END IF;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p2::text AND x->>'country_code'='DE';
 IF e ? 'uvp_status' OR e ? 'uvp_country' THEN RAISE EXCEPTION 'unattested device carries uvp: %',e; END IF;
 -- a later UVP edit invalidates the confirmation; re-confirmation needs the new fingerprint
 UPDATE public.ph_products SET price_countries=jsonb_set(price_countries,'{de,uvp}','19900') WHERE id=p1;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF (e->>'uvp_verified')::boolean IS TRUE THEN RAISE EXCEPTION 'edited uvp still verified'; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_uvp_overview()) x WHERE x->>'product_id'=p1::text;
 IF (e->>'uvp_stale')::boolean IS NOT TRUE OR (e->>'uvp_current')::boolean OR (e->>'uvp_export_expected')::boolean THEN RAISE EXCEPTION 'stale uvp not shown: %',e; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_uvp_hash',h1)),'Synthetic UVP evidence 2',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'uvp_changed' THEN RAISE EXCEPTION 'old fingerprint accepted: %',r; END IF;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',1,'expected_uvp_hash',e->>'uvp_hash')),'Synthetic UVP evidence 2',ts,later,true,true);
 IF r->'results'->0->>'outcome'<>'confirmed' OR (r->'results'->0->>'version')::int<>2 THEN RAISE EXCEPTION 're-confirmation failed: %',r; END IF;
 -- explicit Beauty exclusion: confirmed, reasoned, versioned; it wins over any confirmation and is lifted only explicitly
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'exclude','Synthetic exclusion reason',2,false); RAISE EXCEPTION 'unconfirmed exclusion'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'confirmation_required' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'exclude','short',2,true); RAISE EXCEPTION 'unreasoned exclusion'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'uvp_evidence_missing' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'exclude','Synthetic exclusion reason',1,true); RAISE EXCEPTION 'stale exclusion'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'version_conflict' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'delete','Synthetic exclusion reason',2,true); RAISE EXCEPTION 'unknown action'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_uvp_action' THEN RAISE; END IF; END;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p2,'clear','Synthetic exclusion reason',0,true); RAISE EXCEPTION 'cleared nothing'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'nothing_to_clear' THEN RAISE; END IF; END;
 r:=public.ph_market_release_uvp_set_de(p1,'exclude','Synthetic exclusion reason',2,true);
 IF r->>'status'<>'excluded' OR (r->>'version')::int<>3 THEN RAISE EXCEPTION 'exclusion wrong: %',r; END IF;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'exclude','Synthetic exclusion reason',3,true); RAISE EXCEPTION 'double exclusion'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'already_excluded' THEN RAISE; END IF; END;
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_uvp_overview()) x WHERE x->>'product_id'=p1::text;
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p1,'expected_version',3,'expected_uvp_hash',e->>'uvp_hash')),'Synthetic UVP evidence 3',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'beauty_excluded' OR (e->>'beauty_excluded')::boolean IS NOT TRUE OR (e->>'uvp_export_expected')::boolean THEN RAISE EXCEPTION 'exclusion bypassed: % %',r,e; END IF;
 r:=public.ph_market_release_uvp_set_de(none_id,'exclude','Synthetic exclusion reason',0,true);
 IF r->>'status'<>'excluded' THEN RAISE EXCEPTION 'exclusion without release failed: %',r; END IF;
 EXECUTE 'RESET ROLE';
 SELECT x INTO e FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x->>'product_id'=p1::text AND x->>'country_code'='DE';
 IF e->>'uvp_status'<>'excluded' OR (e->>'uvp_verified')::boolean IS TRUE OR e->>'status'<>'granted' THEN RAISE EXCEPTION 'snapshot exclusion wrong: %',e; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 r:=public.ph_market_release_uvp_set_de(p1,'clear','Synthetic clearing reason',3,true);
 IF r->>'status'<>'revoked' OR (r->>'version')::int<>4 THEN RAISE EXCEPTION 'clear wrong: %',r; END IF;
 BEGIN PERFORM public.ph_market_release_uvp_set_de(p1,'clear','Synthetic clearing reason',4,true); RAISE EXCEPTION 'double clear'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'nothing_to_clear' THEN RAISE; END IF; END;
 -- a revoked release is never touched and never receives a UVP
 PERFORM public.ph_market_release_save(p3,'DE','blocked','Synthetic revoke reason',ts,later,1);
 r:=public.ph_market_release_bulk_uvp_de(jsonb_build_array(jsonb_build_object('product_id',p3,'expected_version',0,'expected_uvp_hash',h3)),'Synthetic UVP evidence',ts,later,true,true);
 IF r->'results'->0->>'reason'<>'blocked_existing' THEN RAISE EXCEPTION 'revocation ignored: %',r; END IF;
 -- switching the roll-out off again removes every Beauty field from the export source
 PERFORM public.ph_market_release_uvp_set_de(none_id,'clear','Synthetic clearing reason',1,true);
 PERFORM public.ph_market_release_uvp_export_set(false,'Synthetic switch reason',1,true);
 EXECUTE 'RESET ROLE';
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(public.ph_market_release_snapshot()->'releases') x WHERE x ? 'uvp_status' OR x ? 'uvp_country') THEN RAISE EXCEPTION 'beauty fields exported after switch-off'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id='beauty-uvp-export' AND details->>'kind'='beauty_uvp_export_switch')<>2 THEN RAISE EXCEPTION 'switch audit wrong'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_settings WHERE key='ph_market_release:beauty-uvp:'||p3::text||':DE') THEN RAISE EXCEPTION 'revoked release received uvp'; END IF;
 SELECT value::jsonb INTO e FROM public.app_settings WHERE key=k1;
 IF jsonb_array_length(e->'history')<>4 OR e->>'status'<>'revoked' OR e->>'uvp_source_hash' IS NOT NULL OR e->'history'->0->>'status'<>'confirmed' OR e->'history'->2->>'status'<>'excluded' THEN RAISE EXCEPTION 'history wrong: %',e; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text AND details->>'kind'='beauty_uvp_confirmation')<>2 OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text AND details->>'kind'='beauty_uvp_exclude')<>1
  OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p1::text AND details->>'kind'='beauty_uvp_clear')<>1 OR (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id=p2::text AND details->>'kind' LIKE 'beauty_uvp%')<>0 THEN RAISE EXCEPTION 'per-device uvp audit wrong'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='ph_market_release' AND record_id='bulk-uvp:DE')<12 THEN RAISE EXCEPTION 'bulk uvp audit missing'; END IF;
 RAISE EXCEPTION 'ROLLBACK_OK market beauty uvp checks passed';
END $test$;
