create policy bank_review_completion_insert on public.bank_audit_log as restrictive for insert to authenticated with check (action <> 'einzelpruefung_abgeschlossen');
create policy bank_review_completion_update on public.bank_audit_log as restrictive for update to authenticated using (action <> 'einzelpruefung_abgeschlossen') with check (action <> 'einzelpruefung_abgeschlossen');
create policy bank_review_completion_delete on public.bank_audit_log as restrictive for delete to authenticated using (action <> 'einzelpruefung_abgeschlossen');
create or replace function public.bank_finish_single_review(p_tx uuid, p_actor uuid, p_evidence text, p_note text, p_later_payments_checked boolean) returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v_tx public.bank_transactions%rowtype; v_super boolean; v_id uuid; v_email text;
begin
 if p_actor is null or p_later_payments_checked is distinct from true or length(btrim(coalesce(p_evidence,''))) < 5 or length(btrim(coalesce(p_note,''))) < 10 or length(p_evidence)>1000 or length(p_note)>3000 then raise exception 'Belegnachweis, Prüfergebnis und Nachzahlungsprüfung erforderlich'; end if;
 select email into v_email from public.user_profiles where id=p_actor and is_active and account_status='active' and not coalesce(password_reset_required,false); if not found then raise exception 'Kein aktives Konto'; end if;
 select exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id where u.user_id=p_actor and r.name='Super Admin') into v_super;
 if not v_super and not exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id where u.user_id=p_actor and r.name='Admin') then raise exception 'Keine Berechtigung'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tx::text,774411));
 select * into v_tx from public.bank_transactions where id=p_tx for update; if not found then raise exception 'Bankzeile nicht gefunden'; end if;
 if v_tx.tenant_id is not null and not v_super and not exists(select 1 from public.user_tenant_access a join public.tenants t on t.id=a.tenant_id where a.user_id=p_actor and a.tenant_id=v_tx.tenant_id and t.is_active) then raise exception 'Firma nicht zugänglich'; end if;
 if v_tx.raw_data->>'source' is distinct from 'manual_return_debit' and not exists(select 1 from public.bank_audit_log where bank_transaction_id=p_tx and action='auszugszeile_pruefliste') then raise exception 'Kein offener Einzelprüffall'; end if;
 if exists(select 1 from public.bank_audit_log where bank_transaction_id=p_tx and action='einzelpruefung_abgeschlossen') then return jsonb_build_object('state','already_completed'); end if;
 insert into public.bank_audit_log(action,bank_transaction_id,tenant_id,company_id,user_id,user_email,new_value) values('einzelpruefung_abgeschlossen',p_tx,v_tx.tenant_id,v_tx.company_id,p_actor,v_email,jsonb_build_object('evidence',btrim(p_evidence),'note',btrim(p_note),'later_payments_checked',true,'pruefstatus','abgeschlossen','financial_actions',false)) returning id into v_id;
 return jsonb_build_object('state','completed','id',v_id);
end; $$;
revoke all on function public.bank_finish_single_review(uuid,uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.bank_finish_single_review(uuid,uuid,text,text,boolean) to service_role;