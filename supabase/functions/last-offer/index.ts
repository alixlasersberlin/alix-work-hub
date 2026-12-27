// ALIX Last Offer Management – geschützter Serverdienst. Ausschließlich aktive Super Admins.
// Testbereich: es wird garantiert kein Versandanbieter aufgerufen (siehe deliver()).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import '../_shared/global-bcc.ts';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { loadTwilioConfig } from '../_shared/twilio-config.ts';
import { reserveSmsSend } from '../_shared/sms-limit.ts';
import {
  addDaysIso, berlinToday, isoPlusDays, channelGate, CHANNELS, contactFor, DEFAULT_TEMPLATES, fmtDate, fmtMoney, isOpenOffer, linkToken, priceOffer,
  renderTemplate, testProviderOutcome, TEXT_LIMIT, type Channel, type DiscountSpec, type PriceResult, type TemplateVars,
} from '../_shared/last-offer-rules.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_ORIGIN = 'https://app.alixwork.de';
const BUCKET = 'last-offer-docs';
const LIVE_PHRASE = 'PRODUKTIVVERSAND FREIGEBEN';
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const uuid = z.string().uuid();
const specSchema = z.object({
  mode: z.enum(['pct', 'eur', 'final', 'none']),
  value: z.number().finite().nonnegative().max(10_000_000).optional(),
  basis: z.enum(['net', 'gross']).optional(),
  lineOverrides: z.record(z.string().max(80), z.object({ mode: z.enum(['pct', 'eur']), value: z.number().finite().nonnegative().max(10_000_000) })).optional(),
});
const channelSchema = z.enum(['email', 'whatsapp', 'sms']);

type Original = {
  id: string; number: string; date: string | null; customerId: string | null; name: string; email: string | null; phone: string | null;
  payload: any; tenantId: string | null; tenantCode: string | null; country: string | null; device: string | null; advisor: string | null;
  currency: 'EUR' | 'CHF'; rowGross: number; open: boolean;
};

async function loadOriginals(caller: any, test: boolean, ids: string[]): Promise<Map<string, Original>> {
  const out = new Map<string, Original>();
  if (!ids.length) return out;
  if (test) {
    const { data, error } = await admin.from('lo_test_originals').select('*').in('id', ids);
    if (error) throw new Error('Testangebote nicht lesbar');
    for (const r of data ?? []) out.set(r.id, {
      id: r.id, number: r.offer_number, date: r.offer_date, customerId: null, name: r.customer_name, email: r.customer_email, phone: r.customer_phone,
      payload: r.payload, tenantId: null, tenantCode: 'TEST', country: r.country, device: r.device, advisor: r.advisor,
      currency: r.payload?.currency === 'CHF' ? 'CHF' : 'EUR', rowGross: Number(r.total_gross), open: true,
    });
    return out;
  }
  // Echte Angebote werden mit den Rechten des angemeldeten Super Admins gelesen.
  const { data, error } = await caller.from('offers')
    .select('id,offer_number,offer_date,customer_id,customer_name,customer_email,status,accepted_at,declined_at,signed_at,signature_signed_at,payload,total_gross,tenant_id')
    .in('id', ids);
  if (error) throw new Error('Angebote nicht lesbar');
  const rows = data ?? [];
  const numbers = rows.map((r: any) => r.offer_number);
  const custIds = [...new Set(rows.map((r: any) => r.customer_id).filter(Boolean))];
  const [{ data: outcomes }, { data: customers }, { data: tenants }] = await Promise.all([
    caller.from('offer_outcomes').select('offer_number,outcome').in('offer_number', numbers),
    custIds.length ? caller.from('customers').select('id,email,phone,accounting_region,billing_address,company_name,contact_name').in('id', custIds) : Promise.resolve({ data: [] }),
    admin.from('tenants').select('id,code'),
  ]);
  const oc = new Map((outcomes ?? []).map((o: any) => [o.offer_number, o.outcome]));
  const cu = new Map((customers ?? []).map((c: any) => [c.id, c]));
  const tn = new Map((tenants ?? []).map((t: any) => [t.id, t.code]));
  for (const r of rows as any[]) {
    const c: any = r.customer_id ? cu.get(r.customer_id) : null;
    const lines = Array.isArray(r.payload?.lines) ? r.payload.lines : [];
    out.set(r.id, {
      id: r.id, number: r.offer_number, date: r.offer_date, customerId: r.customer_id,
      name: r.customer_name || c?.company_name || c?.contact_name || r.payload?.customer?.company_name || 'Kunde',
      email: c?.email || r.customer_email || null, phone: c?.phone || r.payload?.customer?.phone || null,
      payload: r.payload ?? {}, tenantId: r.tenant_id, tenantCode: tn.get(r.tenant_id) ?? null,
      country: c?.billing_address?.country ?? null, device: lines[0]?.name ?? null, advisor: r.payload?.salesAdvisor ?? null,
      currency: c?.accounting_region === 'CH' ? 'CHF' : 'EUR', rowGross: Number(r.total_gross), open: isOpenOffer(r, oc.get(r.offer_number)),
    });
  }
  return out;
}

function price(o: Original, spec: DiscountSpec): PriceResult | { ok: false; error: string } {
  if (!o.open) return { ok: false, error: 'Angebot ist nicht mehr offen' };
  if (o.tenantCode === 'AT') return { ok: false, error: 'Mandant Alix Austria ist für neue Belege gesperrt' };
  const p = priceOffer({ priceMode: o.payload?.priceMode, lines: o.payload?.lines, paymentDiscount: o.payload?.payment?.discount, currency: o.currency }, spec);
  if (!p.ok) return p;
  if (Math.abs(p.oldGross - o.rowGross) > 0.05) return { ok: false, error: 'Gespeicherter Angebotspreis weicht von den Positionen ab – bitte Originalangebot prüfen' };
  return p;
}

async function providerState() {
  let sms = false;
  try {
    const cfg = await loadTwilioConfig(admin as any, { sid: Deno.env.get('TWILIO_ACCOUNT_SID') ?? '', token: Deno.env.get('TWILIO_AUTH_TOKEN') ?? '', from: Deno.env.get('TWILIO_SMS_FROM_NUMBER') ?? '' });
    sms = Boolean(cfg.sid && cfg.token && cfg.from);
  } catch { sms = false; }
  return {
    email: Boolean(Deno.env.get('LOVABLE_API_KEY') && Deno.env.get('RESEND_API_KEY')),
    sms,
    whatsapp: Boolean(Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') && Deno.env.get('WHATSAPP_ACCESS_TOKEN')),
  };
}

async function gates(test: boolean, settings: any, providers: Record<Channel, boolean>, o: { email: string | null; phone: string | null }, hasPdf: boolean) {
  const res: Record<string, { ok: boolean; reason?: string; recipient: string | null; via?: string }> = {};
  let waTemplate = false;
  if (!test && settings.whatsapp_template_name) {
    const { data } = await admin.from('whatsapp_templates').select('id').eq('meta_template_name', settings.whatsapp_template_name).eq('is_active', true).ilike('meta_template_status', 'approved').limit(1);
    waTemplate = Boolean(data?.length);
  }
  for (const channel of CHANNELS) {
    const recipient = contactFor(channel, o.email, o.phone);
    let hasPermission = false, optedOut = false, waWindow = false;
    if (recipient) {
      const { data: perm } = await admin.from('lo_permissions').select('id').eq('is_test', test).eq('channel', channel).eq('contact', recipient).is('revoked_at', null).limit(1);
      hasPermission = Boolean(perm?.length);
      if (!test) {
        if (channel === 'email') {
          const [{ data: u, error: e1 }, { data: s, error: e2 }] = await Promise.all([
            admin.from('mail_unsubscribes').select('id').ilike('email', recipient).limit(1),
            admin.from('suppressed_emails').select('id').ilike('email', recipient).limit(1),
          ]);
          optedOut = Boolean(e1 || e2 || u?.length || s?.length); // Sperrliste nicht lesbar = gesperrt
        } else if (channel === 'whatsapp') {
          const { data: c, error } = await admin.from('whatsapp_consents').select('consent_marketing,revoked_at').eq('phone_number', recipient).limit(5);
          optedOut = Boolean(error || (c ?? []).some((x: any) => x.revoked_at));
          if (!hasPermission) hasPermission = (c ?? []).some((x: any) => x.consent_marketing === true && !x.revoked_at);
          const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
          const { data: inbound } = await admin.from('whatsapp_messages').select('id').eq('phone_number', recipient).in('direction', ['inbound', 'in']).gte('created_at', since).limit(1);
          waWindow = Boolean(inbound?.length);
        }
      }
    }
    const g = channelGate({ channel, isTest: test, liveEnabled: settings.live_enabled === true, recipient, hasPermission, optedOut, providerConfigured: providers[channel], waTemplateApproved: waTemplate, waServiceWindow: waWindow, withPdf: channel === 'email', hasPdf });
    res[channel] = g.ok ? { ok: true, recipient, via: g.via } : { ok: false, reason: g.reason, recipient };
  }
  return res;
}

async function audit(userId: string, action: string, recordId: string | null, details: Record<string, unknown>) {
  const { error } = await admin.from('audit_logs').insert({ user_id: userId, action: `last_offer_${action}`, module: 'last_offer', record_id: recordId, details });
  return !error;
}
async function event(offerId: string | null, isTest: boolean, kind: string, actor: string, detail: Record<string, unknown>, messageId: string | null = null) {
  await admin.from('lo_events').insert({ lo_offer_id: offerId, message_id: messageId, is_test: isTest, kind, source: 'admin', actor, detail });
}

function templateVars(lo: any, link: string): TemplateVars {
  const pct = lo.old_net > 0 ? Math.round((Number(lo.extra_discount_net) / Number(lo.old_net)) * 1000) / 10 : 0;
  return {
    kunde: lo.customer_name ?? '', produkt: lo.device ?? 'Ihr Angebot', alter_preis: fmtMoney(lo.old_gross, lo.currency),
    rabatt: `${String(pct).replace('.', ',')} %`, neuer_preis: fmtMoney(lo.new_gross, lo.currency), ersparnis: fmtMoney(lo.savings_gross, lo.currency),
    gueltig_bis: fmtDate(lo.valid_until), link, nummer: lo.lo_number, original: lo.original_offer_number,
  };
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

type Delivery = { result: 'accepted' | 'failed' | 'unknown'; provider: string; id: string | null; error: string | null };

/** Einziger Ort mit Anbieteraufrufen. Testvorgänge kehren vorher zurück und erreichen nie einen Anbieter. */
async function deliver(lo: any, msg: { id: string; channel: Channel; recipient: string; subject: string | null; body: string }, via: string | undefined, settings: any, userId: string): Promise<Delivery> {
  if (lo.is_test !== false) {
    const result = testProviderOutcome(msg.recipient);
    return { result, provider: 'test', id: result === 'accepted' ? `TEST-${msg.id}` : null, error: result === 'failed' ? 'Simulierter Anbieterfehler (Test)' : result === 'unknown' ? 'Simulierte unklare Antwort (Test)' : null };
  }
  if (settings.live_enabled !== true) return { result: 'failed', provider: 'none', id: null, error: 'Produktivversand nicht freigegeben' };
  try {
    if (msg.channel === 'email') {
      const { data: file, error: dl } = await admin.storage.from(BUCKET).download(lo.pdf_path);
      if (dl || !file) return { result: 'failed', provider: 'resend', id: null, error: 'PDF nicht lesbar; nichts gesendet' };
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${Deno.env.get('LOVABLE_API_KEY')}`, 'X-Connection-Api-Key': Deno.env.get('RESEND_API_KEY') ?? '', 'Content-Type': 'application/json', 'Idempotency-Key': `last-offer-${msg.id}` },
        body: JSON.stringify({
          from: 'Alix Lasers ® <vertrieb@alixwork.de>', to: [msg.recipient], reply_to: 'rde@alix-lasers.com', subject: msg.subject,
          text: msg.body, html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;white-space:pre-wrap">${esc(msg.body)}</div>`,
          attachments: [{ filename: `${lo.lo_number}.pdf`, content: btoa(bin), content_type: 'application/pdf' }],
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.id) return { result: 'accepted', provider: 'resend', id: String(body.id), error: null };
      if (res.status >= 400 && res.status < 500) return { result: 'failed', provider: 'resend', id: null, error: `E-Mail-Anbieter hat abgelehnt (${res.status})` };
      return { result: 'unknown', provider: 'resend', id: null, error: `Antwort des E-Mail-Anbieters unklar (${res.status})` };
    }
    if (msg.channel === 'sms') {
      const cfg = await loadTwilioConfig(admin as any, { sid: Deno.env.get('TWILIO_ACCOUNT_SID') ?? '', token: Deno.env.get('TWILIO_AUTH_TOKEN') ?? '', from: Deno.env.get('TWILIO_SMS_FROM_NUMBER') ?? '' });
      if (!cfg.sid || !cfg.token || !cfg.from) return { result: 'failed', provider: 'twilio', id: null, error: 'SMS-Anbieter nicht eingerichtet' };
      const limit = await reserveSmsSend(admin as any, userId, msg.recipient);
      if (limit) return { result: 'failed', provider: 'twilio', id: null, error: 'SMS-Versandlimit erreicht oder nicht prüfbar; nichts gesendet' };
      const form = new URLSearchParams({ To: msg.recipient, From: cfg.from, Body: msg.body, StatusCallback: `${URL_}/functions/v1/last-offer-public?a=twilio` });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cfg.sid}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${btoa(`${cfg.sid}:${cfg.token}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.sid) return { result: 'accepted', provider: 'twilio', id: String(body.sid), error: null };
      if (res.status >= 400 && res.status < 500) return { result: 'failed', provider: 'twilio', id: null, error: `SMS-Anbieter hat abgelehnt (${res.status}, Code ${body?.code ?? 'unbekannt'})` };
      return { result: 'unknown', provider: 'twilio', id: null, error: `Antwort des SMS-Anbieters unklar (${res.status})` };
    }
    // WhatsApp: nur genehmigte Vorlage oder offenes Servicefenster (vorher geprüft)
    const to = msg.recipient.replace(/^\+/, '');
    const payload = via === 'template'
      ? { messaging_product: 'whatsapp', to, type: 'template', template: { name: settings.whatsapp_template_name, language: { code: 'de' }, components: [{ type: 'body', parameters: [lo.customer_name ?? '', fmtMoney(lo.new_gross, lo.currency), fmtMoney(lo.old_gross, lo.currency), fmtDate(lo.valid_until), msg.body.match(/https:\/\/\S+/)?.[0] ?? ''].map((text) => ({ type: 'text', text })) }] } }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: msg.body } };
    const res = await fetch(`https://graph.facebook.com/v20.0/${Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('WHATSAPP_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    const id = body?.messages?.[0]?.id;
    if (res.ok && id) return { result: 'accepted', provider: 'whatsapp', id: String(id), error: null };
    if (res.status >= 400 && res.status < 500) return { result: 'failed', provider: 'whatsapp', id: null, error: `WhatsApp hat abgelehnt (${res.status})` };
    return { result: 'unknown', provider: 'whatsapp', id: null, error: `Antwort von WhatsApp unklar (${res.status})` };
  } catch {
    // Verbindung abgebrochen: Zustellung ungeklärt, deshalb niemals automatisch erneut senden.
    return { result: 'unknown', provider: msg.channel === 'email' ? 'resend' : msg.channel === 'sms' ? 'twilio' : 'whatsapp', id: null, error: 'Verbindung zum Anbieter nicht bestätigt; nicht automatisch erneut senden' };
  }
}

const TEST_SEED = [
  ['0001', 'Teststudio Aurora', 'ok', 14, 'Alix BlueIce Smart KI', 29900, 19, 0, 'gross', 'Deutschland'],
  ['0002', 'Teststudio Belle', 'ok', 2, 'Alix G15 PRO', 17731, 19, 500, 'gross', 'Deutschland'],
  ['0003', 'Teststudio Cara', 'fail', 3, 'Alix BodyGlow', 8900, 19, 0, 'net', 'Deutschland'],
  ['0004', 'Teststudio Diva', 'unknown', 5, 'Alix Twin', 39600, 19, 9400, 'gross', 'Deutschland'],
  ['0005', 'Teststudio Elan', 'ok', 7, 'Alix BlueIce Smart KI', 24900, 0, 0, 'net', 'Schweiz'],
  ['0006', 'Teststudio Fee', 'ok', 30, 'Alix G15 PRO', 14900, 19, 0, 'net', 'Deutschland'],
  ['0007', 'Teststudio Gloria', 'ok', 45, 'Alix BodyGlow', 9900, 20, 0, 'gross', 'Österreich (Test)'],
  ['0008', 'Teststudio Helena', 'ok', 60, 'Alix Twin', 33600, 19, 1000, 'gross', 'Deutschland'],
] as const;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const access = await requireCallerAccess(req, corsHeaders, ['Super Admin']);
  if ('response' in access) return access.response;
  if (!access.roles.includes('Super Admin')) return json({ error: 'Forbidden' }, 403);
  const userId = access.user.id;
  const body = await req.json().catch(() => null);
  const action = typeof body?.action === 'string' ? body.action : '';
  try {
    const { data: settings, error: se } = await admin.from('lo_settings').select('*').eq('id', true).single();
    if (se || !settings) return json({ error: 'Einstellungen nicht verfügbar' }, 503);
    const templates = { ...DEFAULT_TEMPLATES, ...(settings.templates ?? {}) } as typeof DEFAULT_TEMPLATES;

    if (action === 'state') {
      return json({ settings: { ...settings, templates }, providers: await providerState(), live_phrase: LIVE_PHRASE });
    }

    if (action === 'tick') {
      const { data, error } = await admin.rpc('lo_tick');
      if (error) return json({ error: 'Abgleich fehlgeschlagen' }, 500);
      return json({ ok: true, result: data });
    }

    if (action === 'seed_test') {
      const today = new Date();
      const rows = TEST_SEED.map(([n, name, tag, age, device, rate, tax, disc, mode, country]) => {
        const lines = [{ id: `t${n}-1`, name: device, sku: `test-${n}`, quantity: 1, rate, tax_percentage: tax }, { id: `t${n}-2`, name: 'Einweisung (Test)', quantity: 1, rate: 0, tax_percentage: tax }];
        const p = priceOffer({ priceMode: mode, lines, paymentDiscount: disc }, { mode: 'pct', value: 1 });
        if (!p.ok) throw new Error('Testdaten fehlerhaft');
        return {
          offer_number: `TEST-ANG-${n}`, offer_date: addDaysIso(today, -age), customer_name: name,
          customer_email: `${tag}-${n}@example.invalid`, customer_phone: tag === 'fail' ? `+4915500009900` : tag === 'unknown' ? '+4915500009800' : `+49155000${n}00`,
          country, device, advisor: 'Testberater', payload: { priceMode: mode, lines, payment: { discount: disc, type: 'Direktkauf' }, currency: country === 'Schweiz' ? 'CHF' : 'EUR', salesAdvisor: 'Testberater' },
          total_net: p.oldNet, total_tax: p.oldTax, total_gross: p.oldGross, created_by: userId,
        };
      });
      const { error } = await admin.from('lo_test_originals').upsert(rows, { onConflict: 'offer_number', ignoreDuplicates: true });
      if (error) return json({ error: 'Testdaten konnten nicht angelegt werden' }, 500);
      await audit(userId, 'seed_test', null, { count: rows.length, is_test: true });
      return json({ ok: true, count: rows.length });
    }

    if (action === 'preview' || action === 'create') {
      const parsed = z.object({
        test: z.boolean(),
        items: z.array(z.object({ offer_id: uuid, spec: specSchema })).min(1).max(action === 'create' ? 25 : 200),
        batch_id: uuid.optional(), reason: z.string().trim().min(3).max(500).optional(),
        valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }).safeParse(body);
      if (!parsed.success) return json({ error: 'Ungültige Eingabe', fields: parsed.error.flatten().fieldErrors }, 400);
      const { test, items } = parsed.data;
      const originals = await loadOriginals(access.caller, test, items.map((i) => i.offer_id));
      const providers = await providerState();
      if (action === 'preview') {
        const out = [];
        for (const it of items) {
          const o = originals.get(it.offer_id);
          if (!o) { out.push({ offer_id: it.offer_id, ok: false, error: 'Angebot nicht zugänglich' }); continue; }
          const p = price(o, it.spec as DiscountSpec);
          out.push({ offer_id: o.id, number: o.number, customer: o.name, ...(p.ok ? { ok: true, price: p } : { ok: false, error: p.error }), channels: await gates(test, settings, providers, o, true) });
        }
        return json({ items: out });
      }
      const { batch_id, reason, valid_until } = parsed.data;
      if (!batch_id || !reason || !valid_until) return json({ error: 'Vorgangskennung, Grund und Gültigkeit sind erforderlich' }, 400);
      const today = berlinToday();
      if (valid_until < today || valid_until > isoPlusDays(today, 90)) return json({ error: 'Gültigkeit muss zwischen heute und 90 Tagen liegen' }, 400);
      const created = [];
      for (const it of items) {
        const o = originals.get(it.offer_id);
        if (!o) { created.push({ offer_id: it.offer_id, ok: false, error: 'Angebot nicht zugänglich' }); continue; }
        const p = price(o, it.spec as DiscountSpec);
        if (!p.ok) { created.push({ offer_id: o.id, number: o.number, ok: false, error: p.error }); continue; }
        // Idempotent je Auswahlvorgang: derselbe Vorgang legt kein zweites Sonderangebot an.
        const { data: existing } = await admin.from('lo_offers').select('*').eq('original_offer_id', o.id).eq('batch_id', batch_id).maybeSingle();
        let row = existing;
        if (!row) {
          const { data: nr, error: ne } = await admin.rpc('lo_next_number');
          if (ne || !nr) { created.push({ offer_id: o.id, number: o.number, ok: false, error: 'Nummer nicht verfügbar' }); continue; }
          const { data: ins, error: ie } = await admin.from('lo_offers').insert({
            lo_number: nr, is_test: test, original_offer_id: o.id, original_offer_number: o.number, customer_id: o.customerId, customer_name: o.name,
            customer_email: o.email, customer_phone: o.phone, tenant_id: o.tenantId, country: o.country, device: o.device, advisor: o.advisor, batch_id,
            currency: p.currency, old_net: p.oldNet, old_tax: p.oldTax, old_gross: p.oldGross, existing_discount_gross: p.existingDiscountGross,
            extra_discount_net: p.extraDiscountNet, new_net: p.newNet, new_tax: p.newTax, new_gross: p.newGross, savings_gross: p.savingsGross,
            discount_spec: it.spec, lines: p.lines, payload: o.payload, reason, valid_until, responsible_user_id: userId, created_by: userId,
            link_expires_at: new Date(Date.now() + settings.link_ttl_days * 86400_000).toISOString(),
          }).select('*').single();
          if (ie || !ins) {
            created.push({ offer_id: o.id, number: o.number, ok: false, error: ie?.code === '23505' ? 'Für dieses Angebot läuft bereits ein Sonderangebot' : 'Sonderangebot konnte nicht angelegt werden' });
            continue;
          }
          row = ins;
          await event(row.id, test, 'created', userId, { original: o.number, lo_number: row.lo_number, old_gross: p.oldGross, new_gross: p.newGross, extra_discount_net: p.extraDiscountNet, savings_gross: p.savingsGross, spec: it.spec, reason, valid_until });
          await audit(userId, 'created', row.id, { lo_number: row.lo_number, original: o.number, is_test: test, new_gross: p.newGross, old_gross: p.oldGross });
        }
        const path = `${test ? 'test' : 'live'}/${row.id}/${row.lo_number}.pdf`;
        const { data: up, error: upErr } = row.pdf_path ? { data: null, error: null } : await admin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
        if (!row.pdf_path && (upErr || !up?.token)) { created.push({ offer_id: o.id, number: o.number, ok: false, lo: row, error: 'Sonderangebot angelegt, PDF-Ablage nicht verfügbar – bitte erneut anlegen (keine Dublette)' }); continue; }
        created.push({ offer_id: o.id, ok: true, lo: row, upload: up ? { path, token: up.token } : null });
      }
      return json({ items: created });
    }

    if (action === 'pdf_done') {
      const p = z.object({ id: uuid, sha256: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: lo } = await admin.from('lo_offers').select('id,lo_number,is_test,pdf_path').eq('id', p.data.id).maybeSingle();
      if (!lo) return json({ error: 'Nicht gefunden' }, 404);
      if (lo.pdf_path) return json({ ok: true });
      const path = `${lo.is_test ? 'test' : 'live'}/${lo.id}/${lo.lo_number}.pdf`;
      const { data: file, error } = await admin.storage.from(BUCKET).download(path);
      if (error || !file) return json({ error: 'PDF wurde nicht hochgeladen' }, 409);
      const buf = await file.arrayBuffer();
      const head = new TextDecoder().decode(new Uint8Array(buf).subarray(0, 5));
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (head !== '%PDF-' || hash !== p.data.sha256) return json({ error: 'PDF-Prüfung fehlgeschlagen' }, 409);
      await admin.from('lo_offers').update({ pdf_path: path, pdf_sha256: hash }).eq('id', lo.id).is('pdf_path', null);
      await event(lo.id, lo.is_test, 'pdf_stored', userId, { sha256: hash, bytes: buf.byteLength });
      return json({ ok: true });
    }

    if (action === 'pdf_url') {
      const p = z.object({ id: uuid }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: lo } = await admin.from('lo_offers').select('id,is_test,pdf_path').eq('id', p.data.id).maybeSingle();
      if (!lo?.pdf_path) return json({ error: 'Kein PDF vorhanden' }, 404);
      const { data } = await admin.storage.from(BUCKET).createSignedUrl(lo.pdf_path, 120);
      if (!data?.signedUrl) return json({ error: 'PDF nicht verfügbar' }, 500);
      await event(lo.id, lo.is_test, 'pdf_viewed', userId, {});
      return json({ url: data.signedUrl });
    }

    if (action === 'send_preview' || action === 'send') {
      const p = z.object({
        id: uuid, confirm: z.boolean().optional(),
        channels: z.array(z.object({ channel: channelSchema, subject: z.string().max(200).optional(), body: z.string().min(1).max(8000) })).min(1).max(3),
      }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe', fields: p.error.flatten().fieldErrors }, 400);
      if (new Set(p.data.channels.map((c) => c.channel)).size !== p.data.channels.length) return json({ error: 'Kanal doppelt gewählt' }, 400);
      const { data: lo } = await admin.from('lo_offers').select('*').eq('id', p.data.id).maybeSingle();
      if (!lo) return json({ error: 'Nicht gefunden' }, 404);
      const link = `${APP_ORIGIN}/sonderangebot/${await linkToken(SERVICE, lo.id, lo.link_nonce)}`;
      const vars = templateVars(lo, link);
      const g = await gates(lo.is_test, settings, await providerState(), { email: lo.customer_email, phone: lo.customer_phone }, Boolean(lo.pdf_path));
      const prepared = p.data.channels.map((c) => {
        const text = renderTemplate(c.body, vars);
        const subject = c.channel === 'email' ? renderTemplate(c.subject ?? templates.email.subject, vars) : null;
        let error: string | null = null;
        if (!text.ok) error = text.error;
        else if (subject && !subject.ok) error = subject.error;
        else if (text.text.length > TEXT_LIMIT[c.channel]) error = `Text zu lang (maximal ${TEXT_LIMIT[c.channel]} Zeichen)`;
        else if (c.channel !== 'email' && !text.text.includes(link)) error = 'Der geschützte Link {{link}} fehlt im Text';
        return { channel: c.channel as Channel, gate: g[c.channel], error, body: text.ok ? text.text : '', subject: subject && subject.ok ? subject.text : null };
      });
      if (action === 'send_preview') return json({ lo_number: lo.lo_number, is_test: lo.is_test, channels: prepared });
      if (p.data.confirm !== true) return json({ error: 'Versand muss ausdrücklich bestätigt werden' }, 400);
      const results = [];
      for (const c of prepared) {
        if (c.error) { results.push({ channel: c.channel, status: 'invalid', error: c.error }); continue; }
        if (!c.gate.ok || !c.gate.recipient) {
          await admin.from('lo_messages').insert({ lo_offer_id: lo.id, is_test: lo.is_test, channel: c.channel, recipient: c.gate.recipient ?? '–', subject: c.subject, body: c.body, status: 'blocked', block_reason: c.gate.reason, created_by: userId });
          await event(lo.id, lo.is_test, 'send_blocked', userId, { channel: c.channel, reason: c.gate.reason });
          results.push({ channel: c.channel, status: 'blocked', error: c.gate.reason });
          continue;
        }
        // Atomare Reservierung: gibt es schon eine laufende/angenommene Nachricht, wird nichts gesendet.
        const { data: mid, error: re } = await admin.rpc('lo_reserve_message', { p_offer: lo.id, p_channel: c.channel, p_recipient: c.gate.recipient, p_subject: c.subject, p_body: c.body, p_with_pdf: c.channel === 'email', p_actor: userId });
        if (re) { results.push({ channel: c.channel, status: 'rejected', error: /LO_EXPIRED/.test(re.message) ? 'Sonderangebot ist abgelaufen' : /LO_CLOSED/.test(re.message) ? 'Vorgang ist abgeschlossen' : /LO_LINK_REVOKED/.test(re.message) ? 'Link wurde widerrufen' : 'Reservierung fehlgeschlagen' }); continue; }
        if (!mid) { results.push({ channel: c.channel, status: 'duplicate', error: 'Bereits gesendet oder in Bearbeitung – kein Doppelversand' }); continue; }
        if (!(await audit(userId, 'send_requested', lo.id, { message_id: mid, channel: c.channel, is_test: lo.is_test }))) {
          await admin.rpc('lo_message_result', { p_message: mid, p_result: 'failed', p_provider: 'none', p_provider_id: null, p_error: 'Versandprotokoll nicht speicherbar; nichts gesendet' });
          results.push({ channel: c.channel, status: 'failed', error: 'Versandprotokoll nicht speicherbar; nichts gesendet' });
          continue;
        }
        const d = await deliver(lo, { id: mid, channel: c.channel, recipient: c.gate.recipient, subject: c.subject, body: c.body }, c.gate.via, settings, userId);
        await admin.rpc('lo_message_result', { p_message: mid, p_result: d.result, p_provider: d.provider, p_provider_id: d.id, p_error: d.error });
        await audit(userId, 'send_result', lo.id, { message_id: mid, channel: c.channel, result: d.result, provider: d.provider, is_test: lo.is_test });
        if (d.result === 'accepted' && !lo.is_test && lo.customer_id) {
          // Kundenakte: neutraler Eintrag ohne Preise, damit andere Rollen keine Konditionen sehen.
          await admin.from('customer_communication_log').insert({ customer_id: lo.customer_id, channel: c.channel, direction: 'outbound', subject: `Sonderangebot ${lo.lo_number} zu ${lo.original_offer_number}`, preview: 'Letztes Sonderangebot versendet (Details nur für Super Admin).', reference_table: 'lo_messages', reference_id: mid, created_by: userId, metadata: { module: 'last_offer' } });
        }
        results.push({ channel: c.channel, status: d.result, message_id: mid, error: d.error });
      }
      return json({ ok: true, results });
    }

    if (action === 'simulate_event') {
      const p = z.object({ message_id: uuid, kind: z.enum(['delivered', 'opened', 'read', 'failed', 'accepted', 'reply']), event_key: z.string().min(1).max(80) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: m } = await admin.from('lo_messages').select('id,lo_offer_id,is_test,channel,provider,provider_message_id').eq('id', p.data.message_id).maybeSingle();
      if (!m || m.is_test !== true || m.provider !== 'test') return json({ error: 'Simulation ist nur für Testnachrichten erlaubt' }, 403);
      if (p.data.kind === 'reply') {
        const { data } = await admin.rpc('lo_reply', { p_offer: m.lo_offer_id, p_channel: m.channel, p_at: new Date().toISOString(), p_source: 'customer', p_actor: null, p_detail: { simulated: true }, p_dedupe: `test-reply:${m.id}:${p.data.event_key}` });
        return json({ ok: true, result: data });
      }
      if (!m.provider_message_id) return json({ error: 'Nachricht wurde vom Testanbieter nicht angenommen' }, 409);
      const { data } = await admin.rpc('lo_provider_event', { p_provider: 'test', p_provider_id: m.provider_message_id, p_kind: p.data.kind, p_event_key: p.data.event_key, p_at: new Date().toISOString(), p_detail: { simulated: true } });
      return json({ ok: true, result: data });
    }

    if (action === 'permission_set') {
      const p = z.object({ test: z.boolean(), entries: z.array(z.object({ customer_id: uuid.nullable().optional(), channel: channelSchema, contact: z.string().min(3).max(254), basis: z.enum(['einwilligung', 'bestandskunde', 'angebotsanfrage']), evidence: z.string().trim().min(5).max(1000) })).min(1).max(200) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe', fields: p.error.flatten().fieldErrors }, 400);
      let saved = 0; const errors: string[] = [];
      for (const e of p.data.entries) {
        const contact = contactFor(e.channel, e.contact, e.contact);
        if (!contact) { errors.push(`${e.contact}: ungültig`); continue; }
        if (!p.data.test) {
          // Nachweise nur für Kontaktdaten, die tatsächlich bei einem Kunden hinterlegt sind.
          const { data: c } = e.customer_id ? await access.caller.from('customers').select('id,email,phone').eq('id', e.customer_id).maybeSingle() : { data: null };
          if (!c || contactFor(e.channel, c.email, c.phone) !== contact) { errors.push(`${e.contact}: gehört nicht zum Kunden`); continue; }
        }
        const { error } = await admin.from('lo_permissions').insert({ is_test: p.data.test, customer_id: e.customer_id ?? null, channel: e.channel, contact, basis: e.basis, evidence: e.evidence, recorded_by: userId });
        if (error && error.code !== '23505') { errors.push(`${e.contact}: nicht gespeichert`); continue; }
        if (!error) { saved++; await audit(userId, 'permission_recorded', null, { channel: e.channel, basis: e.basis, customer_id: e.customer_id ?? null, is_test: p.data.test }); }
      }
      return json({ ok: true, saved, errors });
    }
    if (action === 'permission_revoke') {
      const p = z.object({ id: uuid, reason: z.string().trim().min(3).max(500) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { error } = await admin.from('lo_permissions').update({ revoked_at: new Date().toISOString(), revoked_by: userId, revoke_reason: p.data.reason }).eq('id', p.data.id).is('revoked_at', null);
      if (error) return json({ error: 'Widerruf nicht gespeichert' }, 500);
      await audit(userId, 'permission_revoked', p.data.id, { reason: p.data.reason });
      return json({ ok: true });
    }

    if (['reply_assign', 'close', 'followup_done', 'revoke_link'].includes(action)) {
      const p = z.object({ id: uuid, channel: z.enum(['email', 'whatsapp', 'sms', 'portal', 'telefon']).optional(), outcome: z.enum(['accepted', 'order', 'declined', 'withdrawn']).optional(), note: z.string().trim().max(1000).optional(), revenue_gross: z.number().finite().nonnegative().max(10_000_000).optional() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: lo } = await admin.from('lo_offers').select('id,is_test,lo_number').eq('id', p.data.id).maybeSingle();
      if (!lo) return json({ error: 'Nicht gefunden' }, 404);
      let result: unknown = null; let err: any = null;
      if (action === 'reply_assign') {
        if (!p.data.channel) return json({ error: 'Kanal fehlt' }, 400);
        ({ data: result, error: err } = await admin.rpc('lo_reply', { p_offer: lo.id, p_channel: p.data.channel, p_at: new Date().toISOString(), p_source: 'admin', p_actor: userId, p_detail: { note: p.data.note ?? null, manual: true }, p_dedupe: `manual-reply:${lo.id}` }));
      } else if (action === 'close') {
        if (!p.data.outcome) return json({ error: 'Ergebnis fehlt' }, 400);
        ({ data: result, error: err } = await admin.rpc('lo_close', { p_offer: lo.id, p_outcome: p.data.outcome, p_reason: p.data.note ?? null, p_actor: userId, p_source: 'admin', p_revenue: p.data.revenue_gross ?? null }));
      } else if (action === 'followup_done') {
        ({ data: result, error: err } = await admin.rpc('lo_followup_done', { p_offer: lo.id, p_note: p.data.note ?? null, p_actor: userId }));
      } else {
        ({ error: err } = await admin.from('lo_offers').update({ link_revoked_at: new Date().toISOString() }).eq('id', lo.id).is('link_revoked_at', null));
        await event(lo.id, lo.is_test, 'link_revoked', userId, { note: p.data.note ?? null });
        result = 'revoked';
      }
      if (err) return json({ error: 'Aktion fehlgeschlagen' }, 500);
      await audit(userId, action, lo.id, { lo_number: lo.lo_number, result, is_test: lo.is_test, outcome: p.data.outcome ?? null });
      return json({ ok: true, result });
    }

    if (action === 'settings_update') {
      const tpl = z.object({ subject: z.string().max(200).optional(), body: z.string().min(1).max(8000) });
      const p = z.object({
        default_validity_days: z.number().int().min(1).max(90).optional(), link_ttl_days: z.number().int().min(1).max(60).optional(),
        whatsapp_template_name: z.string().trim().max(120).nullable().optional(),
        templates: z.object({ email: tpl.optional(), whatsapp: tpl.optional(), sms: tpl.optional() }).optional(),
        live_enabled: z.boolean().optional(), confirm_phrase: z.string().optional(),
      }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe', fields: p.error.flatten().fieldErrors }, 400);
      const patch: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() };
      for (const k of ['default_validity_days', 'link_ttl_days', 'whatsapp_template_name'] as const) if (p.data[k] !== undefined) patch[k] = p.data[k];
      if (p.data.templates) patch.templates = { ...(settings.templates ?? {}), ...p.data.templates };
      if (p.data.live_enabled !== undefined && p.data.live_enabled !== settings.live_enabled) {
        if (p.data.live_enabled && p.data.confirm_phrase !== LIVE_PHRASE) return json({ error: `Zur Freigabe bitte exakt „${LIVE_PHRASE}“ eingeben` }, 400);
        patch.live_enabled = p.data.live_enabled;
        patch.live_enabled_by = p.data.live_enabled ? userId : null;
        patch.live_enabled_at = p.data.live_enabled ? new Date().toISOString() : null;
      }
      const { error } = await admin.from('lo_settings').update(patch).eq('id', true);
      if (error) return json({ error: 'Einstellungen nicht gespeichert' }, 500);
      await audit(userId, 'settings_updated', null, { keys: Object.keys(patch), live_enabled: patch.live_enabled ?? settings.live_enabled });
      return json({ ok: true });
    }

    if (action === 'export_log') {
      const p = z.object({ kind: z.string().max(60), format: z.enum(['csv', 'pdf']), count: z.number().int().min(0).max(100000), test: z.boolean() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      if (!(await audit(userId, 'export', null, { ...p.data, is_test: p.data.test }))) return json({ error: 'Export konnte nicht protokolliert werden' }, 503);
      return json({ ok: true });
    }

    return json({ error: 'Unbekannte Aktion' }, 400);
  } catch (e) {
    console.error('last-offer', action, e instanceof Error ? e.message : 'error');
    return json({ error: e instanceof Error ? e.message : 'Unerwarteter Fehler' }, 500);
  }
});
