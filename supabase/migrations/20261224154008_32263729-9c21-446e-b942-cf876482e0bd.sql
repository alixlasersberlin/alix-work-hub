-- Beauty-DE display UVP attestation: additive, separate from releases and from the fixed-price attestation.
-- Records live under the already guarded reserved prefix: ph_market_release:beauty-uvp:<product uuid>:DE

CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_info(p jsonb)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
 WITH v AS (SELECT
   coalesce(jsonb_typeof(p)='object',false) obj,
   CASE WHEN jsonb_typeof(p)='object' AND jsonb_typeof(p->'uvp')='number' THEN (p->>'uvp')::numeric END amount,
   CASE WHEN jsonb_typeof(p)='object' AND jsonb_typeof(p->'vat_rate')='number' THEN (p->>'vat_rate')::numeric END vat,
   CASE WHEN jsonb_typeof(p)='object' THEN p->>'currency' END cur,
   CASE WHEN jsonb_typeof(p)='object' AND p->>'input_mode' IN ('net','gross') THEN p->>'input_mode' END basis,
   coalesce(jsonb_typeof(p)='object' AND p->'special_price' IS NOT NULL AND jsonb_typeof(p->'special_price')<>'null',false) special,
   coalesce(jsonb_typeof(p)='object' AND p->'promo_active'='true'::jsonb,false) promo),
 r AS (SELECT v.*, CASE
     WHEN NOT obj OR amount IS NULL THEN 'uvp_missing'
     WHEN amount<=0 OR amount>90000000000 OR amount*100<>round(amount*100) THEN 'uvp_amount_invalid'
     WHEN cur IS DISTINCT FROM 'EUR' THEN 'uvp_currency_not_eur'
     WHEN basis IS NULL THEN 'uvp_basis_missing'
     WHEN vat IS NULL OR vat NOT BETWEEN 0 AND 100 THEN 'uvp_vat_missing'
     WHEN special THEN 'uvp_special_price_active'
     WHEN promo THEN 'uvp_promo_active' END reason FROM v)
 SELECT jsonb_build_object('present',r.amount IS NOT NULL,'amount',r.amount,'currency',r.cur,'basis',r.basis,'vat_rate',r.vat,
   'tiered',coalesce(r.obj AND jsonb_typeof(p->'power_tiers')='object' AND EXISTS(SELECT 1 FROM jsonb_each(p->'power_tiers') t WHERE jsonb_typeof(t.value)='object' AND t.value->'enabled' IS DISTINCT FROM 'false'::jsonb AND jsonb_typeof(t.value->'value')='number' AND (t.value->>'value')::numeric<>0 AND (t.value->>'value')::numeric IS DISTINCT FROM r.amount),false),
   'eligible',r.reason IS NULL,'reason',r.reason,
   'hash',encode(sha256(convert_to(jsonb_build_object('uvp',p->'uvp','currency',p->'currency','input_mode',p->'input_mode','vat_rate',p->'vat_rate','special_price',p->'special_price','promo_active',p->'promo_active')::text,'UTF8')),'hex')) FROM r;
$function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_overview()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC'
AS $function$ BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'product_id',x.id,'name',x.name,'sku',x.sku,'slug',x.slug,'alix_product_id',x.alix_product_id,'product_group',x.product_group,'master_status',x.status,
    'image_url',nullif(trim(coalesce(x.hero_image_url,'')),''),'commerce_online',x.commerce_online,'beauty_channel',x.beauty_channel,
    'market_status',x.r->>'status','market_valid_from',x.r->>'valid_from','market_valid_until',x.r->>'valid_until','release_active',x.active,'gate_open',x.gate,
    'uvp',x.info,'uvp_hash',x.info->>'hash','uvp_status',x.u->>'status','uvp_version',coalesce((x.u->>'version')::integer,0),
    'uvp_valid_from',x.u->>'valid_from','uvp_valid_until',x.u->>'valid_until','uvp_confirmed_at',x.u->>'confirmed_at','uvp_note',CASE WHEN x.u->>'status' IN ('excluded','revoked') THEN x.u->>'evidence' END,
    'uvp_current',x.current,'uvp_stale',coalesce(x.u->>'status'='confirmed' AND NOT x.current,false),'beauty_excluded',coalesce(x.u->>'status'='excluded',false),
    'uvp_export_expected',coalesce(x.active AND x.gate AND x.current AND (x.info->>'eligible')::boolean AND x.uf IS NOT NULL AND x.uf>=x.vf AND x.uf<=now() AND (x.uu IS NULL OR now()<x.uu),false))
   ORDER BY x.name,x.id)
  FROM (
   SELECT p.id,p.name,p.sku,p.slug,p.alix_product_id,p.product_group,p.status,p.hero_image_url,r.v r,u.v u,i.v info,
    coalesce((g.v->>'commerce_online')::boolean,false) commerce_online,
    (SELECT CASE WHEN c.hold IS TRUE THEN 'hold' WHEN c.status='inactive' THEN 'off' ELSE 'on' END FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='beautyco' ORDER BY c.id LIMIT 1) beauty_channel,
    coalesce(u.v->>'status'='confirmed' AND u.v->>'uvp_source_hash'=i.v->>'hash',false) current,
    (r.v->>'valid_from')::timestamptz vf,(u.v->>'valid_from')::timestamptz uf,(u.v->>'valid_until')::timestamptz uu,
    coalesce(r.v->>'status'='granted' AND (r.v->>'valid_from')::timestamptz<=now() AND ((r.v->>'valid_until')::timestamptz IS NULL OR now()<(r.v->>'valid_until')::timestamptz),false) active,
    coalesce(p.status='published' AND (g.v->>'commerce_online')::boolean,false) gate
   FROM public.ph_products p
   LEFT JOIN LATERAL (SELECT s.value::jsonb v FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') r ON true
   LEFT JOIN LATERAL (SELECT s.value::jsonb v FROM public.app_settings s WHERE s.key='ph_market_release:beauty-uvp:'||p.id::text||':DE') u ON true
   CROSS JOIN LATERAL (SELECT alix_security.ph_market_gates(p.id) v) g
   CROSS JOIN LATERAL (SELECT alix_security.ph_market_uvp_info(p.price_countries->'de') v) i
   WHERE p.status IS DISTINCT FROM 'archived') x),'[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_uvp_overview()
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$ SELECT alix_security.ph_market_uvp_overview(); $function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_uvp_de(p_items jsonb, p_evidence text, p_valid_from timestamptz, p_valid_until timestamptz, p_confirmed boolean, p_display_confirmed boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC'
AS $function$
DECLARE item jsonb; pid uuid; expected integer; seen_hash text; ev text; k text; rk text; rel jsonb; previous jsonb; next_record jsonb; de jsonb; found_product boolean; info jsonb; hash text; n integer; outcome text; reason text; ver integer; rel_from timestamptz; rel_until timestamptz; is_current boolean; results jsonb:='[]'::jsonb;
BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF p_confirmed IS NOT TRUE OR p_display_confirmed IS NOT TRUE THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'invalid_items'; END IF;
 n:=jsonb_array_length(p_items);
 IF n<1 OR n>500 THEN RAISE EXCEPTION 'invalid_item_count'; END IF;
 IF (SELECT count(DISTINCT lower(e->>'product_id')) FROM jsonb_array_elements(p_items) e)<>n THEN RAISE EXCEPTION 'duplicate_items'; END IF;
 IF p_valid_from IS NULL OR NOT isfinite(p_valid_from) OR (p_valid_until IS NOT NULL AND (NOT isfinite(p_valid_until) OR p_valid_until<=p_valid_from)) OR length(coalesce(p_evidence,''))>4000 THEN RAISE EXCEPTION 'invalid_uvp_attestation'; END IF;
 FOR item IN SELECT e FROM jsonb_array_elements(p_items) e LOOP
  outcome:='failed'; reason:=NULL; pid:=NULL; previous:=NULL; rel:=NULL; ver:=NULL; found_product:=NULL;
  BEGIN
   IF jsonb_typeof(item)<>'object' THEN RAISE EXCEPTION 'invalid_item'; END IF;
   pid:=(item->>'product_id')::uuid; expected:=(item->>'expected_version')::integer; seen_hash:=item->>'expected_uvp_hash';
   IF pid IS NULL OR expected IS NULL OR seen_hash IS NULL THEN RAISE EXCEPTION 'invalid_item'; END IF;
   ev:=coalesce(nullif(trim(item->>'evidence'),''),trim(coalesce(p_evidence,'')));
   rk:='ph_market_release:'||pid::text||':DE'; k:='ph_market_release:beauty-uvp:'||pid::text||':DE';
   PERFORM pg_advisory_xact_lock(hashtextextended(rk,0)); PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
   SELECT true,p.price_countries->'de' INTO found_product,de FROM public.ph_products p WHERE p.id=pid FOR SHARE;
   IF found_product IS NOT TRUE THEN RAISE EXCEPTION 'product_not_found'; END IF;
   SELECT s.value::jsonb INTO rel FROM public.app_settings s WHERE s.key=rk FOR SHARE;
   SELECT s.value::jsonb INTO previous FROM public.app_settings s WHERE s.key=k FOR UPDATE;
   ver:=coalesce((previous->>'version')::integer,0); rel_from:=(rel->>'valid_from')::timestamptz; rel_until:=(rel->>'valid_until')::timestamptz;
   info:=alix_security.ph_market_uvp_info(de); hash:=info->>'hash';
   is_current:=coalesce(previous->>'status'='confirmed' AND previous->>'uvp_source_hash'=hash,false);
   IF rel IS NULL THEN outcome:='skipped'; reason:='no_release';
   ELSIF rel->>'status'='blocked' THEN outcome:='skipped'; reason:='blocked_existing';
   ELSIF rel->>'status' IS DISTINCT FROM 'granted' THEN outcome:='skipped'; reason:='not_granted';
   ELSIF rel_until IS NOT NULL AND rel_until<=now() THEN outcome:='skipped'; reason:='release_expired';
   -- An explicit Beauty exclusion always wins and is only lifted by the separate single action.
   ELSIF previous->>'status'='excluded' THEN outcome:='skipped'; reason:='beauty_excluded';
   ELSIF (info->>'eligible')::boolean IS NOT TRUE THEN outcome:='skipped'; reason:=coalesce(info->>'reason','uvp_missing');
   ELSIF is_current AND (previous->>'valid_from')::timestamptz=p_valid_from AND (previous->>'valid_until')::timestamptz IS NOT DISTINCT FROM p_valid_until AND previous->>'evidence'=ev THEN outcome:='unchanged';
   ELSIF ver IS DISTINCT FROM expected THEN RAISE EXCEPTION 'version_conflict';
   ELSIF seen_hash<>hash THEN RAISE EXCEPTION 'uvp_changed';
   ELSIF length(ev)<10 OR length(ev)>4000 THEN RAISE EXCEPTION 'uvp_evidence_missing';
   ELSIF p_valid_from<rel_from THEN RAISE EXCEPTION 'uvp_before_release';
   ELSIF rel_until IS NOT NULL AND (p_valid_until IS NULL OR p_valid_until>rel_until) THEN RAISE EXCEPTION 'uvp_exceeds_release';
   ELSIF is_current THEN outcome:='skipped'; reason:='uvp_already_confirmed_differs';
   ELSE
    next_record:=jsonb_build_object('kind','beauty_display_uvp','device_id',pid,'country_code','DE','shop','beauty','status','confirmed','evidence',ev,
      'valid_from',p_valid_from,'valid_until',p_valid_until,'uvp_source_hash',hash,
      'attested',jsonb_build_object('amount',info->'amount','currency','EUR','basis',info->'basis','vat_rate',info->'vat_rate','price_kind','uvp'),
      'version',ver+1,'confirmed_at',now(),'confirmed_by',auth.uid(),'updated_at',now(),'updated_by',auth.uid(),
      'history',coalesce(previous->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('version',ver+1,'status','confirmed','at',now(),'by',auth.uid(),'evidence',ev,'valid_from',p_valid_from,'valid_until',p_valid_until,'amount',info->'amount','basis',info->'basis','vat_rate',info->'vat_rate')));
    INSERT INTO public.app_settings(key,value,updated_at,updated_by) VALUES(k,next_record::text,now(),auth.uid()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by;
    INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub',pid::text,jsonb_build_object('country_code','DE','shop','beauty','kind','beauty_uvp_confirmation','before',previous,'after',next_record));
    outcome:='confirmed'; ver:=ver+1;
   END IF;
  EXCEPTION WHEN OTHERS THEN outcome:='failed'; reason:=left(SQLERRM,200);
  END;
  results:=results||jsonb_build_array(jsonb_build_object('product_id',coalesce(pid::text,item->>'product_id'),'outcome',outcome,'reason',reason,'version',ver));
 END LOOP;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub','bulk-uvp:DE',jsonb_build_object('bulk',true,'kind','beauty_uvp_confirmation','shop','beauty','country_code','DE','requested',n,'valid_from',p_valid_from,'valid_until',p_valid_until,'results',results));
 RETURN jsonb_build_object('country_code','DE','shop','beauty','requested',n,
  'confirmed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='confirmed'),
  'unchanged',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='unchanged'),
  'skipped',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='skipped'),
  'failed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='failed'),
  'results',results);
END $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_bulk_uvp_de(p_items jsonb, p_evidence text, p_valid_from timestamptz, p_valid_until timestamptz, p_confirmed boolean, p_display_confirmed boolean)
 RETURNS jsonb LANGUAGE sql SET search_path TO 'public'
AS $function$ SELECT alix_security.ph_market_bulk_uvp_de(p_items,p_evidence,p_valid_from,p_valid_until,p_confirmed,p_display_confirmed); $function$;

-- Single explicit action: exclude one device from the Beauty shop (DE) or withdraw its UVP attestation / exclusion.
CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_set_de(p_product_id uuid, p_action text, p_reason text, p_expected_version integer, p_confirmed boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC'
AS $function$
DECLARE k text; previous jsonb; next_record jsonb; ver integer; state text; why text;
BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF p_confirmed IS NOT TRUE THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 IF p_product_id IS NULL OR p_action IS NULL OR p_action NOT IN ('exclude','clear') THEN RAISE EXCEPTION 'invalid_uvp_action'; END IF;
 why:=trim(coalesce(p_reason,''));
 IF length(why)<10 OR length(why)>4000 THEN RAISE EXCEPTION 'uvp_evidence_missing'; END IF;
 k:='ph_market_release:beauty-uvp:'||p_product_id::text||':DE'; PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
 IF NOT EXISTS(SELECT 1 FROM public.ph_products WHERE id=p_product_id) THEN RAISE EXCEPTION 'product_not_found'; END IF;
 SELECT s.value::jsonb INTO previous FROM public.app_settings s WHERE s.key=k FOR UPDATE;
 ver:=coalesce((previous->>'version')::integer,0);
 IF p_expected_version IS DISTINCT FROM ver THEN RAISE EXCEPTION 'version_conflict'; END IF;
 IF p_action='exclude' AND previous->>'status'='excluded' THEN RAISE EXCEPTION 'already_excluded'; END IF;
 IF p_action='clear' AND (previous IS NULL OR previous->>'status'='revoked') THEN RAISE EXCEPTION 'nothing_to_clear'; END IF;
 state:=CASE p_action WHEN 'exclude' THEN 'excluded' ELSE 'revoked' END;
 next_record:=jsonb_build_object('kind','beauty_display_uvp','device_id',p_product_id,'country_code','DE','shop','beauty','status',state,'evidence',why,
   'valid_from',NULL,'valid_until',NULL,'uvp_source_hash',NULL,'attested',NULL,'version',ver+1,'confirmed_at',NULL,'confirmed_by',NULL,'updated_at',now(),'updated_by',auth.uid(),
   'history',coalesce(previous->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('version',ver+1,'status',state,'at',now(),'by',auth.uid(),'evidence',why)));
 INSERT INTO public.app_settings(key,value,updated_at,updated_by) VALUES(k,next_record::text,now(),auth.uid()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub',p_product_id::text,jsonb_build_object('country_code','DE','shop','beauty','kind','beauty_uvp_'||p_action,'before',previous,'after',next_record));
 RETURN jsonb_build_object('product_id',p_product_id,'status',state,'version',ver+1);
END $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_uvp_set_de(p_product_id uuid, p_action text, p_reason text, p_expected_version integer, p_confirmed boolean)
 RETURNS jsonb LANGUAGE sql SET search_path TO 'public'
AS $function$ SELECT alix_security.ph_market_uvp_set_de(p_product_id,p_action,p_reason,p_expected_version,p_confirmed); $function$;

-- Export source: unchanged release rows; DE rows with a Beauty UVP record gain the attested UVP source fields.
-- Only true release keys (<uuid>:<country>) are read as releases, so auxiliary records can never be mistaken for one.
CREATE OR REPLACE FUNCTION public.ph_market_release_snapshot()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH records AS (SELECT s.value::jsonb r FROM public.app_settings s WHERE s.key ~ '^ph_market_release:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Z]{2}$'),
data AS (SELECT r,p.price_countries->(CASE r->>'country_code' WHEN 'US' THEN 'usa' WHEN 'AE' THEN 'dubai' ELSE lower(r->>'country_code') END) price_country,p.price_public,p.status master_status,
 EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND c.status='published' AND c.publish_state='published' AND c.hold IS FALSE) AND NOT EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND (c.status<>'published' OR c.publish_state<>'published' OR c.hold IS DISTINCT FROM false)) commerce_online,
 p.price_countries->'de' de_price,
 CASE WHEN r->>'country_code'='DE' THEN (SELECT u.value::jsonb FROM public.app_settings u WHERE u.key='ph_market_release:beauty-uvp:'||p.id::text||':DE') END uvp
 FROM records JOIN public.ph_products p ON p.id=(r->>'product_id')::uuid),
output AS (SELECT jsonb_build_object('product_id',r->>'product_id','country_code',r->>'country_code','status',r->>'status','valid_from',r->>'valid_from','valid_until',r->'valid_until','price_valid_from',r->'price_valid_from','price_valid_until',r->'price_valid_until','price_verified',r->>'price_source_hash'=encode(sha256(convert_to(coalesce(price_country,'null'::jsonb)::text,'UTF8')),'hex'),'price_country',price_country,'price_public',price_public,'gate_open',master_status='published' AND commerce_online)
 || CASE WHEN uvp IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('uvp_status',uvp->>'status','uvp_valid_from',uvp->'valid_from','uvp_valid_until',uvp->'valid_until',
     'uvp_verified',coalesce(uvp->>'uvp_source_hash'=(alix_security.ph_market_uvp_info(de_price)->>'hash'),false),
     'uvp_country',CASE WHEN jsonb_typeof(de_price)='object' THEN jsonb_build_object('uvp',de_price->'uvp','currency',de_price->'currency','input_mode',de_price->'input_mode','vat_rate',de_price->'vat_rate','special_price',de_price->'special_price','promo_active',de_price->'promo_active') END) END row FROM data)
SELECT jsonb_build_object('releases',coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb),'revision',encode(sha256(convert_to(coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb)::text,'UTF8')),'hex')) FROM output;
$function$;

REVOKE ALL ON FUNCTION alix_security.ph_market_uvp_info(jsonb),alix_security.ph_market_uvp_overview(),public.ph_market_release_uvp_overview(),
 alix_security.ph_market_bulk_uvp_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),public.ph_market_release_bulk_uvp_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),
 alix_security.ph_market_uvp_set_de(uuid,text,text,integer,boolean),public.ph_market_release_uvp_set_de(uuid,text,text,integer,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION alix_security.ph_market_uvp_info(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_uvp_info(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_uvp_overview(),public.ph_market_release_uvp_overview(),
 alix_security.ph_market_bulk_uvp_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),public.ph_market_release_bulk_uvp_de(jsonb,text,timestamptz,timestamptz,boolean,boolean),
 alix_security.ph_market_uvp_set_de(uuid,text,text,integer,boolean),public.ph_market_release_uvp_set_de(uuid,text,text,integer,boolean) TO authenticated,service_role;