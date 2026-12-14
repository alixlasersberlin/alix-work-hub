create or replace function public.alix_commerce_set_enabled_v1(p_product_id uuid, p_enabled boolean)
returns jsonb
language plpgsql
set search_path to 'pg_catalog'
as $function$
declare master public.ph_products; ch public.ph_product_channels; was boolean;
begin
if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' or coalesce(auth.jwt()->>'aal','')<>'aal2' or not coalesce(public.has_role('Super Admin'),false) then raise exception 'verified_super_admin_required' using errcode='42501'; end if;
if p_product_id is null or p_enabled is null then raise exception 'confirmation_required' using errcode='22023'; end if;
select * into master from public.ph_products where id=p_product_id;
if not found then raise exception 'product_not_found' using errcode='22023'; end if;
-- Schutz der anderen Kanäle: solange die Webseiten-Aktivierung nicht ausgeschaltet ist, würde eine Kanaländerung Webseiten-Mitteilungen auslösen.
if not exists(select 1 from public.ph_settings where key='ph2_activation' and (value->>'enabled')='false') then raise exception 'other_channel_activation_requires_review' using errcode='22023'; end if;
select * into ch from public.ph_product_channels where product_id=master.id and channel_code='commerce' for update;
was := found and ch.status='published' and ch.publish_state='published' and ch.hold=false;
if was = p_enabled then
  return jsonb_build_object('product_id',master.id,'channel','commerce','enabled',was,'changed',false);
end if;
insert into public.ph_product_channels(product_id,channel_code,status,publish_state,hold,has_pending_changes)
values(master.id,'commerce',case when p_enabled then 'published' else 'not_published' end,case when p_enabled then 'published' else 'draft' end,not p_enabled,false)
on conflict(product_id,channel_code) do update set status=excluded.status,publish_state=excluded.publish_state,hold=excluded.hold,has_pending_changes=false;
insert into public.ph_sync_log(product_id,channel_code,direction,operation,status,message,payload)
values(master.id,'commerce','internal','commerce_switch','ok',case when p_enabled then 'ALIX Commerce eingeschaltet' else 'ALIX Commerce ausgeschaltet' end,
  jsonb_build_object('enabled',p_enabled,'actor_id',auth.uid(),'actor_email',auth.jwt()->>'email','at',now(),'channel_only',true));
insert into public.ph_field_history(product_id,alix_product_id,field_name,old_value,new_value,channel_code,changed_by,changed_by_email)
values(master.id,master.alix_product_id,'ALIX Commerce',case when was then 'an' else 'aus' end,case when p_enabled then 'an' else 'aus' end,'commerce',auth.uid(),auth.jwt()->>'email');
return jsonb_build_object('product_id',master.id,'channel','commerce','enabled',p_enabled,'changed',true,'at',now());
end$function$;

revoke all on function public.alix_commerce_set_enabled_v1(uuid, boolean) from public, anon;
grant execute on function public.alix_commerce_set_enabled_v1(uuid, boolean) to authenticated, service_role;