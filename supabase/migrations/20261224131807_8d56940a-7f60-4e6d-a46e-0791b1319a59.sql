-- Additive only: richer read model for the DE bulk release dialog and a separate bulk confirmation of already stored public EUR prices.
-- No existing release, price, export gate, role or policy is changed.

CREATE OR REPLACE FUNCTION alix_security.ph_market_price_info(p jsonb, p_public boolean)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $function$
 SELECT jsonb_build_object(
  'present', coalesce(jsonb_typeof(p)='object',false),
  'currency', CASE WHEN jsonb_typeof(p)='object' THEN p->>'currency' END,
  'basis', CASE WHEN jsonb_typeof(p)='object' AND p->>'input_mode' IN ('net','gross') THEN p->>'input_mode' END,
  'vat_rate', CASE WHEN jsonb_typeof(p)='object' AND jsonb_typeof(p->'vat_rate')='number' THEN p->'vat_rate' END,
  'amount', CASE WHEN jsonb_typeof(p)='object' AND jsonb_typeof(p->'special_price')='number' THEN (CASE WHEN (p->>'special_price')::numeric>0 THEN p->'special_price' END)
                 WHEN jsonb_typeof(p)='object' AND (p->'special_price' IS NULL OR jsonb_typeof(p->'special_price')='null') AND p->>'vk_min_mode'='fixed' AND p->>'vk_max_mode'='fixed'
                      AND jsonb_typeof(p->'vk_min_value')='number' AND jsonb_typeof(p->'vk_max_value')='number' AND p->'vk_min_value'=p->'vk_max_value' THEN (CASE WHEN (p->>'vk_min_value')::numeric>0 THEN p->'vk_min_value' END) END,
  'country_public', coalesce(jsonb_typeof(p)='object' AND p->'public'='true'::jsonb,false),
  'global_public', p_public IS TRUE,
  'eligible', alix_security.ph_market_public_eur_price(p,p_public),
  'reason', CASE
     WHEN alix_security.ph_market_public_eur_price(p,p_public) THEN NULL
     WHEN p IS NULL OR jsonb_typeof(p)<>'object' THEN 'price_missing'
     WHEN p_public IS NOT TRUE THEN 'price_not_public_global'
     WHEN p->'public' IS DISTINCT FROM 'true'::jsonb THEN 'price_not_public_de'
     WHEN p->>'currency' IS DISTINCT FROM 'EUR' THEN 'price_currency_not_eur'
     WHEN p->>'input_mode' IS NULL OR p->>'input_mode' NOT IN ('net','gross') THEN 'price_basis_missing'
     WHEN jsonb_typeof(p->'vat_rate') IS DISTINCT FROM 'number' THEN 'price_vat_missing'
     WHEN (p->>'vat_rate')::numeric NOT BETWEEN 0 AND 100 THEN 'price_vat_missing'
     WHEN p->'special_price' IS NOT NULL AND jsonb_typeof(p->'special_price')<>'null' AND jsonb_typeof(p->'special_price')<>'number' THEN 'price_special_invalid'
     WHEN jsonb_typeof(p->'special_price')='number' THEN (CASE WHEN (p->>'special_price')::numeric>0 THEN 'price_variant_dependent' ELSE 'price_special_invalid' END)
     WHEN p->'promo_active'='true'::jsonb THEN 'price_promo_active'
     WHEN p->>'vk_min_mode' IS DISTINCT FROM 'fixed' OR p->>'vk_max_mode' IS DISTINCT FROM 'fixed' OR jsonb_typeof(p->'vk_min_value') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'vk_max_value') IS DISTINCT FROM 'number' OR p->'vk_min_value'<>p->'vk_max_value' THEN 'price_not_fixed'
     WHEN (p->>'vk_min_value')::numeric<=0 THEN 'price_not_fixed'
     ELSE 'price_variant_dependent' END);
$function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC' AS $function$ BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
   'product_id',x.id,'name',x.name,'alix_product_id',x.alix_product_id,'product_group',x.product_group,'master_status',x.status,
   'commerce_online',x.commerce_online,'compliance_present',coalesce((x.g->>'compliance_present')::boolean,false),'compliance_approved',coalesce((x.g->>'compliance_approved')::boolean,false),
   'images',x.images,'price_present',coalesce(x.price_countries ? 'de',false),'price_public_eur',coalesce((x.info->>'eligible')::boolean,false),
   'market_status',x.r->>'status','market_version',coalesce((x.r->>'version')::integer,0),'market_valid_from',x.r->>'valid_from','market_valid_until',x.r->>'valid_until',
   'price_confirmed',x.confirmed)
  || jsonb_build_object(
   'commerce_state',CASE WHEN x.commerce_online THEN 'on' WHEN x.commerce_hold THEN 'hold' ELSE 'off' END,
   'compliance_status',CASE WHEN x.compliance IS NULL THEN 'none' WHEN x.compliance='approved' THEN 'approved' WHEN x.compliance IN ('rejected','not_approved','declined') THEN 'not_approved' ELSE 'pending' END,
   'compliance_raw',x.compliance,
   'image_url',coalesce(nullif(trim(x.hero_image_url),''),x.first_image),'hero_present',coalesce(nullif(trim(x.hero_image_url),'') IS NOT NULL,false),
   'price',x.info,'price_hash',x.hash,
   'price_valid_from',x.r->>'price_valid_from','price_valid_until',x.r->>'price_valid_until',
   'price_confirmed_at',CASE WHEN x.r->>'price_valid_from' IS NOT NULL THEN coalesce(x.r->>'price_confirmed_at',x.r->>'updated_at') END,
   'price_stale',coalesce(x.r->>'price_valid_from' IS NOT NULL AND NOT x.confirmed,false),
   'market_updated_at',x.r->>'updated_at',
   'export_expected',x.active AND x.gate,
   'export_reason',CASE WHEN x.r IS NULL THEN 'no_release' WHEN x.r->>'status'='blocked' THEN 'blocked_existing' WHEN x.r->>'status'<>'granted' THEN 'market_draft'
      WHEN x.vf>now() THEN 'release_not_yet_valid' WHEN x.vu IS NOT NULL AND x.vu<=now() THEN 'release_expired'
      WHEN x.status IS DISTINCT FROM 'published' THEN 'master_not_published' WHEN NOT x.commerce_online THEN 'commerce_not_online' END,
   'export_price_expected',coalesce(x.active AND x.gate AND (x.info->>'eligible')::boolean AND x.confirmed AND x.pf IS NOT NULL AND x.pf>=x.vf AND x.pf<=now() AND (x.pu IS NULL OR now()<x.pu),false))
  ORDER BY x.name,x.id)
  FROM (
   SELECT p.id,p.name,p.alix_product_id,p.product_group,p.status,p.price_countries,p.hero_image_url,r.v r,g.v g,
    coalesce((g.v->>'commerce_online')::boolean,false) commerce_online,
    EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND c.hold IS TRUE) commerce_hold,
    (SELECT c.approval_status FROM public.ph_compliance c WHERE c.product_id=p.id ORDER BY (c.approval_status='approved'),c.id LIMIT 1) compliance,
    (SELECT count(*) FROM public.ph_media m WHERE m.product_id=p.id AND m.media_type='image') images,
    (SELECT m.url FROM public.ph_media m WHERE m.product_id=p.id AND m.media_type='image' AND coalesce(m.url,'')<>'' ORDER BY m.is_primary DESC NULLS LAST,m.sort_order NULLS LAST,m.id LIMIT 1) first_image,
    alix_security.ph_market_price_info(p.price_countries->'de',p.price_public) info,
    h.v hash,
    coalesce(r.v->>'price_source_hash'=h.v,false) confirmed,
    (r.v->>'valid_from')::timestamptz vf,(r.v->>'valid_until')::timestamptz vu,(r.v->>'price_valid_from')::timestamptz pf,(r.v->>'price_valid_until')::timestamptz pu,
    coalesce(r.v->>'status'='granted' AND (r.v->>'valid_from')::timestamptz<=now() AND ((r.v->>'valid_until')::timestamptz IS NULL OR now()<(r.v->>'valid_until')::timestamptz),false) active,
    coalesce(p.status='published' AND (g.v->>'commerce_online')::boolean,false) gate
   FROM public.ph_products p
   LEFT JOIN LATERAL (SELECT s.value::jsonb v FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') r ON true
   CROSS JOIN LATERAL (SELECT alix_security.ph_market_gates(p.id) v) g
   CROSS JOIN LATERAL (SELECT encode(sha256(convert_to(coalesce(p.price_countries->'de','null'::jsonb)::text,'UTF8')),'hex') v) h
   WHERE p.status IS DISTINCT FROM 'archived') x),'[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_price_de(p_items jsonb, p_price_evidence text, p_price_valid_from timestamptz, p_price_valid_until timestamptz, p_confirmed boolean, p_transfer_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC' AS $function$
DECLARE item jsonb; pid uuid; expected integer; seen_hash text; pev text; k text; previous jsonb; next_record jsonb; de jsonb; is_public boolean; found_product boolean; hash text; info jsonb; n integer; outcome text; reason text; ver integer; rel_from timestamptz; rel_until timestamptz; results jsonb:='[]'::jsonb;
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
   IF previous IS NULL THEN outcome:='skipped'; reason:='no_release';
   ELSIF previous->>'status'='blocked' THEN outcome:='skipped'; reason:='blocked_existing';
   ELSIF previous->>'status' IS DISTINCT FROM 'granted' THEN outcome:='skipped'; reason:='not_granted';
   ELSIF rel_until IS NOT NULL AND rel_until<=now() THEN outcome:='skipped'; reason:='release_expired';
   ELSIF ver IS DISTINCT FROM expected THEN RAISE EXCEPTION 'version_conflict';
   ELSIF (info->>'eligible')::boolean IS NOT TRUE THEN outcome:='skipped'; reason:=coalesce(info->>'reason','price_not_exportable');
   ELSIF seen_hash<>hash THEN RAISE EXCEPTION 'price_changed';
   ELSIF length(pev)<10 OR length(pev)>4000 THEN RAISE EXCEPTION 'price_evidence_missing';
   ELSIF p_price_valid_from<rel_from THEN RAISE EXCEPTION 'price_before_release';
   ELSIF rel_until IS NOT NULL AND (p_price_valid_until IS NULL OR p_price_valid_until>rel_until) THEN RAISE EXCEPTION 'price_exceeds_release';
   ELSIF previous->>'price_valid_from' IS NOT NULL AND previous->>'price_source_hash'=hash THEN
    IF (previous->>'price_valid_from')::timestamptz=p_price_valid_from AND (previous->>'price_valid_until')::timestamptz IS NOT DISTINCT FROM p_price_valid_until AND previous->>'price_evidence'=pev
    THEN outcome:='unchanged'; ELSE outcome:='skipped'; reason:='price_already_confirmed_differs'; END IF;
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

CREATE OR REPLACE FUNCTION public.ph_market_release_bulk_price_de(p_items jsonb, p_price_evidence text, p_price_valid_from timestamptz, p_price_valid_until timestamptz, p_confirmed boolean, p_transfer_confirmed boolean)
RETURNS jsonb LANGUAGE sql SET search_path TO 'public' AS $function$ SELECT alix_security.ph_market_bulk_price_de(p_items,p_price_evidence,p_price_valid_from,p_price_valid_until,p_confirmed,p_transfer_confirmed); $function$;

REVOKE ALL ON FUNCTION alix_security.ph_market_price_info(jsonb,boolean),alix_security.ph_market_bulk_price_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),public.ph_market_release_bulk_price_de(jsonb,text,timestamptz,timestamptz,boolean,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION alix_security.ph_market_price_info(jsonb,boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_price_info(jsonb,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_bulk_price_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),public.ph_market_release_bulk_price_de(jsonb,text,timestamptz,timestamptz,boolean,boolean) TO authenticated,service_role;