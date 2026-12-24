CREATE OR REPLACE FUNCTION public.ph_market_release_snapshot() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
WITH records AS (SELECT s.value::jsonb r FROM public.app_settings s WHERE s.key LIKE 'ph_market_release:%'),
data AS (SELECT r,p.price_countries->(CASE r->>'country_code' WHEN 'US' THEN 'usa' WHEN 'AE' THEN 'dubai' ELSE lower(r->>'country_code') END) price_country,p.price_public,p.status master_status,
 EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND c.status='published' AND c.publish_state='published' AND c.hold IS FALSE) AND NOT EXISTS(SELECT 1 FROM public.ph_product_channels c WHERE c.product_id=p.id AND c.channel_code='commerce' AND (c.status<>'published' OR c.publish_state<>'published' OR c.hold IS DISTINCT FROM false)) commerce_online
 FROM records JOIN public.ph_products p ON p.id=(r->>'product_id')::uuid),
output AS (SELECT jsonb_build_object('product_id',r->>'product_id','country_code',r->>'country_code','status',r->>'status','valid_from',r->>'valid_from','valid_until',r->'valid_until','price_valid_from',r->'price_valid_from','price_valid_until',r->'price_valid_until','price_verified',r->>'price_source_hash'=encode(sha256(convert_to(coalesce(price_country,'null'::jsonb)::text,'UTF8')),'hex'),'price_country',price_country,'price_public',price_public,'gate_open',master_status='published' AND commerce_online) row FROM data)
SELECT jsonb_build_object('releases',coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb),'revision',encode(sha256(convert_to(coalesce(jsonb_agg(row ORDER BY row->>'product_id',row->>'country_code'),'[]'::jsonb)::text,'UTF8')),'hex')) FROM output;
$$;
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
  outcome:='failed'; reason:=NULL; with_price:=false; saved:=NULL; pid:=NULL; previous:=NULL;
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
   IF (gates->>'master_published')::boolean IS NOT TRUE THEN reasons:=array_append(reasons,'master_not_published'::text); END IF;
   IF (gates->>'commerce_online')::boolean IS NOT TRUE THEN reasons:=array_append(reasons,'commerce_not_online'::text); END IF;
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
  results:=results||jsonb_build_array(jsonb_build_object('product_id',coalesce(pid::text,item->>'product_id'),'outcome',outcome,'reason',reason,'export_blocked',NULL,'price_confirmed',with_price AND outcome IN ('granted','unchanged'),'version',CASE WHEN saved IS NOT NULL THEN (saved->>'version')::integer ELSE (previous->>'version')::integer END));
 END LOOP;
 INSERT INTO public.audit_logs(user_id,action,module,record_id,details) VALUES(auth.uid(),'ph_market_release','producthub','bulk:DE',jsonb_build_object('bulk',true,'country_code','DE','requested',n,'valid_from',p_valid_from,'valid_until',p_valid_until,'price_confirmation_requested',p_price_confirmed IS TRUE,'results',results));
 RETURN jsonb_build_object('country_code','DE','requested',n,
  'granted',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='granted'),
  'unchanged',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='unchanged'),
  'skipped',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='skipped'),
  'failed',(SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'outcome'='failed'),
  'results',results);
END $$;