import { DEPOSIT_FIELDS, resolveDepositClaim, loadDepositStages } from '../_shared/deposit-claim.ts';
import { knownPhoneRecipient } from '../_shared/known-recipient.ts';
import { FIXED_PAYMENT_SMS } from '../_shared/fixed-messages.ts';
// FIBU LIGHT – SMS-Versand an Kunden mit offenen Posten (Twilio)
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { smsReview } from '../_shared/sms-policy.ts';
import { reserveSmsSend, smsLimitWithCors } from '../_shared/sms-limit.ts';
import { resolveSmsContext } from '../_shared/sms-context.ts';
import { maskPhone } from '../_shared/security-core.ts';
import { assertInvoiceActionAllowed, assertCustomerActionAllowed, assertBankDataFresh, CollectSecurityError } from '../_shared/collect-security.ts';
import { z } from 'npm:zod@3';
import { assertInvoiceReviewAllowed, claimDunning, finishDunning, sendExplicitlyRejected } from '../_shared/dunning-claim.ts';
import { handoverNotice, loadHandedOverInvoices, splitByHandover, type InvoiceRef } from '../_shared/invoice-handover.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const TWILIO_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_FROM = Deno.env.get('TWILIO_SMS_FROM_NUMBER')
  || Deno.env.get('TWILIO_FROM_SMS')
  || Deno.env.get('TWILIO_FROM_NUMBER')
  || '';

const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY') ?? '';
const TWILIO_API_KEY = Deno.env.get('TWILIO_API_KEY') ?? '';
const GATEWAY_URL = 'https://connector-gateway.lovable.dev/twilio';

const ALLOWED = ['Super Admin', 'Admin', 'Finance', 'FIBU LIGHT', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH'];

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function normalizePhone(raw: string): string | null {
  let p = String(raw ?? '').trim().replace(/[^\d+]/g, '');
  if (!p) return null;
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  else if (p.startsWith('0')) p = `+49${p.slice(1)}`;
  else if (!p.startsWith('+')) p = `+${p}`;
  return /^\+[1-9]\d{6,14}$/.test(p) ? p : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  try {
    if (req.method !== 'POST') return json({error:'Method not allowed'},405);
    const access = await requireCallerAccess(req,corsHeaders,ALLOWED);
    if ('response' in access) return access.response;
    const parsed = z.object({to:z.string().max(40).optional(),message:z.string().trim().min(1).max(600).optional(),preview:z.boolean().optional(),
      record_type:z.enum(['invoice','deposit','device_lock','prenotification']),record_id:z.string().uuid(),
      record_ids:z.array(z.string().uuid()).min(1).max(100).optional(),
      alternative_phone_confirmed:z.boolean().optional(),alternative_phone_reason:z.string().max(500).optional(),
      dunning_claim_id:z.string().uuid().optional(),dunning_level:z.number().int().min(1).max(4).optional(),
    }).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({error:parsed.error.flatten()},400);
    const body = parsed.data;
    const context = await resolveSmsContext(access.caller,access.tenants,body.record_type,body.record_id);
    // Preview is a lookup: an unlinked record is an expected answer, not a failed request.
    if (!context) return json({error:'SMS-Vorgang oder Kunde nicht zugänglich'},body.preview ? 200 : 404);
    if (!body.preview && body.record_type !== "prenotification") await assertBankDataFresh(admin);
    await assertCustomerActionAllowed(admin, context.customerId);
    if (body.record_type === 'invoice') await assertInvoiceActionAllowed(admin, body.record_id);
    // Grouped lock notices may contain only independently authorized records for this customer.
    for (const id of body.record_ids ?? []) {
      const member = await resolveSmsContext(access.caller,access.tenants,body.record_type,id);
      if (!member || member.customerId !== context.customerId) return json({error:'Sammelvorgänge gehören nicht zum selben Kunden'},403);
      if (body.record_type === 'invoice') await assertInvoiceActionAllowed(admin, id);
    }
    // Forderung abgegeben: keine Mahn-SMS, keine Sperrankündigung, keine Anzahlungsmahnung
    const refs: InvoiceRef[] = [];
    if (body.record_type !== 'prenotification') {
      const ids = Array.from(new Set([body.record_id, ...(body.record_ids ?? [])]));
      if (body.record_type === 'invoice') ids.forEach((id) => refs.push({ invoice_id: id }));
      else if (body.record_type === 'device_lock') {
        const { data, error } = await admin.from('device_locks').select('invoice_id, invoice_number').in('id', ids);
        if (error) return json({ error: 'Abgabe-Kennzeichen konnte nicht geprüft werden; nichts versendet' }, 503);
        for (const l of data ?? []) refs.push({ invoice_id: l.invoice_id, invoice_number: l.invoice_number });
      } else {
        const { data, error } = await admin.from('finance_deposits').select('invoice_id, linked_invoice_id, invoice_number').in('id', ids);
        if (error) return json({ error: 'Abgabe-Kennzeichen konnte nicht geprüft werden; nichts versendet' }, 503);
        for (const d of data ?? []) {
          if (d.invoice_id) refs.push({ invoice_id: d.invoice_id });
          if (d.linked_invoice_id) refs.push({ invoice_id: d.linked_invoice_id });
          if (!d.invoice_id && !d.linked_invoice_id && d.invoice_number) refs.push({ invoice_number: d.invoice_number });
        }
      }
      const handover = splitByHandover(refs, await loadHandedOverInvoices(admin));
      if (handover.handed.length) return json({ error: `${handoverNotice(handover.partner)} – keine SMS.` }, 423);
      // Offene Bank-Einzelprüfung (manuelle Rücklastschrift oder Auszugszeile der Prüfliste): keine Mahn-SMS, Anzahlungs-SMS oder Sperrankündigung.
      if (!body.preview) {
        const review = await assertInvoiceReviewAllowed(admin, refs.map((r) => r.invoice_id), refs.map((r) => r.invoice_number));
        if (!review.allowed) return json({ error: review.message }, review.status);
      }
    }
    const {data: permission} = await access.caller.rpc('security_has_permission',{_user_id:access.user.id,_permission_key:'sms.send_alternative_phone'});
    const canOverride = access.roles.some(r => r === 'Admin' || r === 'Super Admin') || permission === true;
    if (body.preview) return json({stored_phone:context.storedPhones.find(p => typeof p === 'string' && p.trim()) ?? '',can_override:canOverride,record_number:context.recordNumber});
    if (!body.to || !body.message) return json({error:'Mobilnummer und Nachricht erforderlich'},400);
    const review = smsReview(body.to,context.storedPhones,canOverride,body.alternative_phone_confirmed,body.alternative_phone_reason);
    if ('error' in review) return json({error:review.error},review.status);
    const to = review.phone;
    if (review.alternative && !await knownPhoneRecipient(access.caller,review.phone,access.user.id,access.tenants)) return json({error:'Alternative Nummer muss zu einem zugänglichen Kunden oder Mitarbeiter gehören'},403);
    const text = FIXED_PAYMENT_SMS;
    if (!TWILIO_FROM) return json({ error: 'SMS-Absender fehlt (TWILIO_SMS_FROM_NUMBER)' }, 200);
    const attemptId = crypto.randomUUID();
    const {error:auditError} = await admin.from('audit_logs').insert({user_id:access.user.id,action:'sms_send_requested',module:'sms',record_id:context.recordId,details:{attempt_id:attemptId,record_type:body.record_type,record_ids:body.record_ids ?? [body.record_id],record_number:context.recordNumber,customer_id:context.customerId,alternative_phone:review.alternative,reason:review.reason,destination_masked:maskPhone(to)}});
    if (auditError) return json({error:'Versandprotokoll konnte nicht gespeichert werden'},503);

    if (!(LOVABLE_API_KEY && TWILIO_API_KEY) && !(TWILIO_SID && TWILIO_TOKEN)) return json({error:'Twilio ist nicht konfiguriert'},200);
    const limit = await reserveSmsSend(admin,access.user.id,to);
    if (limit) return smsLimitWithCors(limit,corsHeaders);

    // Zentrale Mahnreservierung direkt vor dem Versand: dieselbe Forderung und Stufe nur einmal im Mindestabstand,
    // über alle Kanäle und Mahnwege. Reine Vorankündigungen sind keine Mahnung und bleiben davon unberührt.
    let claimId: string | null = null;
    if (body.record_type === 'deposit') {
      // Anzahlung: dieselbe Forderung und Stufe wie Anzahlungsmahnung, Mahnlauf und Sammel-Mail (Auftrag der Anzahlung,
      // aktuelle Anzahlungsstufe); der Datensatz wird mit den Rechten des Aufrufers gelesen. Nicht auflösbar = kein Versand.
      const unclear = 'Die Anzahlung ist nicht eindeutig bestimmbar; bitte einzeln klären – nichts versendet.';
      if ((body.record_ids ?? []).some((id) => id !== body.record_id)) return json({ error: unclear }, 409);
      const { data: dep, error: depError } = await access.caller.from('finance_deposits').select(DEPOSIT_FIELDS).eq('id', body.record_id).maybeSingle();
      if (depError) return json({ error: 'Anzahlung konnte nicht geprüft werden; nichts versendet.' }, 503);
      const identity = await resolveDepositClaim(admin, dep, await loadDepositStages(admin), access.tenants.map((t: { id: string }) => t.id), Date.now(), 'reminder');
      if (!identity) return json({ error: unclear }, 409);
      const claim = await claimDunning(admin, { ...identity, channel: 'sms', automatic: false, actor: access.user.id });
      if (!claim.claimed) return json({ error: claim.message }, claim.status);
      claimId = claim.id;
    } else if (body.record_type !== 'prenotification') {
      const fromOpLight = body.record_type === 'invoice' && body.dunning_claim_id && body.dunning_level;
      const claim = await claimDunning(admin, {
        scope: fromOpLight ? 'op_light_sms' : `op_light_sms_${body.record_type}`,
        record: fromOpLight ? body.dunning_claim_id! : body.record_id,
        level: fromOpLight ? body.dunning_level! : 'zahlungserinnerung',
        channel: 'sms', automatic: false, actor: access.user.id,
        invoiceIds: body.record_type === 'invoice' ? [body.record_id, ...refs.map((r) => r.invoice_id)] : refs.map((r) => r.invoice_id),
        invoiceNumbers: refs.map((r) => r.invoice_number),
      });
      if (!claim.claimed) return json({ error: claim.message }, claim.status);
      claimId = claim.id;
    }

    const params = new URLSearchParams({ To: to, From: TWILIO_FROM, Body: text });

    let res: Response;
    if (LOVABLE_API_KEY && TWILIO_API_KEY) {
      res = await fetch(`${GATEWAY_URL}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          'X-Connection-Api-Key': TWILIO_API_KEY,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params,
      });
    } else if (TWILIO_SID && TWILIO_TOKEN) {
      res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${TWILIO_SID}:${TWILIO_TOKEN}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params,
      });
    } else {
      if (claimId) await finishDunning(admin, claimId, 'failed');
      return json({ error: 'Twilio ist nicht konfiguriert' }, 200);
    }

    if (!res.ok) {
      const errorBody = await res.text();
      // Nur eine ausdrückliche Ablehnung gibt die Mahnung wieder frei; alles Unklare bleibt reserviert.
      if (claimId && sendExplicitlyRejected(res.status)) await finishDunning(admin, claimId, 'failed');
      console.error(`twilio failed [${res.status}]`);
      let code: number | null = null;
      try { code = JSON.parse(errorBody)?.code ?? null; } catch { /* ignore */ }
      const reason = code === 21408
        ? 'SMS in dieses Land ist bei Twilio nicht freigeschaltet (Geo-Berechtigung)'
        : code === 21211 ? 'Ungültige Mobilnummer' : 'SMS-Versand fehlgeschlagen';
      await admin.from('audit_logs').insert({user_id:access.user.id,action:'sms_send_result',module:'sms',record_id:context.recordId,details:{attempt_id:attemptId,status:'failed',provider_status:res.status,provider_code:code,destination_masked:maskPhone(to)}});
      return json({ success: false, error: reason, twilio_code: code, status: res.status }, 200);
    }
    if (claimId) await finishDunning(admin, claimId, 'sent');
    const payload = await res.json().catch(() => ({}));
    const {error:resultAuditError} = await admin.from('audit_logs').insert({user_id:access.user.id,action:'sms_send_result',module:'sms',record_id:context.recordId,details:{attempt_id:attemptId,status:'accepted',provider_sid:payload?.sid ?? null,destination_masked:maskPhone(to)}});
    return json({ success: true, sid: payload?.sid ?? null, destination_masked:maskPhone(to),warning:resultAuditError ? 'Versand erfolgt; Ergebnisprotokoll unvollständig. Nicht erneut senden.' : undefined });
  } catch (e: any) {
    if (e instanceof CollectSecurityError) return json({error:e.message},e.status);
    console.error('op-light-send-sms failed without confirmed result');
    return json({ error: 'Versandergebnis nicht bestätigt; nicht automatisch erneut senden' }, 200);
  }
});
