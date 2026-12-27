// ALIX Last Offer Management – geschützter Serverdienst. Ausschließlich aktive Super Admins.
// Testbereich: es wird garantiert kein Versandanbieter aufgerufen (siehe deliver()).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import '../_shared/global-bcc.ts';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { reserveSmsSend } from '../_shared/sms-limit.ts';
import {
  addDaysIso, berlinToday, isoPlusDays, buildReadiness, channelGate, CHANNELS, contactFor, DEFAULT_TEMPLATES, fmtDate, fmtMoney, isOpenOffer, linkToken, normEmail, priceOffer,
  atGermanCustomerProblem, atTakeoverMissing, AT_CONFIRM_PHRASE, AT_SOURCE,
  renderTemplate, tenantBlock, TENANT_SENDERS, testProviderOutcome, TEXT_LIMIT, WA_TEMPLATE_BODY, WA_TEMPLATE_NAME, WA_TEMPLATE_SAMPLES, waTemplateText, waTemplateVariables,
  type Channel, type DiscountSpec, type PriceResult, type ReadinessFacts, type TemplateVars,
} from '../_shared/last-offer-rules.ts';
import { collectFacts, sendEmail, sendSms, sendWhatsapp, twilioCfg, twilioWaCfg, waSender, waTemplates, waTemplateSubmit, type Delivery } from '../_shared/last-offer-providers.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_ORIGIN = 'https://app.alixwork.de';
const BUCKET = 'last-offer-docs';
const LIVE_PHRASE = 'PRODUKTIVVERSAND FREIGEBEN';
const TEST_SEND_PHRASE = 'INTERNEN TEST SENDEN';
/** Interne Testempfänger per E-Mail nur auf eigenen Domains. */
const OWN_MAIL_DOMAINS = ['alix-lasers.com', 'alixwork.de', 'alix-operation.de'];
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
  if (o.tenantCode === 'AT') return { ok: false, error: tenantBlock('AT')! };
  const p = priceOffer({ priceMode: o.payload?.priceMode, lines: o.payload?.lines, paymentDiscount: o.payload?.payment?.discount, currency: o.currency }, spec);
  if (!p.ok) return p;
  if (Math.abs(p.oldGross - o.rowGross) > 0.05) return { ok: false, error: 'Gespeicherter Angebotspreis weicht von den Positionen ab – bitte Originalangebot prüfen' };
  return p;
}

/** Schnelle Sicht aus Konfiguration und letzter Anbieterprüfung; vor jedem echten Versand wird erneut geprüft. */
async function providerState(settings: any) {
  const tw = await twilioCfg(admin);
  const facts = (settings.readiness ?? null) as ReadinessFacts | null;
  return {
    email: Boolean(Deno.env.get('LOVABLE_API_KEY') && Deno.env.get('RESEND_API_KEY')),
    sms: Boolean(tw && tw.from),
    whatsapp: Boolean(twilioWaCfg() && facts?.whatsapp?.sender && facts.whatsapp.senderOnline === true && facts.whatsapp.inboundUrlOk === true),
  };
}
async function tenantCodes(): Promise<Map<string, string>> {
  const { data } = await admin.from('tenants').select('id,code');
  return new Map((data ?? []).map((t: any) => [t.id, t.code]));
}

async function gates(test: boolean, settings: any, providers: Record<Channel, boolean>, o: { email: string | null; phone: string | null; tenantCode: string | null }, hasPdf: boolean) {
  const res: Record<string, { ok: boolean; reason?: string; recipient: string | null; via?: string }> = {};
  const facts = (settings.readiness ?? null) as ReadinessFacts | null;
  const tpl = facts?.whatsapp?.template;
  const waTemplate = !test && Boolean(tpl && settings.whatsapp_content_sid && tpl.sid === settings.whatsapp_content_sid && tpl.status === 'approved' && String(tpl.category).toUpperCase() === 'MARKETING');
  for (const channel of CHANNELS) {
    const recipient = contactFor(channel, o.email, o.phone);
    let hasPermission = false, optedOut = false, waWindow = false;
    if (recipient) {
      const [{ data: perm }, { data: out, error: outErr }] = await Promise.all([
        admin.from('lo_permissions').select('id').eq('is_test', test).eq('channel', channel).eq('contact', recipient).is('revoked_at', null).limit(1),
        admin.from('lo_optouts').select('id').eq('is_test', test).eq('channel', channel).eq('contact', recipient).is('revoked_at', null).limit(1),
      ]);
      hasPermission = Boolean(perm?.length);
      optedOut = Boolean(outErr || out?.length); // Abmeldeliste nicht lesbar = gesperrt
      if (!test) {
        if (channel === 'email') {
          const [{ data: u, error: e1 }, { data: s, error: e2 }] = await Promise.all([
            admin.from('mail_unsubscribes').select('id').ilike('email', recipient).limit(1),
            admin.from('suppressed_emails').select('id').ilike('email', recipient).limit(1),
          ]);
          optedOut = optedOut || Boolean(e1 || e2 || u?.length || s?.length); // Sperrliste nicht lesbar = gesperrt
        } else if (channel === 'whatsapp') {
          const { data: c, error } = await admin.from('whatsapp_consents').select('consent_marketing,revoked_at').eq('phone_number', recipient).limit(5);
          optedOut = optedOut || Boolean(error || (c ?? []).some((x: any) => x.revoked_at));
          if (!hasPermission) hasPermission = (c ?? []).some((x: any) => x.consent_marketing === true && !x.revoked_at);
          // Servicefenster: der Kunde hat diesem Absender in den letzten 24 Stunden selbst geschrieben.
          const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
          const sender = facts?.whatsapp?.sender ?? '';
          const { data: inbound } = sender ? await admin.from('whatsapp_sc_messages').select('id').eq('direction', 'in').eq('sender_phone', recipient).eq('receiver_phone', sender).gte('created_at', since).limit(1) : { data: [] };
          waWindow = Boolean(inbound?.length);
        }
      }
    }
    const g = channelGate({
      channel, isTest: test, liveEnabled: settings.live_enabled === true, channelLive: settings.live_channels?.[channel] === true,
      tenantBlock: test ? null : tenantBlock(o.tenantCode), smsPrefixes: settings.sms_prefixes ?? [],
      recipient, hasPermission, optedOut, providerConfigured: providers[channel], waTemplateApproved: waTemplate, waServiceWindow: waWindow, withPdf: channel === 'email', hasPdf,
    });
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

async function pdfBase64(path: string): Promise<string | null> {
  const { data: file, error } = await admin.storage.from(BUCKET).download(path);
  if (error || !file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Einziger Weg zu den Anbietern. Testvorgänge kehren vorher zurück und erreichen nie einen Anbieter. */
async function deliver(lo: any, tenantCode: string | null, msg: { id: string; channel: Channel; recipient: string; subject: string | null; body: string }, via: string | undefined, vars: TemplateVars, settings: any, userId: string): Promise<Delivery> {
  if (lo.is_test !== false) {
    const result = testProviderOutcome(msg.recipient);
    return { result, provider: 'test', id: result === 'accepted' ? `TEST-${msg.id}` : null, error: result === 'failed' ? 'Simulierter Anbieterfehler (Test)' : result === 'unknown' ? 'Simulierte unklare Antwort (Test)' : null, sender: 'TEST' };
  }
  const no = (provider: string, error: string): Delivery => ({ result: 'failed', provider, id: null, error });
  if (settings.live_enabled !== true || settings.live_channels?.[msg.channel] !== true) return no('none', 'Produktivversand für diesen Kanal nicht freigegeben');
  const identity = tenantCode ? TENANT_SENDERS[tenantCode] : undefined;
  if (!identity || tenantBlock(tenantCode)) return no('none', tenantBlock(tenantCode) ?? 'Keine Absenderkennung');
  if (msg.channel === 'email') {
    const pdf = await pdfBase64(lo.pdf_path);
    if (!pdf) return no('resend', 'PDF nicht lesbar; nichts gesendet');
    const subject = (msg.subject ?? '').includes(lo.lo_number) ? msg.subject! : `${msg.subject ?? 'Ihr Sonderangebot'} [${lo.lo_number}]`;
    return sendEmail({ key: msg.id, from: identity.emailFrom, replyTo: identity.replyTo, to: msg.recipient, subject, body: msg.body, ref: lo.lo_number, pdf: { name: `${lo.lo_number}.pdf`, base64: pdf } });
  }
  const tw = await twilioCfg(admin);
  if (!tw) return no('twilio', 'Anbieter nicht eingerichtet');
  if (msg.channel === 'sms') {
    if (!tw.from) return no('twilio', 'SMS-Absender nicht eingerichtet');
    const limit = await reserveSmsSend(admin as any, userId, msg.recipient);
    if (limit) return no('twilio', 'SMS-Versandlimit erreicht oder nicht prüfbar; nichts gesendet');
    return sendSms(tw, msg.recipient, msg.body);
  }
  // WhatsApp: eigenes Anbieterkonto; Absender und Vorlage werden unmittelbar vor dem Versand beim Anbieter nachgeprüft.
  const waTw = twilioWaCfg();
  if (!waTw) return no('twilio', 'WhatsApp-Anbieter nicht eingerichtet');
  const wa = await waSender(waTw);
  if (!wa.sender || wa.online !== true || wa.inboundOk !== true) return no('twilio', 'WhatsApp-Absender ist nicht online oder sein Eingang nicht auf AlixWork geschaltet');
  if (via === 'template') {
    const list = await waTemplates(waTw);
    const t = list?.find((x) => x.sid === settings.whatsapp_content_sid);
    if (!t || t.status !== 'approved' || t.category.toUpperCase() !== 'MARKETING') return no('twilio', 'WhatsApp-Vorlage ist nicht (mehr) genehmigt; nichts gesendet');
    return sendWhatsapp(waTw, wa.sender, msg.recipient, { via: 'template', contentSid: t.sid, variables: waTemplateVariables(vars) });
  }
  if (via === 'window') return sendWhatsapp(waTw, wa.sender, msg.recipient, { via: 'window', body: msg.body });
  return no('twilio', 'Weder genehmigte Vorlage noch offenes Servicefenster');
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
      return json({ settings: { ...settings, templates }, providers: await providerState(settings), live_phrase: LIVE_PHRASE, test_send_phrase: TEST_SEND_PHRASE, readiness: settings.readiness ? buildReadiness({ ...(settings.readiness as ReadinessFacts), testRecipients: settings.test_recipients ?? {}, now: new Date().toISOString() }) : null, wa_template: { name: WA_TEMPLATE_NAME, body: WA_TEMPLATE_BODY } });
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
      const providers = await providerState(settings);
      if (action === 'preview') {
        const out = [];
        for (const it of items) {
          const o = originals.get(it.offer_id);
          if (!o) { out.push({ offer_id: it.offer_id, ok: false, error: 'Angebot nicht zugänglich' }); continue; }
          const p = price(o, it.spec as DiscountSpec);
          out.push({ offer_id: o.id, number: o.number, customer: o.name, ...(p.ok ? { ok: true, price: p } : { ok: false, error: p.error }), channels: await gates(test, settings, providers, o, true), tenant_block: test ? null : tenantBlock(o.tenantCode) });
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
      const tenantCode = lo.is_test ? 'TEST' : (await tenantCodes()).get(lo.tenant_id) ?? null;
      const g = await gates(lo.is_test, settings, await providerState(settings), { email: lo.customer_email, phone: lo.customer_phone, tenantCode }, Boolean(lo.pdf_path));
      const prepared = p.data.channels.map((c) => {
        // Über die genehmigte WhatsApp-Vorlage geht ausschließlich deren fester Wortlaut hinaus.
        const text = c.channel === 'whatsapp' && g.whatsapp.via === 'template' ? { ok: true as const, text: waTemplateText(vars) } : renderTemplate(c.body, vars);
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
        const d = await deliver(lo, tenantCode, { id: mid, channel: c.channel, recipient: c.gate.recipient, subject: c.subject, body: c.body }, c.gate.via, vars, settings, userId);
        if (d.sender) await admin.from('lo_messages').update({ sender: d.sender }).eq('id', mid);
        if (d.optOut) await admin.from('lo_optouts').insert({ is_test: lo.is_test, channel: c.channel, contact: c.gate.recipient, source: 'provider', detail: { message_id: mid } });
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
      const p = z.object({ message_id: uuid, kind: z.enum(['delivered', 'opened', 'read', 'failed', 'accepted', 'reply', 'stop']), event_key: z.string().min(1).max(80) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: m } = await admin.from('lo_messages').select('id,lo_offer_id,is_test,channel,provider,provider_message_id,recipient').eq('id', p.data.message_id).maybeSingle();
      if (!m || m.is_test !== true || m.provider !== 'test') return json({ error: 'Simulation ist nur für Testnachrichten erlaubt' }, 403);
      if (p.data.kind === 'stop') {
        // Simulierte Abmeldung über denselben Weg wie echte Antworten – nur im Testbereich.
        const { data } = await admin.rpc('lo_inbound_record', { p_provider: 'test', p_channel: m.channel, p_msg_id: `test-in:${m.id}:${p.data.event_key}`, p_from: m.recipient, p_to: null, p_text: 'STOP', p_reply_ids: m.provider_message_id ? [m.provider_message_id] : [], p_ref: null, p_at: new Date().toISOString(), p_test: true });
        return json({ ok: true, result: data });
      }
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
        test_recipients: z.object({ email: z.string().max(254).nullable().optional(), sms: z.string().max(40).nullable().optional(), whatsapp: z.string().max(40).nullable().optional() }).optional(),
        sms_prefixes: z.array(z.string().regex(/^\+[1-9]\d{0,3}$/)).max(10).optional(),
      }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe', fields: p.error.flatten().fieldErrors }, 400);
      const patch: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() };
      for (const k of ['default_validity_days', 'link_ttl_days', 'whatsapp_template_name'] as const) if (p.data[k] !== undefined) patch[k] = p.data[k];
      if (p.data.templates) patch.templates = { ...(settings.templates ?? {}), ...p.data.templates };
      if (p.data.live_enabled === true) return json({ error: 'Die Freigabe erfolgt je Kanal nach bestandener Anbieterprüfung' }, 400);
      if (p.data.live_enabled === false) { patch.live_enabled = false; patch.live_channels = {}; patch.live_enabled_by = null; patch.live_enabled_at = null; }
      if (p.data.test_recipients) {
        const next: Record<string, string> = { ...(settings.test_recipients ?? {}) };
        for (const ch of CHANNELS) {
          const raw = p.data.test_recipients[ch];
          if (raw === undefined) continue;
          if (raw === null || raw === '') { delete next[ch]; continue; }
          const contact = contactFor(ch, raw, raw);
          if (!contact) return json({ error: `Testempfänger für ${ch} ist ungültig` }, 400);
          if (ch === 'email' && !OWN_MAIL_DOMAINS.includes(contact.split('@')[1])) return json({ error: `Interne Test-E-Mails nur an eigene Adressen (${OWN_MAIL_DOMAINS.join(', ')})` }, 400);
          // Ein Testempfänger darf nie ein Kundenkontakt sein.
          const { data: hit, error: he } = ch === 'email'
            ? await admin.from('customers').select('id').ilike('email', contact).limit(1)
            : await admin.from('customers').select('id').or(`phone.eq.${contact},phone.eq.${contact.replace(/^\+49/, '0')}`).limit(1);
          if (he || hit?.length) return json({ error: 'Dieser Kontakt ist bei einem Kunden hinterlegt und kann kein interner Testempfänger sein' }, 400);
          next[ch] = contact;
        }
        patch.test_recipients = next;
      }
      if (p.data.sms_prefixes) patch.sms_prefixes = p.data.sms_prefixes;
      const { error } = await admin.from('lo_settings').update(patch).eq('id', true);
      if (error) return json({ error: 'Einstellungen nicht gespeichert' }, 500);
      await audit(userId, 'settings_updated', null, { keys: Object.keys(patch), live_enabled: patch.live_enabled ?? settings.live_enabled });
      return json({ ok: true });
    }

    if (action === 'readiness') {
      // Liest nur Konfiguration bei den Anbietern und prüft die eigenen Rückmeldeadressen; es wird nichts versendet.
      const facts = await collectFacts(admin, settings, TENANT_SENDERS.DE.emailFrom);
      await admin.from('lo_settings').update({ readiness: facts, readiness_at: facts.now }).eq('id', true);
      const result = buildReadiness(facts);
      await audit(userId, 'readiness_checked', null, { ready: Object.fromEntries(CHANNELS.map((c) => [c, result[c].ready])) });
      return json({ ok: true, checked_at: facts.now, readiness: result, facts: { sms_sender: facts.sms.sender, whatsapp_sender: facts.whatsapp.sender, email_domain: facts.email.domain } });
    }

    if (action === 'channel_live_set') {
      const p = z.object({ channel: channelSchema, enabled: z.boolean(), confirm_phrase: z.string().optional() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const live: Record<string, boolean> = { ...(settings.live_channels ?? {}) };
      if (p.data.enabled) {
        if (p.data.confirm_phrase !== LIVE_PHRASE) return json({ error: `Zur Freigabe bitte exakt „${LIVE_PHRASE}“ eingeben` }, 400);
        // Immer frisch prüfen – ein gespeichertes Ergebnis genügt für die Freigabe nicht.
        const facts = await collectFacts(admin, settings, TENANT_SENDERS.DE.emailFrom);
        await admin.from('lo_settings').update({ readiness: facts, readiness_at: facts.now }).eq('id', true);
        const r = buildReadiness(facts)[p.data.channel];
        if (!r.ready) {
          await audit(userId, 'channel_live_refused', null, { channel: p.data.channel, blockers: r.blockers });
          return json({ error: 'Freigabe nicht möglich – Voraussetzungen fehlen', blockers: r.blockers }, 409);
        }
        live[p.data.channel] = true;
      } else delete live[p.data.channel];
      const any = Object.values(live).some(Boolean);
      const { error } = await admin.from('lo_settings').update({ live_channels: live, live_enabled: any, live_enabled_by: any ? userId : null, live_enabled_at: any ? new Date().toISOString() : null, updated_by: userId, updated_at: new Date().toISOString() }).eq('id', true);
      if (error) return json({ error: 'Freigabe nicht gespeichert' }, 500);
      await audit(userId, 'channel_live_set', null, { channel: p.data.channel, enabled: p.data.enabled });
      return json({ ok: true, live_channels: live });
    }

    if (action === 'channel_test_send') {
      const p = z.object({ channel: channelSchema, confirm_phrase: z.string() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      if (p.data.confirm_phrase !== TEST_SEND_PHRASE) return json({ error: `Bitte exakt „${TEST_SEND_PHRASE}“ eingeben` }, 400);
      const ch = p.data.channel;
      const recipient = contactFor(ch, settings.test_recipients?.[ch], settings.test_recipients?.[ch]);
      if (!recipient) return json({ error: 'Für diesen Kanal ist kein interner Testempfänger hinterlegt' }, 409);
      const facts = await collectFacts(admin, settings, TENANT_SENDERS.DE.emailFrom);
      await admin.from('lo_settings').update({ readiness: facts, readiness_at: facts.now }).eq('id', true);
      const open = buildReadiness(facts)[ch].checks.filter((c) => c.blocking && !c.ok && c.key !== 'test_proof');
      if (open.length) return json({ error: 'Interner Test noch nicht möglich', blockers: open.map((c) => `${c.label}: ${c.detail}`) }, 409);
      const since = new Date(Date.now() - 10 * 60_000).toISOString();
      const { data: recent } = await admin.from('lo_channel_tests').select('id').eq('channel', ch).gte('created_at', since).limit(1);
      if (recent?.length) return json({ error: 'Für diesen Kanal wurde in den letzten 10 Minuten bereits ein Test gesendet' }, 429);
      const { data: row, error: ie } = await admin.from('lo_channel_tests').insert({ channel: ch, recipient, created_by: userId }).select('id').single();
      if (ie || !row) return json({ error: 'Test konnte nicht vorbereitet werden' }, 500);
      if (!(await audit(userId, 'channel_test_requested', row.id, { channel: ch }))) {
        await admin.from('lo_channel_tests').update({ status: 'failed', error: 'Protokoll nicht speicherbar; nichts gesendet', failed_at: new Date().toISOString() }).eq('id', row.id);
        return json({ error: 'Protokoll nicht speicherbar; nichts gesendet' }, 503);
      }
      const text = `AlixWork interner Test (Last Offer Management) – keine Kundennachricht. Kennung ${row.id.slice(0, 8)}`;
      let d: Delivery;
      const tw = ch === 'whatsapp' ? twilioWaCfg() : await twilioCfg(admin);
      if (ch === 'email') d = await sendEmail({ key: `test-${row.id}`, from: TENANT_SENDERS.DE.emailFrom, replyTo: TENANT_SENDERS.DE.replyTo, to: recipient, subject: 'AlixWork interner Test – Last Offer Management', body: text, ref: `TEST-${row.id}` });
      else if (!tw) d = { result: 'failed', provider: 'twilio', id: null, error: 'Anbieter nicht eingerichtet' };
      else if (ch === 'sms') d = await sendSms(tw, recipient, text);
      else d = await sendWhatsapp(tw, facts.whatsapp.sender!, recipient, { via: 'template', contentSid: facts.whatsapp.template!.sid, variables: { ...WA_TEMPLATE_SAMPLES, '1': 'interner Test' } });
      const now = new Date().toISOString();
      await admin.from('lo_channel_tests').update({ status: d.result, provider: d.provider, provider_message_id: d.id, sender: d.sender ?? null, error: d.error, accepted_at: d.result === 'accepted' ? now : null, failed_at: d.result === 'failed' ? now : null }).eq('id', row.id);
      await audit(userId, 'channel_test_result', row.id, { channel: ch, result: d.result });
      return json({ ok: true, result: d.result, error: d.error });
    }

    if (action === 'wa_templates' || action === 'wa_template_submit' || action === 'wa_template_select') {
      const tw = twilioWaCfg();
      if (!tw) return json({ error: 'WhatsApp-Anbieter nicht eingerichtet' }, 409);
      if (action === 'wa_template_submit') {
        const p = z.object({ confirm: z.literal(true) }).safeParse(body);
        if (!p.success) return json({ error: 'Einreichung muss ausdrücklich bestätigt werden' }, 400);
        const existing = (await waTemplates(tw))?.find((t) => t.name === WA_TEMPLATE_NAME);
        if (existing) return json({ error: `Die Vorlage wurde bereits eingereicht (Stand: ${existing.status})` }, 409);
        const r = await waTemplateSubmit(tw, WA_TEMPLATE_NAME, WA_TEMPLATE_BODY, WA_TEMPLATE_SAMPLES);
        await audit(userId, 'wa_template_submitted', null, { ok: r.ok, name: WA_TEMPLATE_NAME });
        if (!r.ok) return json({ error: r.error }, 502);
        await admin.from('lo_settings').update({ whatsapp_content_sid: r.sid, whatsapp_template_name: WA_TEMPLATE_NAME, updated_by: userId, updated_at: new Date().toISOString() }).eq('id', true);
        return json({ ok: true, sid: r.sid, status: 'eingereicht – Prüfung durch WhatsApp steht aus' });
      }
      const list = await waTemplates(tw);
      if (!list) return json({ error: 'Vorlagen konnten beim Anbieter nicht gelesen werden' }, 502);
      if (action === 'wa_template_select') {
        const p = z.object({ sid: z.string().regex(/^HX[0-9a-f]{32}$/i) }).safeParse(body);
        if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
        const t = list.find((x) => x.sid === p.data.sid);
        if (!t) return json({ error: 'Vorlage beim Anbieter nicht gefunden' }, 404);
        await admin.from('lo_settings').update({ whatsapp_content_sid: t.sid, whatsapp_template_name: t.name, updated_by: userId, updated_at: new Date().toISOString() }).eq('id', true);
        await audit(userId, 'wa_template_selected', null, { name: t.name, status: t.status });
      }
      return json({ ok: true, templates: list, selected: settings.whatsapp_content_sid ?? null });
    }

    if (action === 'inbound_handle') {
      const p = z.object({ inbound_id: uuid, offer_id: uuid.nullable() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data, error } = await admin.rpc('lo_inbound_handle', { p_inbound: p.data.inbound_id, p_offer: p.data.offer_id, p_actor: userId });
      if (error) return json({ error: 'Zuordnung fehlgeschlagen' }, 500);
      await audit(userId, 'inbound_handled', p.data.inbound_id, { result: data, offer_id: p.data.offer_id });
      return json({ ok: true, result: data });
    }

    if (action === 'optout_set' || action === 'optout_revoke') {
      if (action === 'optout_revoke') {
        const p = z.object({ id: uuid, reason: z.string().trim().min(5).max(500) }).safeParse(body);
        if (!p.success) return json({ error: 'Ungültige Eingabe – bitte Grund angeben' }, 400);
        const { error } = await admin.from('lo_optouts').update({ revoked_at: new Date().toISOString(), revoked_by: userId, revoke_reason: p.data.reason }).eq('id', p.data.id).is('revoked_at', null);
        if (error) return json({ error: 'Nicht gespeichert' }, 500);
        await audit(userId, 'optout_revoked', p.data.id, { reason: p.data.reason });
        return json({ ok: true });
      }
      const p = z.object({ test: z.boolean(), channel: channelSchema, contact: z.string().min(3).max(254), note: z.string().trim().max(500).optional() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const contact = contactFor(p.data.channel, p.data.contact, p.data.contact);
      if (!contact) return json({ error: 'Kontakt ungültig' }, 400);
      const { error } = await admin.from('lo_optouts').insert({ is_test: p.data.test, channel: p.data.channel, contact, source: 'admin', detail: { note: p.data.note ?? null }, created_by: userId });
      if (error && error.code !== '23505') return json({ error: 'Nicht gespeichert' }, 500);
      await audit(userId, 'optout_set', null, { channel: p.data.channel, is_test: p.data.test });
      return json({ ok: true });
    }

    if (action === 'contract_claim' || action === 'contract_done') {
      const p = z.object({ id: uuid, offer_number: z.string().min(3).max(60).optional() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      const { data: lo } = await admin.from('lo_offers').select('*').eq('id', p.data.id).maybeSingle();
      if (!lo) return json({ error: 'Nicht gefunden' }, 404);
      if (lo.outcome !== 'accepted') return json({ error: 'Nur angenommene Sonderangebote werden in den Vertragsabschluss übernommen' }, 409);
      const brief = { id: lo.id, lo_number: lo.lo_number, original_offer_number: lo.original_offer_number, new_net: lo.new_net, new_gross: lo.new_gross, old_gross: lo.old_gross, savings_gross: lo.savings_gross, valid_until: lo.valid_until };
      if (lo.is_test) {
        // Testbereich: nur Vorschau, es entsteht nie ein echtes Angebot.
        if (action === 'contract_claim') await event(lo.id, true, 'contract_preview', userId, {});
        return json({ ok: true, mode: 'test', lo: brief, original: lo.payload });
      }
      if (lo.contract_offer_id) return json({ ok: true, mode: 'exists', offer_number: lo.contract_offer_number });
      // Dublettenschutz: ein bereits angelegter Entwurf wird wiedergefunden statt neu erzeugt.
      const link = async (row: { id: string; offer_number: string }) => {
        const { data: upd, error } = await admin.from('lo_offers').update({ contract_offer_id: row.id, contract_offer_number: row.offer_number }).eq('id', lo.id).is('contract_offer_id', null).select('id');
        if (error) return false;
        if (upd?.length) {
          await event(lo.id, false, 'contract_draft_linked', userId, { offer_number: row.offer_number, original: lo.original_offer_number, new_gross: lo.new_gross });
          await audit(userId, 'contract_draft_linked', lo.id, { offer_number: row.offer_number, lo_number: lo.lo_number });
        }
        return true;
      };
      const { data: found } = await admin.from('offers').select('id,offer_number').eq('payload->lastOffer->>lo_id', lo.id).limit(2);
      if (found?.length === 1) { await link(found[0]); return json({ ok: true, mode: 'exists', offer_number: found[0].offer_number }); }
      if ((found?.length ?? 0) > 1) return json({ error: 'Es gibt bereits mehrere Entwürfe zu diesem Sonderangebot – bitte prüfen' }, 409);
      if (action === 'contract_claim') {
        const stale = new Date(Date.now() - 10 * 60_000).toISOString();
        const { data: claim } = await admin.from('lo_offers').update({ contract_claimed_at: new Date().toISOString() }).eq('id', lo.id).is('contract_offer_id', null).or(`contract_claimed_at.is.null,contract_claimed_at.lt.${stale}`).select('id');
        if (!claim?.length) return json({ error: 'Die Übernahme läuft bereits – bitte in einigen Minuten erneut prüfen' }, 409);
        const { data: orig } = await access.caller.from('offers').select('payload,customer_id,status').eq('id', lo.original_offer_id).maybeSingle();
        if (!orig) return json({ error: 'Originalangebot nicht zugänglich' }, 409);
        if ((await tenantCodes()).get(lo.tenant_id) === 'AT') return json({ error: tenantBlock('AT') }, 409);
        return json({ ok: true, mode: 'create', lo: brief, original: orig.payload });
      }
      if (!p.data.offer_number) return json({ error: 'Angebotsnummer fehlt' }, 400);
      const { data: row } = await access.caller.from('offers').select('id,offer_number,status,total_gross,customer_id,signed_at,payload').eq('offer_number', p.data.offer_number).maybeSingle();
      if (!row || row.payload?.lastOffer?.lo_id !== lo.id) return json({ error: 'Entwurf gehört nicht zu diesem Sonderangebot' }, 409);
      if (row.status !== 'draft' || row.signed_at) return json({ error: 'Der Entwurf darf weder unterschrieben noch abgeschlossen sein' }, 409);
      if (Math.abs(Number(row.total_gross) - Number(lo.new_gross)) > 0.02 || (row.customer_id ?? null) !== (lo.customer_id ?? null)) return json({ error: 'Preis oder Kunde des Entwurfs weichen vom Sonderangebot ab – nicht verknüpft' }, 409);
      if (!(await link(row))) return json({ error: 'Verknüpfung nicht gespeichert' }, 500);
      return json({ ok: true, mode: 'created', offer_number: row.offer_number });
    }

    // ---------- Alix Austria: gesonderter Übernahmefall. Nur Entwurf und Nachweise – kein Angebot, kein Kunde, kein Versand wird berührt. ----------
    if (action.startsWith('at_')) {
      const { data: atTenant } = await admin.from('tenants').select('id').eq('code', 'AT').maybeSingle();
      if (!atTenant) return json({ error: 'Mandant Alix Austria nicht gefunden' }, 503);
      const offerCols = 'id,offer_number,offer_date,customer_id,customer_name,total_gross,status,accepted_at,declined_at,signed_at,signature_signed_at,tenant_id';
      const openAtOffer = async (id: string) => {
        const { data: o } = await access.caller.from('offers').select(offerCols).eq('id', id).maybeSingle();
        if (!o) return { error: 'Originalangebot nicht zugänglich' } as const;
        if (o.tenant_id !== atTenant.id) return { error: 'Dieser Prozess gilt nur für Angebote des Mandanten Alix Austria' } as const;
        const { data: oc } = await access.caller.from('offer_outcomes').select('outcome').eq('offer_number', o.offer_number).limit(1);
        if (!isOpenOffer(o, oc?.[0]?.outcome)) return { error: 'Originalangebot ist nicht mehr offen' } as const;
        return { offer: o } as const;
      };
      const germanCustomer = async (id: string, atCustomerId: string | null) => {
        const { data: c } = await access.caller.from('customers').select('id,company_name,contact_name,source_system').eq('id', id).maybeSingle();
        const problem = atGermanCustomerProblem(c, atCustomerId);
        return problem ? { error: problem } as const : { customer: c!, name: String(c!.company_name || c!.contact_name || 'Kunde') } as const;
      };

      if (action === 'at_overview') {
        const offers: any[] = [];
        for (let from = 0; ; from += 500) {
          const { data, error } = await access.caller.from('offers').select(offerCols).eq('tenant_id', atTenant.id).eq('status', 'draft').order('offer_date', { ascending: true, nullsFirst: false }).order('id').range(from, from + 499);
          if (error) return json({ error: 'Austria-Angebote nicht lesbar' }, 500);
          offers.push(...(data ?? []));
          if (!data || data.length < 500) break;
        }
        const outcomes = new Map<string, string>();
        const numbers = offers.map((o) => o.offer_number);
        for (let i = 0; i < numbers.length; i += 200) {
          const { data } = await access.caller.from('offer_outcomes').select('offer_number,outcome').in('offer_number', numbers.slice(i, i + 200));
          for (const r of data ?? []) outcomes.set(r.offer_number, r.outcome);
        }
        const { data: cases, error: ce } = await admin.from('lo_at_takeovers').select('*').order('created_at', { ascending: false }).limit(1000);
        if (ce) return json({ error: 'Übernahmefälle nicht lesbar' }, 500);
        return json({
          ok: true, confirm_phrase: AT_CONFIRM_PHRASE,
          open_offers: offers.filter((o) => isOpenOffer(o, outcomes.get(o.offer_number))).map((o) => ({ id: o.id, number: o.offer_number, date: o.offer_date, customer: o.customer_name, gross: Number(o.total_gross) })),
          cases: (cases ?? []).map((c: any) => ({ ...c, tax_rate: c.tax_rate === null ? null : Number(c.tax_rate), missing: atTakeoverMissing({ ...c, tax_rate: c.tax_rate === null ? null : Number(c.tax_rate) }) })),
        });
      }

      if (action === 'at_customer_search') {
        const p = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(body);
        if (!p.success) return json({ error: 'Bitte mindestens zwei Zeichen eingeben' }, 400);
        const q = p.data.q.replace(/[%_,()\\]/g, ' ').trim();
        if (q.length < 2) return json({ ok: true, customers: [] });
        const { data, error } = await access.caller.from('customers').select('id,company_name,contact_name,source_system')
          .neq('source_system', AT_SOURCE).or(`company_name.ilike.%${q}%,contact_name.ilike.%${q}%`).order('company_name').limit(15);
        if (error) return json({ error: 'Kundensuche fehlgeschlagen' }, 500);
        return json({ ok: true, customers: (data ?? []).map((c: any) => ({ id: c.id, name: c.company_name || c.contact_name || 'Kunde', contact: c.company_name ? c.contact_name : null })) });
      }

      const text = (max: number) => z.string().trim().max(max).nullable().optional();
      if (action === 'at_case_save') {
        const p = z.object({
          id: uuid.optional(), offer_id: uuid.optional(), de_customer_id: uuid.nullable().optional(),
          authorized_entity: text(200), authorization_evidence: text(1000), tax_rule: text(1000), tax_rate: z.number().finite().min(0).max(100).nullable().optional(),
          tax_confirmed_by: text(200), tax_evidence: text(1000), case_evidence: text(1000), note: text(2000),
        }).safeParse(body);
        if (!p.success || (!p.data.id && !p.data.offer_id)) return json({ error: 'Ungültige Eingabe' }, 400);
        let row: any;
        if (p.data.id) {
          const { data } = await admin.from('lo_at_takeovers').select('*').eq('id', p.data.id).maybeSingle();
          if (!data) return json({ error: 'Übernahmefall nicht gefunden' }, 404);
          if (data.status !== 'draft') return json({ error: 'Nur ein Entwurf kann bearbeitet werden' }, 409);
          row = data;
        } else {
          const o = await openAtOffer(p.data.offer_id!);
          if ('error' in o) return json({ error: o.error }, 409);
          const { data, error } = await admin.from('lo_at_takeovers').insert({ original_offer_id: o.offer.id, original_offer_number: o.offer.offer_number, at_customer_id: o.offer.customer_id, at_customer_name: o.offer.customer_name, status: 'draft', created_by: userId, updated_by: userId }).select('*').single();
          if (error || !data) return json({ error: error?.code === '23505' ? 'Zu diesem Angebot gibt es bereits einen laufenden Übernahmefall' : 'Übernahmefall nicht angelegt' }, error?.code === '23505' ? 409 : 500);
          row = data;
          await audit(userId, 'at_case_created', row.id, { original: row.original_offer_number });
        }
        const patch: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() };
        for (const k of ['authorized_entity', 'authorization_evidence', 'tax_rule', 'tax_confirmed_by', 'tax_evidence', 'case_evidence', 'note'] as const) if (p.data[k] !== undefined) patch[k] = p.data[k] || null;
        if (p.data.tax_rate !== undefined) patch.tax_rate = p.data.tax_rate;
        if (p.data.de_customer_id !== undefined) {
          if (p.data.de_customer_id === null) { patch.de_customer_id = null; patch.de_customer_name = null; }
          else {
            const g = await germanCustomer(p.data.de_customer_id, row.at_customer_id);
            if ('error' in g) return json({ error: g.error }, 409);
            patch.de_customer_id = g.customer.id; patch.de_customer_name = g.name;
          }
        }
        const { data: saved, error } = await admin.from('lo_at_takeovers').update(patch).eq('id', row.id).eq('status', 'draft').select('*').maybeSingle();
        if (error || !saved) return json({ error: 'Übernahmefall nicht gespeichert' }, 500);
        await audit(userId, 'at_case_saved', row.id, { original: row.original_offer_number, fields: Object.keys(patch).filter((k) => !k.startsWith('updated_')) });
        const rate = saved.tax_rate === null ? null : Number(saved.tax_rate);
        return json({ ok: true, case: { ...saved, tax_rate: rate, missing: atTakeoverMissing({ ...saved, tax_rate: rate }) } });
      }

      if (action === 'at_case_confirm') {
        const p = z.object({ id: uuid, confirm_phrase: z.string() }).safeParse(body);
        if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
        if (p.data.confirm_phrase !== AT_CONFIRM_PHRASE) return json({ error: `Bitte exakt „${AT_CONFIRM_PHRASE}“ eingeben` }, 400);
        const { data: row } = await admin.from('lo_at_takeovers').select('*').eq('id', p.data.id).maybeSingle();
        if (!row) return json({ error: 'Übernahmefall nicht gefunden' }, 404);
        if (row.status !== 'draft') return json({ error: 'Nur ein Entwurf kann bestätigt werden' }, 409);
        const missing = atTakeoverMissing({ ...row, tax_rate: row.tax_rate === null ? null : Number(row.tax_rate) });
        if (missing.length) return json({ error: 'Bestätigung nicht möglich – Voraussetzungen fehlen', blockers: missing }, 409);
        // Unmittelbar vor der Bestätigung erneut prüfen: Angebot noch offen, deutsche Kundenanlage weiterhin getrennt.
        const o = await openAtOffer(row.original_offer_id);
        if ('error' in o) return json({ error: o.error }, 409);
        const g = await germanCustomer(row.de_customer_id, o.offer.customer_id);
        if ('error' in g) return json({ error: g.error }, 409);
        if (!(await audit(userId, 'at_case_confirm_requested', row.id, { original: row.original_offer_number }))) return json({ error: 'Protokoll nicht speicherbar; nicht bestätigt' }, 503);
        const now = new Date().toISOString();
        const { data: done, error } = await admin.from('lo_at_takeovers').update({ status: 'confirmed', confirmed_by: userId, confirmed_at: now, updated_by: userId, updated_at: now }).eq('id', row.id).eq('status', 'draft').select('id').maybeSingle();
        if (error || !done) return json({ error: 'Bestätigung nicht gespeichert' }, 500);
        await audit(userId, 'at_case_confirmed', row.id, { original: row.original_offer_number, de_customer_id: row.de_customer_id, authorized_entity: row.authorized_entity, tax_rate: Number(row.tax_rate) });
        return json({ ok: true });
      }

      if (action === 'at_case_cancel') {
        const p = z.object({ id: uuid, reason: z.string().trim().min(5).max(500) }).safeParse(body);
        if (!p.success) return json({ error: 'Ungültige Eingabe – bitte Grund angeben' }, 400);
        const now = new Date().toISOString();
        const { data: done, error } = await admin.from('lo_at_takeovers').update({ status: 'cancelled', cancelled_by: userId, cancelled_at: now, cancel_reason: p.data.reason, updated_by: userId, updated_at: now }).eq('id', p.data.id).neq('status', 'cancelled').select('id,original_offer_number').maybeSingle();
        if (error || !done) return json({ error: 'Übernahmefall nicht zurückgezogen' }, 409);
        await audit(userId, 'at_case_cancelled', done.id, { original: done.original_offer_number, reason: p.data.reason });
        return json({ ok: true });
      }
      return json({ error: 'Unbekannte Aktion' }, 400);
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
