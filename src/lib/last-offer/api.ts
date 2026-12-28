// ALIX Last Offer Management – Datenzugriff. Lesen mit den Rechten des angemeldeten Super Admins,
// Schreiben ausschließlich über den geschützten Serverdienst.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { isOpenOffer } from './rules';
import { customersWithOrders, orderProblem } from '../../../supabase/functions/last-offer/eligibility';
import type { LoMessage, LoOffer, OriginalRow } from './view';

export async function loCall<T = any>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('last-offer', { body: { action, ...body } });
  if (error) {
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      try { const j = await error.context.json(); message = j?.error || message; } catch { /* Antwort ohne Text */ }
    }
    throw new Error(message || 'Aktion fehlgeschlagen');
  }
  return data as T;
}

async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>, size = 500): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < size) return out;
  }
}

const db = supabase as any;

export async function loadOriginals(test: boolean): Promise<OriginalRow[]> {
  if (test) {
    const rows = await all<any>((a, b) => db.from('lo_test_originals').select('id,offer_number,offer_date,customer_name,customer_email,country,device,advisor,total_net,total_tax,total_gross').order('offer_date', { ascending: true }).range(a, b));
    return rows.map((r) => ({ id: r.id, number: r.offer_number, date: r.offer_date, customer: r.customer_name, email: r.customer_email, customerId: null, net: Number(r.total_net), tax: Number(r.total_tax), gross: Number(r.total_gross), advisor: r.advisor, device: r.device, country: r.country }));
  }
  const [offers, outcomes] = await Promise.all([
    all<any>((a, b) => db.from('offers')
      .select('id,offer_number,offer_date,customer_id,customer_name,customer_email,status,accepted_at,declined_at,signed_at,signature_signed_at,total_net,total_tax,total_gross,sales_advisor:payload->>salesAdvisor,device:payload->lines->0->>name')
      .eq('status', 'draft').order('offer_date', { ascending: true, nullsFirst: false }).order('id').range(a, b)),
    all<any>((a, b) => db.from('offer_outcomes').select('offer_number,outcome').order('offer_number').range(a, b)),
  ]);
  const oc = new Map(outcomes.map((o) => [o.offer_number, o.outcome]));
  const blocked = await customersWithOrders(db, offers.map((o) => o.customer_id));
  return offers.filter((o) => isOpenOffer(o, oc.get(o.offer_number)) && !orderProblem(o.customer_id, blocked)).map((o) => ({
    id: o.id, number: o.offer_number, date: o.offer_date, customer: o.customer_name || 'Kunde', email: o.customer_email, customerId: o.customer_id,
    net: Number(o.total_net), tax: Number(o.total_tax), gross: Number(o.total_gross), advisor: o.sales_advisor || null, device: o.device || null,
  }));
}

export async function loadReactivations(test: boolean): Promise<{ los: LoOffer[]; messages: LoMessage[] }> {
  const [los, messages] = await Promise.all([
    all<LoOffer>((a, b) => db.from('lo_offers').select('id,lo_number,is_test,original_offer_id,original_offer_number,customer_id,customer_name,customer_email,customer_phone,country,device,advisor,batch_id,currency,old_net,old_tax,old_gross,existing_discount_gross,extra_discount_net,new_net,new_tax,new_gross,savings_gross,lines,reason,valid_until,responsible_user_id,created_by,created_at,status,first_accepted_at,opened_at,replied_at,reply_channel,followup_state,followup_due_at,followup_note,expired_at,closed_at,outcome,close_reason,revenue_gross,link_revoked_at,link_expires_at,pdf_path,contract_offer_number').eq('is_test', test).order('created_at', { ascending: false }).order('id').range(a, b)),
    all<LoMessage>((a, b) => db.from('lo_messages').select('*').eq('is_test', test).order('created_at').order('id').range(a, b), 1000),
  ]);
  // Historical messages and successful conversions remain auditable; only selection is filtered.
  return { los, messages };
}

export interface LoEvent { id: number; lo_offer_id: string | null; message_id: string | null; kind: string; source: string; detail: any; actor: string | null; occurred_at: string }
export async function loadEvents(loOfferId: string): Promise<LoEvent[]> {
  return all<LoEvent>((a, b) => db.from('lo_events').select('id,lo_offer_id,message_id,kind,source,detail,actor,occurred_at').eq('lo_offer_id', loOfferId).order('id').range(a, b));
}
export async function loadReplyCandidates(test: boolean): Promise<LoEvent[]> {
  return all<LoEvent>((a, b) => db.from('lo_events').select('id,lo_offer_id,message_id,kind,source,detail,actor,occurred_at').eq('is_test', test).eq('kind', 'reply_candidate').order('id', { ascending: false }).range(a, b));
}

export interface OriginalDetail { priceMode: string; lines: any[]; paymentDiscount: number; customer: any }
export async function loadOriginalDetail(test: boolean, id: string): Promise<OriginalDetail | null> {
  const { data, error } = await db.from(test ? 'lo_test_originals' : 'offers').select('payload').eq('id', id).maybeSingle();
  if (error || !data) return null;
  const p = data.payload ?? {};
  return { priceMode: p.priceMode === 'net' ? 'net' : 'gross', lines: Array.isArray(p.lines) ? p.lines : [], paymentDiscount: Number(p.payment?.discount) || 0, customer: p.customer ?? null };
}

export async function uploadPdf(path: string, token: string, blob: Blob): Promise<void> {
  const { error } = await supabase.storage.from('last-offer-docs').uploadToSignedUrl(path, token, blob, { contentType: 'application/pdf', upsert: true });
  if (error) throw new Error('PDF konnte nicht gespeichert werden');
}
export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join('');
}
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface LoInboundRow { id: string; channel: string; from_contact: string; preview: string | null; received_at: string; is_optout: boolean; candidates: string[] }
export async function loadInboundQueue(test: boolean): Promise<LoInboundRow[]> {
  return all<LoInboundRow>((a, b) => db.from('lo_inbound').select('id,channel,from_contact,preview,received_at,is_optout,candidates').eq('is_test', test).eq('status', 'queue').order('received_at').order('id').range(a, b));
}
export interface LoOptout { id: string; channel: string; contact: string; source: string; created_at: string }
export async function loadOptouts(test: boolean): Promise<LoOptout[]> {
  return all<LoOptout>((a, b) => db.from('lo_optouts').select('id,channel,contact,source,created_at').eq('is_test', test).is('revoked_at', null).order('created_at', { ascending: false }).order('id').range(a, b));
}
