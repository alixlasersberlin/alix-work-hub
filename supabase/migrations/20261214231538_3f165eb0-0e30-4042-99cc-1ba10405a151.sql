create or replace function public.alix_commerce_switch_guard()
returns trigger
language plpgsql
set search_path to 'pg_catalog'
as $function$
declare old_on boolean := false; new_on boolean;
begin
if TG_OP='UPDATE' then old_on := OLD.channel_code='commerce' and OLD.status='published' and OLD.publish_state='published' and OLD.hold=false; end if;
new_on := NEW.channel_code='commerce' and NEW.status='published' and NEW.publish_state='published' and NEW.hold=false;
if old_on is distinct from new_on
   and current_user not in ('postgres','supabase_admin','service_role')
   and coalesce(auth.role(),'')<>'service_role'
   and (auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' or coalesce(auth.jwt()->>'aal','')<>'aal2' or not coalesce(public.has_role('Super Admin'),false)) then
  raise exception 'verified_super_admin_required' using errcode='42501';
end if;
return NEW;
end$function$;

revoke all on function public.alix_commerce_switch_guard() from public, anon, authenticated;

drop trigger if exists alix_commerce_switch_guard on public.ph_product_channels;
create trigger alix_commerce_switch_guard before insert or update on public.ph_product_channels
for each row execute function public.alix_commerce_switch_guard();