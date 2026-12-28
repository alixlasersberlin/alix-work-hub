import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@4';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { canComplete, canConfirmCoverage, canRelease, COMPLETE_ACTION } from './rules.ts';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {status,headers:{...corsHeaders,'Content-Type':'application/json'}});
const input = z.discriminatedUnion('action', [
  z.object({action:z.literal('list'),area:z.enum(['EU','CH','ALL'])}).strict(),
  z.object({action:z.literal('release'),importId:z.uuid(),note:z.string().max(3000)}).strict(),
  z.object({action:z.literal('complete'),txId:z.uuid(),evidence:z.string().max(1000),note:z.string().max(3000),laterPaymentsChecked:z.boolean()}).strict(),
  z.object({action:z.literal('completeNotice'),reviewId:z.uuid(),evidence:z.string().max(1000),note:z.string().max(3000),laterPaymentsChecked:z.boolean()}).strict(),
  z.object({action:z.literal('confirmCoverage'),accountId:z.uuid(),from:z.iso.date(),to:z.iso.date(),evidence:z.string().max(1000),note:z.string().max(3000)}).strict(),
]);
async function pages(query: (from: number,to: number) => any) {
  const rows: any[] = [];
  for(let from=0;from<20000;from+=500) {
    const {data,error} = await query(from,from+499); if(error) throw new Error('Prüfliste konnte nicht vollständig geladen werden');
    rows.push(...(data??[])); if((data??[]).length<500)return rows;
  }
  throw new Error('Prüfliste ist zu groß; keine unvollständige Anzeige');
}
Deno.serve(async req => {
  if(req.method==='OPTIONS')return new Response('ok',{headers:corsHeaders});
  if(req.method!=='POST')return json({error:'Methode nicht erlaubt'},405);
  const access=await requireCallerAccess(req,corsHeaders,['Admin','Super Admin']);
  if('response' in access)return access.response;
  const parsed=input.safeParse(await req.json().catch(()=>null)); if(!parsed.success)return json({error:'Ungültige Prüfanfrage'},400);
  const sb=access.caller;
  try {
    if(parsed.data.action==='release') {
      const b=parsed.data;
      // Existing RLS must show this exact statement to the caller before any service write.
      const {data:imp,error}=await sb.from('bank_imports').select('id,status,file_path').eq('id',b.importId).maybeSingle();
      if(error||!imp)return json({error:'Kontoauszug nicht zugänglich'},403);
      if(imp.status==='freigegeben_manuell')return json({state:'already_released'});
      if(!canRelease(imp,b.note))return json({error:'Freigabe nur für Auszüge in Prüfung mit abgelegtem Original und Begründung'},400);
      const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
      const result=await admin.rpc('bank_release_statement',{p_import:b.importId,p_actor:access.user.id,p_note:b.note});
      if(result.error)return json({error:'Freigabe nicht ausgeführt. Bitte Auszug, Original und Berechtigung prüfen.'},409);
      return json(result.data);
    }
    if(parsed.data.action==='complete') {
      const b=parsed.data;if(!canComplete(b))return json({error:'Beleg, Prüfergebnis und Nachzahlungsbestätigung erforderlich'},400);
      // Existing RLS must allow this exact parent before any service write.
      const {data:tx,error}=await sb.from('bank_transactions').select('id').eq('id',b.txId).maybeSingle();
      if(error||!tx)return json({error:'Bankzeile nicht zugänglich'},403);
      const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
      const result=await admin.rpc('bank_finish_single_review',{p_tx:b.txId,p_actor:access.user.id,p_evidence:b.evidence,p_note:b.note,p_later_payments_checked:true});
      if(result.error)return json({error:'Einzelprüfung konnte nicht abgeschlossen werden. Bitte Fall und Berechtigung prüfen.'},409);
      return json(result.data);
    }
    if(parsed.data.action==='completeNotice') {
      const b=parsed.data;if(!canComplete(b))return json({error:'Beleg, Prüfergebnis und Nachzahlungsbestätigung erforderlich'},400);
      // Existing RLS must show this exact review-list entry to the caller before any service write.
      const {data:row,error}=await sb.from('bank_audit_log').select('id,bank_transaction_id').eq('id',b.reviewId).eq('action','auszugszeile_pruefliste').maybeSingle();
      if(error||!row)return json({error:'Prüfhinweis nicht zugänglich'},403);
      if(row.bank_transaction_id)return json({error:'Dieser Hinweis hat eine Bankzeile; bitte dort abschließen'},400);
      const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
      const result=await admin.rpc('bank_finish_review_notice',{p_review:b.reviewId,p_actor:access.user.id,p_evidence:b.evidence,p_note:b.note,p_later_payments_checked:true});
      if(result.error)return json({error:'Prüfhinweis konnte nicht abgeschlossen werden. Bitte Fall und Berechtigung prüfen.'},409);
      return json(result.data);
    }
    if(parsed.data.action==='confirmCoverage') {
      const b=parsed.data;
      // The documented confirmation of a complete reconciliation is the owner's go-live decision: Super Admin only.
      if(!access.roles.includes('Super Admin'))return json({error:'Nur Super Admin'},403);
      if(!canConfirmCoverage(b))return json({error:'Zeitraum, Beleg des vollständigen Abgleichs und Begründung erforderlich'},400);
      const {data:acc,error}=await sb.from('bank_accounts').select('id').eq('id',b.accountId).maybeSingle();
      if(error||!acc)return json({error:'Bankkonto nicht zugänglich'},403);
      const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
      const result=await admin.rpc('bank_confirm_account_coverage',{p_account:b.accountId,p_actor:access.user.id,p_from:b.from,p_to:b.to,p_evidence:b.evidence,p_note:b.note});
      // The database names the missing condition (gap, statement in review, period); it contains no customer data.
      if(result.error)return json({error:`Abdeckung nicht bestätigt: ${String(result.error.message??'').slice(0,200)||'Voraussetzungen nicht erfüllt'}`},409);
      return json(result.data);
    }
    const area=parsed.data.area;
    // All reads remain caller-scoped, including legacy accountless manual rows.
    const audit=await pages((f,t)=>sb.from('bank_audit_log').select('id,bank_transaction_id,action,new_value,created_at,user_email').in('action',['auszugszeile_pruefliste',COMPLETE_ACTION]).order('id').range(f,t));
    const fields='id,booking_date,amount,currency,sender_receiver_name,status,note,tenant_id,bank_account_id';
    const manual=await pages((f,t)=>sb.from('bank_transactions').select(fields).in('accounting_area',area==='ALL'?['EU','CH']:[area]).eq('raw_data->>source','manual_return_debit').order('id').range(f,t));
    const byId=new Map(manual.map(r=>[r.id,{...r,kind:'Manuelle Rücklastschrift'}]));
    const ids=[...new Set(audit.filter(a=>a.action==='auszugszeile_pruefliste'&&a.bank_transaction_id).map(a=>a.bank_transaction_id))];
    for(let i=0;i<ids.length;i+=100){
      const {data,error}=await sb.from('bank_transactions').select(fields).in('accounting_area',area==='ALL'?['EU','CH']:[area]).in('id',ids.slice(i,i+100));
      if(error)throw new Error('Bankzeilen konnten nicht geladen werden');
      for(const r of data??[])if(!byId.has(r.id))byId.set(r.id,{...r,kind:'Entfernte Auszugszeile'});
    }
    const rows=[...byId.values()].map(r=>({ ...r,
      review:audit.find(a=>a.action==='auszugszeile_pruefliste'&&a.bank_transaction_id===r.id)?.new_value??null,
      completion:audit.find(a=>a.action===COMPLETE_ACTION&&a.bank_transaction_id===r.id)??null,
    })).sort((a,b)=>String(b.booking_date).localeCompare(String(a.booking_date))||a.id.localeCompare(b.id));
    // Unlinked notices hold their named invoice until an authorized person closes exactly that notice (completeNotice).
    const unlinked=area!=='CH'?audit.filter(a=>a.action==='auszugszeile_pruefliste'&&!a.bank_transaction_id).map(a=>({id:a.id,review:a.new_value,
      completion:audit.find(c=>c.action===COMPLETE_ACTION&&!c.bank_transaction_id&&c.new_value?.review_id===a.id)??null})):[];
    return json({rows,unlinked});
  } catch {return json({error:'Prüfliste nicht verfügbar; keine Änderung ausgeführt'},503);}
});
