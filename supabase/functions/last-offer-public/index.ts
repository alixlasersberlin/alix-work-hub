// ALIX Last Offer Management – öffentliche Gegenstellen ohne Anmeldung:
//  a) Kundenansicht über geschützten, befristeten, widerrufbaren Link (signierter Token)
//  b) Twilio-Statusrückmeldung (Signaturprüfung)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { loadTwilioConfig } from '../_shared/twilio-config.ts';
import { berlinToday, parseLinkToken, pixelMessageId, twilioKind, validLinkToken, validTwilioSignature } from '../_shared/last-offer-rules.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const PIXEL = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0));
const GONE = { error: 'Dieser Link ist nicht mehr gültig.' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const url = new URL(req.url);
  // Öffnungssignal einer einzelnen Sonderangebots-Mail: signierte Kennung, immer dieselbe Bildantwort, nie eine Auskunft.
  if (req.method === 'GET' && url.searchParams.get('a') === 'open') {
    try {
      const mid = await pixelMessageId(SERVICE, url.searchParams.get('t'));
      if (mid) {
        const { data: m } = await admin.from('lo_messages').select('provider,provider_message_id,channel,is_test,recipient').eq('id', mid).maybeSingle();
        if (m && m.channel === 'email' && m.is_test === false && m.provider && m.provider_message_id) {
          // Die Berechtigung muss auch jetzt noch dokumentiert und nicht widerrufen sein.
          const { data: perm } = await admin.from('lo_permissions').select('id').eq('is_test', false).eq('channel', 'email').eq('contact', m.recipient).eq('open_tracking', true).is('revoked_at', null).limit(1);
          // Hat sich der Empfänger inzwischen abgemeldet (Link, STOP, Beschwerde), wird nichts mehr erfasst; nicht lesbare Abmeldeliste = gesperrt.
          const { data: out, error: outErr } = await admin.from('lo_optouts').select('id').eq('is_test', false).eq('channel', 'email').eq('contact', m.recipient).is('revoked_at', null).limit(1);
          if (perm?.length && !outErr && !out?.length) await admin.rpc('lo_provider_event', { p_provider: m.provider, p_provider_id: m.provider_message_id, p_kind: 'opened', p_event_key: 'own-open-signal', p_at: new Date().toISOString(), p_detail: { source: 'own_signal' } });
        }
      }
    } catch { /* das Bild wird immer ausgeliefert */ }
    return new Response(PIXEL, { status: 200, headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, private', 'Content-Length': String(PIXEL.length) } });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  if (url.searchParams.get('a') === 'twilio') {
    const raw = await req.text();
    const params: Record<string, string> = {};
    new URLSearchParams(raw).forEach((v, k) => { params[k] = v; });
    // Twilio signiert mit dem Zugangstoken des sendenden Kontos: geprüft wird gegen die hinterlegten eigenen Token, nie gegen Angaben aus der Anfrage.
    const tokens = new Set<string>();
    const envToken = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
    if (envToken) tokens.add(envToken);
    try {
      const cfg = await loadTwilioConfig(admin as any, { sid: Deno.env.get('TWILIO_ACCOUNT_SID') ?? '', token: envToken, from: '' });
      if (cfg.token) tokens.add(cfg.token);
    } catch { /* geschützte Konfiguration nicht lesbar: es bleibt beim Umgebungs-Token */ }
    const fixedUrl = `${URL_}/functions/v1/last-offer-public?a=twilio`;
    let valid = false;
    for (const t of tokens) if (await validTwilioSignature(t, fixedUrl, params, req.headers.get('x-twilio-signature'))) { valid = true; break; }
    if (!valid) return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    const kind = twilioKind(params.MessageStatus ?? params.SmsStatus);
    const sid = params.MessageSid ?? params.SmsSid ?? '';
    if (kind && /^(SM|MM)[0-9a-f]{32}$/i.test(sid)) {
      const err = params.ErrorCode ? `Twilio-Fehlercode ${params.ErrorCode}` : null;
      const { data: res } = await admin.rpc('lo_provider_event', { p_provider: 'twilio', p_provider_id: sid, p_kind: kind, p_event_key: String(params.MessageStatus ?? params.SmsStatus), p_at: new Date().toISOString(), p_detail: err ? { error: err } : {} });
      // Keine Kundennachricht: dann kann es nur der Nachweis eines internen Tests sein.
      if (res === 'unmatched') await admin.rpc('lo_channel_test_event', { p_provider: 'twilio', p_provider_id: sid, p_kind: kind, p_at: new Date().toISOString(), p_error: err });
      // 21610 = Empfänger hat sich beim Anbieter abgemeldet: Kanal sofort sperren.
      if (params.ErrorCode === '21610' && res !== 'unmatched') {
        const { data: m } = await admin.from('lo_messages').select('channel,recipient,is_test').eq('provider', 'twilio').eq('provider_message_id', sid).maybeSingle();
        if (m) await admin.from('lo_optouts').insert({ is_test: m.is_test, channel: m.channel, contact: m.recipient, source: 'provider', detail: { sid } });
      }
    }
    return new Response('<Response></Response>', { status: 200, headers: { ...corsHeaders, 'Content-Type': 'text/xml' } });
  }

  const parsed = z.object({ action: z.enum(['view', 'respond', 'optout']), token: z.string().max(120), decision: z.enum(['interest', 'decline']).optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'Ungültige Anfrage' }, 400);
  const t = parseLinkToken(parsed.data.token);
  if (!t) return json(GONE, 404);
  const { data: lo } = await admin.from('lo_offers').select('*').eq('id', t.id).maybeSingle();
  if (!lo || !(await validLinkToken(SERVICE, parsed.data.token, lo.link_nonce))) return json(GONE, 404);
  if (lo.link_revoked_at || new Date(lo.link_expires_at).getTime() < Date.now() || ['declined', 'withdrawn'].includes(lo.outcome ?? '')) return json(GONE, 410);
  const today = berlinToday();
  const expired = Boolean(lo.expired_at) || lo.valid_until < today;

  if (parsed.data.action === 'optout') {
    // Abmeldung über den Link: sperrt genau die Kanäle und Kontakte, über die dieses Sonderangebot versendet wurde.
    const { data: msgs } = await admin.from('lo_messages').select('channel,recipient').eq('lo_offer_id', lo.id).not('accepted_at', 'is', null);
    const seen = new Set<string>();
    for (const m of msgs ?? []) {
      const k = `${m.channel}|${m.recipient}`;
      if (seen.has(k)) continue; seen.add(k);
      const { error } = await admin.from('lo_optouts').insert({ is_test: lo.is_test, channel: m.channel, contact: m.recipient, source: 'link', detail: { lo_offer_id: lo.id } });
      if (error && error.code !== '23505') return json({ error: 'Abmeldung konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.' }, 500);
    }
    if (seen.size) {
      await admin.from('lo_events').insert({ lo_offer_id: lo.id, is_test: lo.is_test, kind: 'optout', source: 'customer', dedupe_key: `optout-link:${lo.id}`, detail: { channels: [...seen].map((k) => k.split('|')[0]), via: 'link' } });
      await admin.rpc('lo_reply', { p_offer: lo.id, p_channel: 'portal', p_at: new Date().toISOString(), p_source: 'customer', p_actor: null, p_detail: { optout: true }, p_dedupe: `portal-optout:${lo.id}` });
    }
    return json({ ok: true, message: 'Sie erhalten von uns keine weiteren Angebote auf diesem Weg.' });
  }

  if (parsed.data.action === 'respond') {
    if (!parsed.data.decision) return json({ error: 'Ungültige Anfrage' }, 400);
    if (lo.closed_at || lo.outcome) return json({ error: 'Dieser Vorgang ist bereits abgeschlossen.' }, 409);
    if (parsed.data.decision === 'decline') {
      await admin.rpc('lo_close', { p_offer: lo.id, p_outcome: 'declined', p_reason: 'Vom Kunden über den Link abgelehnt', p_actor: null, p_source: 'customer', p_revenue: null });
      return json({ ok: true, message: 'Vielen Dank für Ihre Rückmeldung.' });
    }
    if (expired) return json({ error: 'Das Sonderangebot ist abgelaufen. Bitte sprechen Sie uns an.' }, 409);
    // Keine verbindliche Annahme: der Vertrag entsteht weiterhin erst über den bestehenden Unterschriftsweg.
    await admin.rpc('lo_reply', { p_offer: lo.id, p_channel: 'portal', p_at: new Date().toISOString(), p_source: 'customer', p_actor: null, p_detail: { decision: 'interest' }, p_dedupe: `portal-interest:${lo.id}` });
    return json({ ok: true, message: 'Vielen Dank! Wir melden uns umgehend bei Ihnen, um den Auftrag abzuschließen.' });
  }

  await admin.rpc('lo_link_opened', { p_offer: lo.id, p_bucket: new Date().toISOString().slice(0, 13) });
  let pdfUrl: string | null = null;
  if (lo.pdf_path) {
    const { data } = await admin.storage.from('last-offer-docs').createSignedUrl(lo.pdf_path, 300);
    pdfUrl = data?.signedUrl ?? null;
  }
  return json({
    lo_number: lo.lo_number, original_offer_number: lo.original_offer_number, customer_name: lo.customer_name, currency: lo.currency,
    old_gross: lo.old_gross, new_gross: lo.new_gross, new_net: lo.new_net, new_tax: lo.new_tax, savings_gross: lo.savings_gross,
    valid_until: lo.valid_until, expired, responded: Boolean(lo.replied_at), closed: Boolean(lo.closed_at),
    lines: (Array.isArray(lo.lines) ? lo.lines : []).map((l: any) => ({ name: l.name, quantity: l.quantity })), pdf_url: pdfUrl, is_test: lo.is_test,
  });
});
