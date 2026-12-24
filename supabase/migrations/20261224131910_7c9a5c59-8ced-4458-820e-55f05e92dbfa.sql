CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_price_de(p_items jsonb, p_price_evidence text, p_price_valid_from timestamptz, p_price_valid_until timestamptz, p_confirmed boolean, p_transfer_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC' AS $function$
DECLARE item jsonb; pid uuid; expected integer; seen_hash text; pev text; k text; previous jsonb; next_record jsonb; de jsonb; is_public boolean; found_product boolean; hash text; info jsonb; n integer; outcome text; reason text; ver integer; rel_from timestamptz; rel_until timestamptz; current_price boolean; results jsonb:='[]'::jsonb;
BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF p_confirmed IS NOT TRUE OR p_transfer_confirmed IS NOT TRUE THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'invalid_items'; END IF;
 n:=jsonb_array_length(p_items);
 IF n<1 OR n>500 THEN RAISE EXCEPTION 'invalid_item_count'; END IF;
 IF (SELECT count(DISTINCT lower(e->>'product_id')) FROM jsonb_array_elements(p_items) e)<>n THEN RAISE EXCEPTION 'duplicate_items'; END IF;
 IF p_price_valid_from IS NULL OR NOT isfinite(p_price_valid_from) OR (p_price_valid_until IS NOT NULL AND (NOT isfinite(p_price_valid_until) OR p_price_valid_until<=p_price_valid_from)) OR length(coalesce(p_price_evidence,''))>4000 THEN RAISE EXCEPTION 'invalid_price_attestation'; END IF;
 FOR item IN SELECT e FROM jsonb_array_elements(p_items) e LOOP
  outcome:='failed'; reason:=NULL; pid:=NULL; previous:=NULL; ver:=NULL; found_product:=NULL;
  BEGIN
   IF jsonb_typeof(item)<>'object' THEN RAISE EXCEPTION 'invalid_item'; END IF;
   pid:=(item->>'product_id')::uuid; expected:=(item->>'expected_version')::integer; seen_hash:=item->>'expected_price_hash';
   IF pid IS NULL OR expected IS NULL OR seen_hash IS NULL THEN RAISE EXCEPTION 'invalid_item'; END IF;
   pev:=coalesce(nullif(trim(item->>'price_evidence'),''),trim(coalesce(p_price_evidence,'')));
   k:='ph_market_release:'||pid::text||':DE'; PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
   SELECT true,p.price_countries->'de',p.price_public INTO found_product,de,is_public FROM public.ph_products p WHERE p.id=pid FOR SHARE;
   IF found_product IS NOT TRUE THEN RAISE EXCEPTION 'product_not_found'; END IF;
   SELECT s.value::jsonb INTO previous FROM public.app_settings s WHERE s.key=k FOR UPDATE;
   ver:=(previous->>'version')::integer; rel_from:=(previous->>'valid_from')::timestamptz; rel_until:=(previous->>'valid_until')::timestamptz;
   hash:=encode(sha256(convert_to(coalesce(de,'null'::jsonb)::text,'UTF8')),'hex');
   info:=alix_security.ph_market_price_info(de,is_public);
   current_price:=coalesce(previous->>'price_valid_from' IS NOT NULL AND previous->>'price_source_hash'=hash,false);
   IF previous IS NULL THEN outcome:='skipped'; reason:='no_release';
   ELSIF previous->>'status'='blocked' THEN outcome:='skipped'; reason:='blocked_existing';
   ELSIF previous->>'status' IS DISTINCT FROM 'granted' THEN outcome:='skipped'; reason:='not_granted';
   ELSIF rel_until IS NOT NULL AND rel_until<=now() THEN outcome:='skipped'; reason:='release_expired';
   ELSIF (info->>'eligible')::boolean IS NOT TRUE THEN outcome:='skipped'; reason:=coalesce(info->>'reason','price_not_exportable');
   -- Idempotent retry: an identical current confirmation is reported unchanged, independent of the version the client saw.
   ELSIF current_price AND (previous->>'price_valid_from')::timestamptz=p_price_valid_from AND (previous->>'price_valid_until')::timestamptz IS NOT DISTINCT FROM p_price_valid_until AND previous->>'price_evidence'=pev THEN outcome:='unchanged';
   ELSIF ver IS DISTINCT FROM expected THEN RAISE EXCEPTION 'version_conflict';
   ELSIF seen_hash<>hash THEN RAISE EXCEPTION 'price_changed';
   ELSIF length(pev)<10 OR length(pev)>4000 THEN RAISE EXCEPTION 'price_evidence_missing';
   ELSIF p_price_valid_from<rel_from THEN RAISE EXCEPTION 'price_before_release';
   ELSIF rel_until IS NOT NULL AND (p_price_valid_until IS NULL OR p_price_valid_until>rel_until) THEN RAISE EXCEPTION 'price_exceeds_release';
   ELSIF current_price THEN outcome:='skipped'; reason:='price_already_confirmed_differs';
   ELSE
    -- Only the price attestation fields change; status, release evidence and release validity stay exactly as granted.
    next_record:=previous||jsonb_build_object('price_valid_from',p_price_valid_from,'price_valid_until',p_price_valid_until,'price_evidence',pev,'price_source_hash',hash,
      'price_confirmed_at',now(),'price_confirmed_by',auth.uid(),'version',ver+1,'updated_at',now(),'updated_by',auth.uid(),
      'history',coalesce(previous->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('version',ver+1,'status',previous->>'status','kind','price_confirmation','at',now(),'by',auth.uid(),'evidence',pev,'valid_from',p_price_valid_from,'valid_until',p_price_valid_until)));
    UPDATE public.app_settings SET value=next_record::text,updated_at=now(),updated_by=auth.uid() WHERE key=k;
    INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub',pid::text,jsonb_build_object('country_code','DE','kind','price_confirmation','before',previous,'after',next_record));
    outcome:='confirmed'; ver:=ver+1;
   END IF;
  EXCEPTION WHEN OTHERS THEN outcome:='failed'; reason:=left(SQLERRM,200);
  END;
  results:=results||jsonb_build_array(jsonb_build_object('product_id',coalesce(pid::text,item->>'product_id'),'outcome',outcome,'reason',reason,'version',ver));
 END LOOP;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub','bulk-price:DE',jsonb_build_object('bulk',true,'kind','price_confirmation','country_code','DE','requested',n,'price_valid_from',p_price_valid_from,'price_valid_until',p_price_valid_until,'results',results));
 RETURN jsonb_build_object('country_code','DE','requested',n,
  'confirmed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='confirmed'),
  'unchanged',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='unchanged'),
  'skipped',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='skipped'),
  'failed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='failed'),
  'results',results);
END $function$;