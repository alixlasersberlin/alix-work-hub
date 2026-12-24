-- Staged roll-out switch for the optional Beauty fields of the market manifest. Default off: the manifest stays exactly contract 1.
CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_export_enabled()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT coalesce((SELECT (s.value::jsonb->>'enabled')::boolean FROM public.app_settings s WHERE s.key='ph_market_release:beauty-uvp-export'),false); $function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_export_state()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ DECLARE v jsonb; BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT s.value::jsonb INTO v FROM public.app_settings s WHERE s.key='ph_market_release:beauty-uvp-export';
 RETURN jsonb_build_object('enabled',coalesce((v->>'enabled')::boolean,false),'version',coalesce((v->>'version')::integer,0),'updated_at',v->>'updated_at','note',v->>'evidence');
END $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_uvp_export_state()
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$ SELECT alix_security.ph_market_uvp_export_state(); $function$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_uvp_export_set(p_enabled boolean, p_reason text, p_expected_version integer, p_confirmed boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'UTC'
AS $function$
DECLARE k text:='ph_market_release:beauty-uvp-export'; previous jsonb; next_record jsonb; ver integer; why text;
BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF p_confirmed IS NOT TRUE THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'invalid_uvp_action'; END IF;
 why:=trim(coalesce(p_reason,''));
 IF length(why)<10 OR length(why)>4000 THEN RAISE EXCEPTION 'uvp_evidence_missing'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
 SELECT s.value::jsonb INTO previous FROM public.app_settings s WHERE s.key=k FOR UPDATE;
 ver:=coalesce((previous->>'version')::integer,0);
 IF p_expected_version IS DISTINCT FROM ver THEN RAISE EXCEPTION 'version_conflict'; END IF;
 IF coalesce((previous->>'enabled')::boolean,false)=p_enabled THEN RAISE EXCEPTION 'export_switch_unchanged'; END IF;
 next_record:=jsonb_build_object('kind','beauty_display_uvp_export','enabled',p_enabled,'evidence',why,'version',ver+1,'updated_at',now(),'updated_by',auth.uid(),
   'history',coalesce(previous->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('version',ver+1,'enabled',p_enabled,'at',now(),'by',auth.uid(),'evidence',why)));
 INSERT INTO public.app_settings(key,value,updated_at,updated_by) VALUES(k,next_record::text,now(),auth.uid()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub','beauty-uvp-export',jsonb_build_object('country_code','DE','shop','beauty','kind','beauty_uvp_export_switch','before',previous,'after',next_record));
 RETURN jsonb_build_object('enabled',p_enabled,'version',ver+1);
END $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_uvp_export_set(p_enabled boolean, p_reason text, p_expected_version integer, p_confirmed boolean)
 RETURNS jsonb LANGUAGE sql SET search_path TO 'public'
AS $function$ SELECT alix_security.ph_market_uvp_export_set(p_enabled,p_reason,p_expected_version,p_confirmed); $function$;

CREATE OR REPLACE FUNCTION public.ph_market_release_snapshot()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
WITH records AS (SELECT s.value::jsonb r FROM public.app_settings s WHERE s.key ~ '^ph_market_release:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Z]{2}$'),
switch AS (SELECT alix_security.ph_market_uvp_export_enabled() enabled),
data AS (SELECT r,p.price_countries->(CASE r->>'country_code' WHEN 'US' THEN 'usa' WHEN 'AE' THEN 'dubai' ELSE lower(r->>'country_code') END) price_country,p.price_public,p.status master_status,
 EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND c.status='published' AND c.publish_state='published' AND c.hold IS FALSE) AND NOT EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND (c.status<>'published' OR c.publish_state<>'published' OR c.hold IS DISTINCT FROM false)) commerce_online,
 p.price_countries->'de' de_price,
 -- Beauty fields leave the database only while the explicit roll-out switch is on.
 CASE WHEN r->>'country_code'='DE' AND switch.enabled THEN (SELECT u.value::jsonb FROM public.app_settings u WHERE u.key='ph_market_release:beauty-uvp:'||p.id::text||':DE') END uvp
 FROM records CROSS JOIN switch JOIN public.ph_products p ON p.id=(r->>'product_id')::uuid),
output AS (SELECT jsonb_build_object('product_id',r->>'product_id','country_code',r->>'country_code','status',r->>'status','valid_from',r->>'valid_from','valid_until',r->'valid_until','price_valid_from',r->'price_valid_from','price_valid_until',r->'price_valid_until','price_verified',r->>'price_source_hash'=encode(sha256(convert_to(coalesce(price_country,'null'::jsonb)::text,'UTF8')),'hex'),'price_country',price_country,'price_public',price_public,'gate_open',master_status='published' AND commerce_online)
 || CASE WHEN uvp IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('uvp_status',uvp->>'status','uvp_valid_from',uvp->'valid_from','uvp_valid_until',uvp->'valid_until',
     'uvp_verified',coalesce(uvp->>'uvp_source_hash'=(alix_security.ph_market_uvp_info(de_price)->>'hash'),false),
     'uvp_country',CASE WHEN jsonb_typeof(de_price)='object' THEN jsonb_build_object('uvp',de_price->'uvp','currency',de_price->'currency','input_mode',de_price->'input_mode','vat_rate',de_price->'vat_rate','special_price',de_price->'special_price','promo_active',de_price->'promo_active') END) END row FROM data)
SELECT jsonb_build_object('releases',coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb),'revision',encode(sha256(convert_to(coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb)::text,'UTF8')),'hex')) FROM output;
$function$;

REVOKE ALL ON FUNCTION alix_security.ph_market_uvp_export_enabled(),alix_security.ph_market_uvp_export_state(),public.ph_market_release_uvp_export_state(),
 alix_security.ph_market_uvp_export_set(boolean,text,integer,boolean),public.ph_market_release_uvp_export_set(boolean,text,integer,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION alix_security.ph_market_uvp_export_enabled() FROM authenticated;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_uvp_export_enabled() TO service_role;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_uvp_export_state(),public.ph_market_release_uvp_export_state(),
 alix_security.ph_market_uvp_export_set(boolean,text,integer,boolean),public.ph_market_release_uvp_export_set(boolean,text,integer,boolean) TO authenticated,service_role;