// ALIX Last Offer Management – einzige Stelle mit Aufrufen der Versandanbieter.
// Prüfungen (collectFacts) senden nie eine Nachricht; sie lesen nur Konfiguration und prüfen die eigenen Gegenstellen.
// Versand: E-Mail über Resend (Anbindungs-Gateway), SMS und WhatsApp über Twilio.
import { loadTwilioConfig } from './twilio-config.ts';
import { marketingUnsubscribeUrl } from './marketing-unsubscribe.ts';
import { twilioAddress, twilioSignature, type Channel, type ReadinessFacts } from './last-offer-rules.ts';

const URL_ = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RESEND_GW = 'https://connector-gateway.lovable.dev/resend';
export const TWILIO_CALLBACK = `${URL_}/functions/v1/last-offer-public?a=twilio`;
const WA_INBOUND = `${URL_}/functions/v1/whatsapp-webhook`;
const SMS_INBOUND = `${URL_}/functions/v1/ac-webhook-twilio`;
const RESEND_HOOK = `${URL_}/functions/v1/resend-webhook`;

export type Delivery = { result: 'accepted' | 'failed' | 'unknown'; provider: string; id: string | null; error: string | null; sender?: string | null; optOut?: boolean };
type Tw = { sid: string; token: string; from: string };

export async function twilioCfg(admin: unknown): Promise<Tw | null> {
  try {
    const cfg = await loadTwilioConfig(admin as any, { sid: Deno.env.get('TWILIO_ACCOUNT_SID') ?? '', token: Deno.env.get('TWILIO_AUTH_TOKEN') ?? '', from: Deno.env.get('TWILIO_SMS_FROM_NUMBER') ?? '' });
    return cfg.sid && cfg.token ? { sid: cfg.sid, token: cfg.token, from: cfg.from } : null;
  } catch { return null; }
}
/**
 * WhatsApp läuft über das Twilio-Konto, dem der WhatsApp-Absender gehört und mit dessen Token der bestehende Eingang
 * (whatsapp-webhook) seine Signaturen prüft – nicht über das getrennt hinterlegte SMS-Konto. Die beiden Konten können
 * verschieden sein; ein Absender wird nie mit dem Zugang eines anderen Kontos gesucht oder benutzt.
 */
export function twilioWaCfg(): Tw | null {
  const sid = (Deno.env.get('TWILIO_ACCOUNT_SID') ?? '').trim(), token = (Deno.env.get('TWILIO_AUTH_TOKEN') ?? '').trim();
  return sid && token ? { sid, token, from: '' } : null;
}
const basic = (tw: Tw) => ({ Authorization: `Basic ${btoa(`${tw.sid}:${tw.token}`)}` });
async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; body: any }> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch { return { status: 0, body: {} }; }
}
const resendHeaders = () => ({ Authorization: `Bearer ${Deno.env.get('LOVABLE_API_KEY') ?? ''}`, 'X-Connection-Api-Key': Deno.env.get('RESEND_API_KEY') ?? '' });

export type WaTemplate = { sid: string; name: string; status: string; category: string; language: string };
export async function waTemplates(tw: Tw): Promise<WaTemplate[] | null> {
  const r = await getJson('https://content.twilio.com/v1/ContentAndApprovals?PageSize=100', basic(tw));
  if (r.status !== 200) return null;
  return (r.body.contents ?? []).map((c: any) => ({
    sid: String(c.sid), name: String(c.approval_requests?.name ?? c.friendly_name ?? ''), language: String(c.language ?? ''),
    status: String(c.approval_requests?.status ?? 'unsubmitted').toLowerCase(), category: String(c.approval_requests?.category ?? ''),
  }));
}
export async function waSender(tw: Tw): Promise<{ sender: string | null; online: boolean | null; inboundOk: boolean | null }> {
  const r = await getJson('https://messaging.twilio.com/v2/Channels/Senders?Channel=whatsapp&PageSize=50', basic(tw));
  if (r.status !== 200) return { sender: null, online: null, inboundOk: null };
  const list = (r.body.senders ?? []) as any[];
  // Nur ein Absender, dessen Eingang bereits auf AlixWork geschaltet ist, kommt in Frage.
  const mine = list.find((s) => s.status === 'ONLINE' && s.webhook?.callback_url === WA_INBOUND) ?? list.find((s) => s.webhook?.callback_url === WA_INBOUND) ?? null;
  if (!mine) return { sender: null, online: false, inboundOk: false };
  return { sender: twilioAddress(mine.sender_id), online: mine.status === 'ONLINE', inboundOk: true };
}

/** Eigene Rückmeldeadresse: richtig signierte Meldung wird angenommen, falsch signierte abgewiesen. Unbekannte Kennung, daher ohne Wirkung. */
async function callbackAuth(tw: Tw): Promise<boolean | null> {
  try {
    const params = { MessageSid: `SM${'0'.repeat(32)}`, MessageStatus: 'delivered' };
    const post = (sig: string) => fetch(TWILIO_CALLBACK, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig }, body: new URLSearchParams(params), signal: AbortSignal.timeout(12000) });
    const bad = await post('ungueltig');
    await bad.body?.cancel();
    if (bad.status !== 401) return false;
    // Geprüft wird mit dem Token genau des Kontos, das auf diesem Kanal sendet.
    const good = await post(await twilioSignature(tw.token, TWILIO_CALLBACK, params));
    await good.body?.cancel();
    return good.status === 200;
  } catch { return null; }
}

export async function collectFacts(admin: any, settings: any, emailFrom: string): Promise<ReadinessFacts> {
  const domain = (/@([^>\s]+)/.exec(emailFrom)?.[1] ?? '').toLowerCase();
  const keys = Boolean(Deno.env.get('LOVABLE_API_KEY') && Deno.env.get('RESEND_API_KEY'));
  const tw = await twilioCfg(admin);
  const waTw = twilioWaCfg();
  const [domains, hooks, unsigned, account, wa, tpl, cb, cbWa, consents, tests] = await Promise.all([
    keys ? getJson(`${RESEND_GW}/domains`, resendHeaders()) : Promise.resolve({ status: 0, body: {} }),
    keys ? getJson(`${RESEND_GW}/webhooks`, resendHeaders()) : Promise.resolve({ status: 0, body: {} }),
    fetch(RESEND_HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(12000) }).then(async (r) => { await r.body?.cancel(); return r.status; }).catch(() => 0),
    tw ? getJson(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}.json`, basic(tw)) : Promise.resolve({ status: 0, body: {} }),
    waTw ? waSender(waTw) : Promise.resolve({ sender: null, online: null, inboundOk: null }),
    waTw ? waTemplates(waTw) : Promise.resolve(null),
    tw ? callbackAuth(tw) : Promise.resolve(null),
    waTw ? (tw && tw.sid === waTw.sid && tw.token === waTw.token ? Promise.resolve(undefined) : callbackAuth(waTw)) : Promise.resolve(null),
    admin.from('whatsapp_consents').select('id', { count: 'exact', head: true }).eq('consent_marketing', true).is('revoked_at', null),
    admin.from('lo_channel_tests').select('channel,status,delivered_at').in('status', ['delivered', 'read']).order('delivered_at', { ascending: false }).limit(30),
  ]);
  const dom = domains.status === 200 ? (domains.body.data ?? []).find((d: any) => String(d.name).toLowerCase() === domain) : undefined;
  const hook = hooks.status === 200 ? (hooks.body.data ?? []).find((h: any) => h.endpoint === RESEND_HOOK) : undefined;
  // Passt der hinterlegte Signaturschlüssel zum Rückmelde-Eintrag beim Anbieter? Nur Vergleich, der Schlüssel wird nie ausgegeben oder gespeichert.
  let webhookSecretOk: boolean | null = null;
  if (hook?.id) {
    const one = await getJson(`${RESEND_GW}/webhooks/${encodeURIComponent(String(hook.id))}`, resendHeaders());
    const remote = typeof one.body?.signing_secret === 'string' ? one.body.signing_secret.trim() : '';
    const local = (Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '').trim();
    webhookSecretOk = one.status === 200 && remote && local ? remote === local : null;
  } else if (hooks.status === 200) webhookSecretOk = false;
  // Antwort-Postfach: nur Anbindungsstand und Zeitpunkt des letzten Abgleichs, keine Inhalte.
  let replyMailbox: ReadinessFacts['email']['replyMailbox'] = null;
  try {
    const { data: st, error: stErr } = await admin.rpc('lo_mail_reply_status');
    if (!stErr && st) replyMailbox = { address: st.mailbox ?? null, connected: st.connected === true, lastRun: st.last_run ?? null };
  } catch { /* nicht prüfbar */ }
  // Gibt es im SMS-Konto bereits eine deutsche Nummer, die SMS empfangen kann? Nur lesen, nichts wird umgestellt.
  let replyNumbers: number | null = null;
  if (tw) {
    const nums = await getJson(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/IncomingPhoneNumbers.json?PageSize=200`, basic(tw));
    if (nums.status === 200) replyNumbers = (nums.body.incoming_phone_numbers ?? []).filter((p: any) => String(p.phone_number).startsWith('+49') && p.capabilities?.sms === true).length;
  }
  let inboundUrlOk: boolean | null = null;
  if (tw && /^\+\d+$/.test(tw.from)) {
    const n = await getJson(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(tw.from)}`, basic(tw));
    inboundUrlOk = n.status === 200 ? (n.body.incoming_phone_numbers ?? []).some((p: any) => p.sms_url === SMS_INBOUND) : null;
  }
  const chosen = tpl && settings.whatsapp_content_sid ? tpl.find((t) => t.sid === settings.whatsapp_content_sid) ?? null : null;
  const proofs: ReadinessFacts['proofs'] = {};
  for (const t of (tests.data ?? []) as any[]) if (!proofs[t.channel as Channel] && t.delivered_at) proofs[t.channel as Channel] = { at: t.delivered_at, status: t.status };
  return {
    email: {
      keys, domain,
      domainVerified: domains.status === 200 ? Boolean(dom && dom.status === 'verified' && dom.capabilities?.sending === 'enabled') : null,
      webhookEnabled: hooks.status === 200 ? Boolean(hook && hook.status === 'enabled' && ['email.delivered', 'email.bounced'].every((e) => (hook.events ?? []).includes(e))) : null,
      webhookSecretOk,
      webhookRejectsUnsigned: unsigned === 0 ? null : unsigned >= 400 && unsigned < 500 && Boolean(Deno.env.get('RESEND_WEBHOOK_SECRET')),
      openTracking: domains.status === 200 ? Boolean(dom?.open_tracking) : null,
      receiving: domains.status === 200 ? dom?.capabilities?.receiving === 'enabled' : null,
      replyMailbox,
    },
    sms: {
      configured: Boolean(tw && tw.from), accountActive: account.status === 200 ? account.body.status === 'active' && account.body.type === 'Full' : null,
      sender: tw?.from || null, inboundUrlOk, callbackAuth: cb, prefixes: Array.isArray(settings.sms_prefixes) ? settings.sms_prefixes : [], replyNumbers,
    },
    whatsapp: {
      sender: wa.sender, senderOnline: wa.online, inboundUrlOk: wa.inboundOk,
      template: chosen ? { sid: chosen.sid, name: chosen.name, status: chosen.status, category: chosen.category } : null,
      callbackAuth: cbWa === undefined ? cb : cbWa, separateAccount: Boolean(tw && waTw && tw.sid !== waTw.sid), marketingConsents: consents.error ? null : consents.count ?? 0,
    },
    testRecipients: settings.test_recipients ?? {}, proofs, now: new Date().toISOString(),
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const unknown = (provider: string): Delivery => ({ result: 'unknown', provider, id: null, error: 'Verbindung zum Anbieter nicht bestätigt; nicht automatisch erneut senden' });

export async function sendEmail(m: { key: string; from: string; replyTo: string; to: string; subject: string; body: string; ref: string; pdf?: { name: string; base64: string }; openPixelUrl?: string | null }): Promise<Delivery> {
  try {
    const unsub = await marketingUnsubscribeUrl(m.to, SERVICE);
    const res = await fetch(`${RESEND_GW}/emails`, {
      method: 'POST',
      headers: { ...resendHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': `last-offer-${m.key}` },
      body: JSON.stringify({
        from: m.from, to: [m.to], reply_to: m.replyTo, subject: m.subject,
        headers: { 'X-Entity-Ref-ID': m.ref, 'List-Unsubscribe': `<${unsub}>` },
        text: `${m.body}\n\n--\nSie möchten keine Angebote mehr per E-Mail erhalten? ${unsub}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;white-space:pre-wrap">${esc(m.body)}</div><p style="font-size:11px;color:#888;margin-top:24px">Sie möchten keine Angebote mehr per E-Mail erhalten? <a href="${esc(unsub)}">Hier abmelden</a></p>${m.openPixelUrl ? `<img src="${esc(m.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0">` : ''}`,
        ...(m.pdf ? { attachments: [{ filename: m.pdf.name, content: m.pdf.base64, content_type: 'application/pdf' }] } : {}),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body?.id) return { result: 'accepted', provider: 'resend', id: String(body.id), error: null, sender: m.from };
    if (res.status >= 400 && res.status < 500) return { result: 'failed', provider: 'resend', id: null, error: `E-Mail-Anbieter hat abgelehnt (${res.status})` };
    return { result: 'unknown', provider: 'resend', id: null, error: `Antwort des E-Mail-Anbieters unklar (${res.status})` };
  } catch { return unknown('resend'); }
}

async function twilioSend(tw: Tw, form: Record<string, string>, label: string, sender: string): Promise<Delivery> {
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/Messages.json`, {
      method: 'POST', headers: { ...basic(tw), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...form, StatusCallback: TWILIO_CALLBACK }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body?.sid) return { result: 'accepted', provider: 'twilio', id: String(body.sid), error: null, sender };
    if (res.status >= 400 && res.status < 500) {
      // 21610: Empfänger hat sich beim Anbieter abgemeldet – Kanal sofort sperren.
      return { result: 'failed', provider: 'twilio', id: null, error: `${label} hat abgelehnt (${res.status}, Code ${body?.code ?? 'unbekannt'})`, optOut: Number(body?.code) === 21610 };
    }
    return { result: 'unknown', provider: 'twilio', id: null, error: `Antwort von ${label} unklar (${res.status})` };
  } catch { return unknown('twilio'); }
}
export function sendSms(tw: Tw, to: string, body: string): Promise<Delivery> {
  return twilioSend(tw, { To: to, From: tw.from, Body: body }, 'SMS-Anbieter', tw.from);
}
/** WhatsApp über Twilio: außerhalb des Servicefensters ausschließlich die genehmigte Vorlage. */
export function sendWhatsapp(tw: Tw, sender: string, to: string, m: { via: 'template'; contentSid: string; variables: Record<string, string> } | { via: 'window'; body: string }): Promise<Delivery> {
  const base = { To: `whatsapp:${to}`, From: `whatsapp:${sender}` };
  return twilioSend(tw, m.via === 'template' ? { ...base, ContentSid: m.contentSid, ContentVariables: JSON.stringify(m.variables) } : { ...base, Body: m.body }, 'WhatsApp', sender);
}

/** Vorlage anlegen und bei WhatsApp zur Prüfung einreichen. Es wird keine Nachricht versendet; genehmigt ist sie erst nach Prüfung durch WhatsApp. */
export async function waTemplateSubmit(tw: Tw, name: string, body: string, samples: Record<string, string>): Promise<{ ok: true; sid: string } | { ok: false; error: string }> {
  try {
    const created = await fetch('https://content.twilio.com/v1/Content', {
      method: 'POST', headers: { ...basic(tw), 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendly_name: name, language: 'de', variables: samples, types: { 'twilio/text': { body } } }),
    });
    const c = await created.json().catch(() => ({}));
    if (!created.ok || !c?.sid) return { ok: false, error: `Vorlage wurde vom Anbieter nicht angelegt (${created.status})` };
    const appr = await fetch(`https://content.twilio.com/v1/Content/${c.sid}/ApprovalRequests/whatsapp`, {
      method: 'POST', headers: { ...basic(tw), 'Content-Type': 'application/json' }, body: JSON.stringify({ name, category: 'MARKETING' }),
    });
    await appr.body?.cancel();
    if (!appr.ok) return { ok: false, error: `Vorlage angelegt, Einreichung zur Prüfung abgelehnt (${appr.status})` };
    return { ok: true, sid: String(c.sid) };
  } catch { return { ok: false, error: 'Anbieter nicht erreichbar; Stand der Vorlage bitte über „Vorlagen prüfen“ ansehen' }; }
}
