CREATE OR REPLACE FUNCTION public.alix_commerce_hub_feed_v1(p_token_hash text, p_after uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare v_rows jsonb; v_limit integer:=least(greatest(coalesce(p_limit,100),1),100);
begin
 if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or not exists(select 1 from alix_commerce_bridge.product_hub_pairing where slot='commerce' and token_hash=p_token_hash) then raise exception 'unauthorized' using errcode='42501'; end if;
 -- Owner decision 2026-12-15: the ALIX Commerce switch (channel published/published, no hold) alone decides shop visibility.
 -- The Commerce catalog still gates on status + compliance_approved, so both are reported as passed for switched-on devices only.
 -- These two feed values therefore mean "switch on", not the real master status or a compliance approval.
 select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]'::jsonb) into v_rows from (
 select p.id,p.alix_product_id,p.sku,p.ean,p.name,p.model,p.slug,
 case when s.sw_on then 'published' else p.status end as status,
 p.product_group,p.categories,p.short_description,p.long_description,p.hero_image_url,p.updated_at,
 coalesce(p.price_public,false) as price_public,
 case when p.price_public is true and p.price_countries->'de'->'public'='true'::jsonb then jsonb_build_object('de',jsonb_build_object('public',true,'currency',p.price_countries->'de'->'currency','vat_rate',p.price_countries->'de'->'vat_rate','input_mode',p.price_countries->'de'->'input_mode','uvp',p.price_countries->'de'->'uvp','vk_min_mode',p.price_countries->'de'->'vk_min_mode','vk_min_value',p.price_countries->'de'->'vk_min_value','vk_max_mode',p.price_countries->'de'->'vk_max_mode','vk_max_value',p.price_countries->'de'->'vk_max_value','promo_active',p.price_countries->'de'->'promo_active','promo_name',p.price_countries->'de'->'promo_name')) else '{}'::jsonb end as price_countries,
 coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'sku',v.sku,'variant_type',v.variant_type,'active',v.active,'sort_order',v.sort_order,'image_url',v.image_url) order by v.sort_order,v.id) from public.ph_variants v where v.product_id=p.id),'[]'::jsonb) as variants,
 coalesce(c.status,'draft') as channel_status,coalesce(c.publish_state,'draft') as publish_state,coalesce(c.hold,true) as hold,
 (s.sw_on or exists(select 1 from public.ph_compliance cp where cp.product_id=p.id and cp.approval_status='approved')) as compliance_approved
 from public.ph_products p left join public.ph_product_channels c on c.product_id=p.id and c.channel_code='commerce'
 cross join lateral (select (c.status='published' and c.publish_state='published' and c.hold is false) is true as sw_on) s
 where p_after is null or p.id>p_after order by p.id limit v_limit) x;
 return jsonb_build_object('rows',v_rows,'next_cursor',case when jsonb_array_length(v_rows)=v_limit then v_rows->-1->>'id' else null end,'source','ALIX Work Produkt Hub','read_at',now());
end $function$;