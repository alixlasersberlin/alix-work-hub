CREATE OR REPLACE FUNCTION alix_security.ph_market_public_eur_price(p jsonb, p_public boolean) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT coalesce(
  p_public IS TRUE AND jsonb_typeof(p)='object' AND p->'public'='true'::jsonb AND p->>'currency'='EUR' AND p->>'input_mode' IN ('net','gross')
  AND jsonb_typeof(p->'vat_rate')='number' AND (p->>'vat_rate')::numeric BETWEEN 0 AND 100
  AND (p->'power_tiers' IS NULL OR jsonb_typeof(p->'power_tiers')='null' OR (jsonb_typeof(p->'power_tiers')='object' AND NOT EXISTS(SELECT 1 FROM jsonb_each(p->'power_tiers') t WHERE jsonb_typeof(t.value)='object' AND t.value->'enabled' IS DISTINCT FROM 'false'::jsonb AND jsonb_typeof(t.value->'value')='number' AND (t.value->>'value')::numeric<>0)))
  AND CASE WHEN p->'special_price' IS NULL OR jsonb_typeof(p->'special_price')='null'
       THEN p->'promo_active' IS DISTINCT FROM 'true'::jsonb AND p->>'vk_min_mode'='fixed' AND p->>'vk_max_mode'='fixed' AND jsonb_typeof(p->'vk_min_value')='number' AND jsonb_typeof(p->'vk_max_value')='number' AND p->'vk_min_value'=p->'vk_max_value' AND (p->>'vk_min_value')::numeric>0
       ELSE jsonb_typeof(p->'special_price')='number' AND (p->>'special_price')::numeric>0 END
 ,false);
$$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_gates(p_product_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT jsonb_build_object(
  'master_published',(SELECT p.status='published' FROM public.ph_products p WHERE p.id=p_product_id),
  'commerce_online',EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p_product_id AND c.channel_code='commerce' AND c.status='published' AND c.publish_state='published' AND c.hold IS FALSE) AND NOT EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p_product_id AND c.channel_code='commerce' AND (c.status<>'published' OR c.publish_state<>'published' OR c.hold IS DISTINCT FROM false)),
  'compliance_present',EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p_product_id),
  'compliance_approved',EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p_product_id AND c.approval_status='approved') AND NOT EXISTS(SELECT 1 FROM public.ph_compliance c WHERE c.product_id=p_product_id AND c.approval_status IS DISTINCT FROM 'approved'));
$$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public SET timezone='UTC' AS $$ BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
   'product_id',p.id,'name',p.name,'alix_product_id',p.alix_product_id,'product_group',p.product_group,'master_status',p.status,
   'commerce_online',coalesce((g.v->>'commerce_online')::boolean,false),'compliance_present',coalesce((g.v->>'compliance_present')::boolean,false),'compliance_approved',coalesce((g.v->>'compliance_approved')::boolean,false),
   'images',(SELECT count(*) FROM public.ph_media m WHERE m.product_id=p.id AND m.media_type='image'),
   'price_present',coalesce(p.price_countries ? 'de',false),
   'price_public_eur',alix_security.ph_market_public_eur_price(p.price_countries->'de',p.price_public),
   'market_status',r.v->>'status','market_version',coalesce((r.v->>'version')::integer,0),'market_valid_from',r.v->>'valid_from','market_valid_until',r.v->>'valid_until',
   'price_confirmed',coalesce(r.v->>'price_source_hash'=encode(sha256(convert_to(coalesce(p.price_countries->'de','null'::jsonb)::text,'UTF8')),'hex'),false)
  ) ORDER BY p.name,p.id)
  FROM public.ph_products p
  LEFT JOIN LATERAL (SELECT s.value::jsonb v FROM public.app_settings s WHERE s.key='ph_market_release:'||p.id::text||':DE') r ON true
  CROSS JOIN LATERAL (SELECT alix_security.ph_market_gates(p.id) v) g
  WHERE p.status IS DISTINCT FROM 'archived'),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ph_market_release_bulk_overview() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$ SELECT alix_security.ph_market_bulk_overview(); $$;

CREATE OR REPLACE FUNCTION alix_security.ph_market_bulk_de(p_items jsonb,p_evidence text,p_valid_from timestamptz,p_valid_until timestamptz,p_confirmed boolean,p_price_confirmed boolean,p_price_valid_from timestamptz,p_price_valid_until timestamptz,p_price_evidence text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public SET timezone='UTC' AS $$
DECLARE item jsonb; pid uuid; expected integer; ev text; pev text; previous jsonb; gates jsonb; reasons text[]; with_price boolean; saved jsonb; n integer; outcome text; reason text; results jsonb:='[]'::jsonb; product record;
BEGIN
 IF alix_security.ph_market_allowed() IS NOT TRUE THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF p_confirmed IS NOT TRUE THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'invalid_items'; END IF;
 n:=jsonb_array_length(p_items);
 IF n<1 OR n>500 THEN RAISE EXCEPTION 'invalid_item_count'; END IF;
 IF (SELECT count(DISTINCT lower(e->>'product_id')) FROM jsonb_array_elements(p_items) e)<>n THEN RAISE EXCEPTION 'duplicate_items'; END IF;
 IF p_valid_from IS NULL OR NOT isfinite(p_valid_from) OR (p_valid_until IS NOT NULL AND (NOT isfinite(p_valid_until) OR p_valid_until<=p_valid_from)) OR length(coalesce(p_evidence,''))>4000 THEN RAISE EXCEPTION 'invalid_release_evidence_or_interval'; END IF;
 IF p_price_confirmed IS TRUE AND p_price_valid_from IS NULL THEN RAISE EXCEPTION 'invalid_price_attestation'; END IF;
 FOR item IN SELECT e FROM jsonb_array_elements(p_items) e LOOP
  outcome:='failed'; reason:=NULL; with_price:=false; saved:=NULL; pid:=NULL;
  BEGIN
   IF jsonb_typeof(item)<>'object' THEN RAISE EXCEPTION 'invalid_item'; END IF;
   pid:=(item->>'product_id')::uuid; expected:=(item->>'expected_version')::integer;
   IF pid IS NULL OR expected IS NULL THEN RAISE EXCEPTION 'invalid_item'; END IF;
   ev:=coalesce(nullif(trim(item->>'evidence'),''),trim(coalesce(p_evidence,'')));
   pev:=coalesce(nullif(trim(item->>'price_evidence'),''),trim(coalesce(p_price_evidence,'')));
   SELECT p.id,p.price_countries,p.price_public INTO product FROM public.ph_products p WHERE p.id=pid;
   IF product.id IS NULL THEN RAISE EXCEPTION 'product_not_found'; END IF;
   IF length(ev)<10 OR length(ev)>4000 THEN RAISE EXCEPTION 'evidence_missing'; END IF;
   SELECT s.value::jsonb INTO previous FROM public.app_settings s WHERE s.key='ph_market_release:'||pid::text||':DE';
   gates:=alix_security.ph_market_gates(pid);
   reasons:=ARRAY[]::text[];
   IF (gates->>'master_published')::boolean IS NOT TRUE THEN reasons:=reasons||'master_not_published'; END IF;
   IF (gates->>'commerce_online')::boolean IS NOT TRUE THEN reasons:=reasons||'commerce_not_online'; END IF;
   IF (gates->>'compliance_approved')::boolean IS NOT TRUE THEN reasons:=reasons||(CASE WHEN (gates->>'compliance_present')::boolean THEN 'compliance_not_approved' ELSE 'compliance_missing' END); END IF;
   with_price:=p_price_confirmed IS TRUE AND alix_security.ph_market_public_eur_price(product.price_countries->'de',product.price_public);
   IF previous->>'status'='blocked' THEN outcome:='skipped'; reason:='blocked_existing'; with_price:=false;
   ELSIF cardinality(reasons)>0 THEN outcome:='skipped'; reason:=array_to_string(reasons,','); with_price:=false;
   ELSIF previous->>'status'='granted' THEN
    IF previous->>'evidence'=ev AND (previous->>'valid_from')::timestamptz=p_valid_from AND (previous->>'valid_until')::timestamptz IS NOT DISTINCT FROM p_valid_until
       AND (previous->>'price_valid_from')::timestamptz IS NOT DISTINCT FROM (CASE WHEN with_price THEN p_price_valid_from END)
       AND (previous->>'price_valid_until')::timestamptz IS NOT DISTINCT FROM (CASE WHEN with_price THEN p_price_valid_until END)
    THEN outcome:='unchanged'; ELSE outcome:='skipped'; reason:='already_granted_differs'; with_price:=false; END IF;
   ELSIF previous->>'price_valid_from' IS NOT NULL AND NOT with_price THEN outcome:='skipped'; reason:='existing_price_confirmation';
   ELSE
    IF with_price AND length(pev)<10 THEN RAISE EXCEPTION 'price_evidence_missing'; END IF;
    saved:=alix_security.ph_market_save(pid,'DE','granted',ev,p_valid_from,p_valid_until,expected,CASE WHEN with_price THEN p_price_valid_from END,CASE WHEN with_price THEN p_price_valid_until END,CASE WHEN with_price THEN pev END);
    outcome:='granted';
   END IF;
  EXCEPTION WHEN OTHERS THEN outcome:='failed'; reason:=left(SQLERRM,200); with_price:=false; saved:=NULL;
  END;
  results:=results||jsonb_build_array(jsonb_build_object('product_id',coalesce(pid::text,item->>'product_id'),'outcome',outcome,'reason',reason,'price_confirmed',with_price AND outcome IN ('granted','unchanged'),'version',CASE WHEN saved IS NOT NULL THEN (saved->>'version')::integer ELSE (previous->>'version')::integer END));
  previous:=NULL;
 END LOOP;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub','bulk:DE',jsonb_build_object('bulk',true,'country_code','DE','requested',n,'valid_from',p_valid_from,'valid_until',p_valid_until,'price_confirmation_requested',p_price_confirmed IS TRUE,'results',results));
 RETURN jsonb_build_object('country_code','DE','requested',n,
  'granted',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='granted'),
  'unchanged',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='unchanged'),
  'skipped',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='skipped'),
  'failed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='failed'),
  'results',results);
END $$;

CREATE OR REPLACE FUNCTION public.ph_market_release_bulk_de(p_items jsonb,p_evidence text,p_valid_from timestamptz,p_valid_until timestamptz,p_confirmed boolean,p_price_confirmed boolean DEFAULT false,p_price_valid_from timestamptz DEFAULT NULL,p_price_valid_until timestamptz DEFAULT NULL,p_price_evidence text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$ SELECT alix_security.ph_market_bulk_de(p_items,p_evidence,p_valid_from,p_valid_until,p_confirmed,p_price_confirmed,p_price_valid_from,p_price_valid_until,p_price_evidence); $$;

REVOKE ALL ON FUNCTION alix_security.ph_market_public_eur_price(jsonb,boolean),alix_security.ph_market_gates(uuid),alix_security.ph_market_bulk_overview(),public.ph_market_release_bulk_overview(),alix_security.ph_market_bulk_de(jsonb,text,timestamptz,timestamptz,boolean,boolean,timestamptz,timestamptz,text),public.ph_market_release_bulk_de(jsonb,text,timestamptz,timestamptz,boolean,boolean,timestamptz,timestamptz,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION alix_security.ph_market_gates(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_gates(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION alix_security.ph_market_public_eur_price(jsonb,boolean),alix_security.ph_market_bulk_overview(),public.ph_market_release_bulk_overview(),alix_security.ph_market_bulk_de(jsonb,text,timestamptz,timestamptz,boolean,boolean,timestamptz,timestamptz,text),public.ph_market_release_bulk_de(jsonb,text,timestamptz,timestamptz,boolean,boolean,timestamptz,timestamptz,text) TO authenticated,service_role;