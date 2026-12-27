// ALIX Last Offer Management – öffentliche Gegenstellen ohne Anmeldung:
//  a) Kundenansicht über geschützten, befristeten, widerrufbaren Link (signierter Token)
//  b) Twilio-Statusrückmeldung (Signaturprüfung)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { loadTwilioConfig } from '../_shared/twilio-config.ts';
import { berlinToday, parseLinkToken, twilioKind, validLinkToken, validTwilioSignature } from '../_shared/last-offer-rules.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const GONE = { error: 'Dieser Link ist nicht mehr gültig.' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const url = new URL(req.url);

  if (url.searchParams.get('a') === 'twilio') {
    const raw = await req.text();
    const params: Record<string, string> = {};
    new URLSearchParams(raw).forEach((v, k) => { params[k] = v; });
    let token = '';
    try {
      const cfg = await loadTwilioConfig(admin as any, { sid: Deno.env.get('TWILIO_ACCOUNT_SID') ?? '', token: Deno.env.get('TWILIO_AUTH_TOKEN') ?? '', from: '' });
      token = cfg.token;
    } catch { token = ''; }
    const fixedUrl = `${URL_}/functions/v1/last-offer-public?a=twilio`;
    if (!(await validTwilioSignature(token, fixedUrl, params, req.headers.get('x-twilio-signature')))) return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    const kind = twilioKind(params.MessageStatus ?? params.SmsStatus);
    const sid = params.MessageSid ?? params.SmsSid ?? '';
    if (kind && /^(SM|MM)[0-9a-f]{32}$/i.test(sid)) {
      await admin.rpc('lo_provider_event', { p_provider: 'twilio', p_provider_id: sid, p_kind: kind, p_event_key: String(params.MessageStatus ?? params.SmsStatus), p_at: new Date().toISOString(), p_detail: params.ErrorCode ? { error: `Twilio-Fehlercode ${params.ErrorCode}` } : {} });
    }
    return new Response('<Response></Response>', { status: 200, headers: { ...corsHeaders, 'Content-Type': 'text/xml' } });
  }

  const parsed = z.object({ action: z.enum(['view', 'respond']), token: z.string().max(120), decision: z.enum(['interest', 'decline']).optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'Ungültige Anfrage' }, 400);
  const t = parseLinkToken(parsed.data.token);
  if (!t) return json(GONE, 404);
  const { data: lo } = await admin.from('lo_offers').select('*').eq('id', t.id).maybeSingle();
  if (!lo || !(await validLinkToken(SERVICE, parsed.data.token, lo.link_nonce))) return json(GONE, 404);
  if (lo.link_revoked_at || new Date(lo.link_expires_at).getTime() < Date.now() || ['declined', 'withdrawn'].includes(lo.outcome ?? '')) return json(GONE, 410);
  const today = berlinToday();
  const expired = Boolean(lo.expired_at) || lo.valid_until < today;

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
