// ALIX COLLECT – SMS/WhatsApp-Eskalation über Twilio
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { storedPhone, maskPhone } from '../_shared/security-core.ts';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { machineAuthorized } from '../_shared/job-auth.ts';
import { assertCollectActionAllowed, assertBankDataFresh, CollectSecurityError, collectTenantAllowed } from '../_shared/collect-security.ts';
import { claimDunning, finishDunning, sendExplicitlyRejected } from '../_shared/dunning-claim.ts';
import { reserveSmsSend, smsLimitWithCors } from '../_shared/sms-limit.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const TWILIO_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_FROM = Deno.env.get('TWILIO_SMS_FROM_NUMBER') || Deno.env.get('TWILIO_FROM_SMS') || Deno.env.get('TWILIO_FROM_NUMBER') || '';
const TWILIO_WA_FROM = Deno.env.get('TWILIO_WHATSAPP_FROM_NUMBER') || '';

const ALLOWED = ['Super Admin', 'Admin', 'Finance', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH'];

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function normalizePhone(raw: string): string | null {
  let p = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!p) return null;
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (!p.startsWith('+')) p = p.startsWith('0') ? `+49${p.slice(1)}` : `+${p}`;
  return p.length >= 8 ? p : null;
}

const money = (n: unknown, cur = 'EUR') =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur || 'EUR' }).format(Number(n) || 0);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  try {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const isCron = machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', SERVICE_KEY)
      || machineAuthorized(req, Deno.env.get('COLLECT_CRON_SECRET') ?? '', '');
    let actor: string | null = null;
    let callerClient: any = null;
    let tenants: { id: string }[] = [];
    if (!isCron) {
      const access = await requireCallerAccess(req, corsHeaders, ALLOWED);
      if ('response' in access) return access.response;
      actor = access.user.id; callerClient = access.caller; tenants = access.tenants;
    }

    if (!TWILIO_SID || !TWILIO_TOKEN) return json({ error: 'Twilio ist nicht konfiguriert' }, 400);

    const body = await req.json().catch(() => ({}));
    const caseId: string = body?.case_id ?? '';
    const channel: 'sms' | 'whatsapp' = body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    if (!caseId) return json({ error: 'case_id erforderlich' }, 400);

    // Staff read the case through their own row-level permissions (tenant scope); jobs use the service client.
    const { data: c } = await (callerClient ?? admin).from('collect_cases').select('*').eq('id', caseId).maybeSingle();
    if (!c) return json({ error: 'Fall nicht gefunden' }, 404);
    if (!isCron && !collectTenantAllowed(c.tenant_id, tenants)) return json({ error: 'Fallfirma nicht bestätigt' }, 403);
    await assertBankDataFresh(admin);
    await assertCollectActionAllowed(admin, caseId);

    const phone = normalizePhone(body?.to || c.customer_phone || '');
    if (!phone) return json({ error: 'Keine gültige Telefonnummer hinterlegt' }, 400);
    if (body?.to) {
      const { data: cust } = c.customer_id ? await admin.from('customers').select('phone').eq('id', c.customer_id).maybeSingle() : { data: null };
      if (!storedPhone(phone, c.customer_phone, (cust as any)?.phone)) {
        return json({ error: 'Empfänger entspricht nicht der gespeicherten Kundennummer' }, 403);
      }
    }

    const amount = money(c.open_amount, c.currency ?? 'EUR');
    const text: string = String(
      `Alix Lasers: Offener Betrag ${amount} (Verzug ${c.max_days_overdue ?? 0} Tage). `
        + `Bitte begleichen Sie den Betrag oder kontaktieren Sie uns unter finance@alixwork.de.`,
    ).slice(0, 600);

    if (channel === 'whatsapp' && !TWILIO_WA_FROM) {
      return json({ error: 'WhatsApp ist nicht konfiguriert: Bitte TWILIO_WHATSAPP_FROM_NUMBER (z.B. whatsapp:+4915112345678) als Secret hinterlegen. Eine normale SMS-Nummer funktioniert nicht als WhatsApp-Absender.' }, 400);
    }
    if (channel === 'sms' && !TWILIO_FROM) {
      return json({ error: 'SMS-Absender fehlt: Bitte TWILIO_SMS_FROM_NUMBER als Secret hinterlegen.' }, 400);
    }
    const from = channel === 'whatsapp' ? TWILIO_WA_FROM : TWILIO_FROM;


    const params = new URLSearchParams({
      To: channel === 'whatsapp' ? `whatsapp:${phone}` : phone,
      From: from.startsWith('whatsapp:') || channel === 'sms' ? from : `whatsapp:${from}`,
      Body: text,
    });

    const attemptId = crypto.randomUUID();
    const { error: intentError } = await admin.from('collect_events').insert({ case_id: caseId, event_type: 'communication_requested', channel, actor, automated: isCron, subject: 'Inkasso-Kommunikation angefordert', meta: { attempt_id: attemptId, destination_masked: maskPhone(phone) } });
    if (intentError) return json({ error: 'Versandprotokoll nicht verfügbar; keine Nachricht gesendet' }, 503);
    // Reservierung vor dem Versand: je Fall, Stufe und Kanal höchstens eine Nachricht im Mindestabstand.
    const { data: caseItems, error: caseItemsError } = await admin.from('collect_case_items').select('invoice_number').eq('case_id', caseId).limit(500);
    if (caseItemsError) return json({ error: 'Fallpositionen nicht prüfbar; keine Nachricht gesendet' }, 503);
    const claim = await claimDunning(admin, { scope: 'collect_case', record: caseId, level: c.stage_code ?? 'kontakt', channel, automatic: isCron, actor,
      invoiceNumbers: (caseItems ?? []).map((i: any) => i.invoice_number) });
    if (!claim.claimed) return json({ error: claim.message }, claim.status);
    // One fixed service-principal bucket for scheduled sends, never a random identity.
    const limit = await reserveSmsSend(admin, actor ?? '00000000-0000-0000-0000-000000000001', phone);
    if (limit) { await finishDunning(admin, claim.id, 'failed'); return smsLimitWithCors(limit, corsHeaders); }
    await assertBankDataFresh(admin);
    await assertCollectActionAllowed(admin, caseId);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${TWILIO_SID}:${TWILIO_TOKEN}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('twilio rejected collection communication', res.status);
      if (sendExplicitlyRejected(res.status)) await finishDunning(admin, claim.id, 'failed');
      return json({ error: 'Versand nicht bestätigt; nicht automatisch erneut senden', status: res.status }, 502);
    }

    await finishDunning(admin, claim.id, 'sent');
    await admin.from('collect_events').insert({
      case_id: caseId,
      event_type: channel === 'whatsapp' ? 'whatsapp_sent' : 'sms_sent',
      channel,
      direction: 'outbound',
      subject: `${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} an ${maskPhone(phone)}`,
      body: text,
      actor,
      automated: isCron,
      meta: { sid: payload?.sid, attempt_id: attemptId, destination_masked: maskPhone(phone) },
    });
    await admin.from('collect_cases').update({
      last_contact_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq('id', caseId);

    return json({ success: true, sid: payload?.sid, destination_masked: maskPhone(phone), channel });
  } catch (e: any) {
    if (e instanceof CollectSecurityError) return json({ error: e.message }, e.status);
    console.error('collect-send-sms failed without confirmed result');
    return json({ error: 'Versandergebnis nicht bestätigt; nicht automatisch erneut senden' }, 500);
  }
});
