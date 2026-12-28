import { assertEquals } from 'jsr:@std/assert@1';
import { hmacHex } from './auth.ts';
import { handleCallback } from './callback.ts';
import { handleLookup } from './lookup.ts';
import { matchPhone, normalizeE164, isSyntheticNumber } from './phone.ts';
import { handleSummary } from './summary.ts';
import type { VoiceSettings, VoiceStore } from './store.ts';
import { settingsDenied } from '../../voice-connect-admin/actions.ts';

const SECRET = 'synthetic-test-secret-0123456789abcdef';
const AGENT = 'agent_synthetic';
const URL_ = 'https://example.invalid/fn';

function memory(over: Partial<VoiceSettings> = {}, opts: { failSettings?: boolean; limited?: boolean } = {}) {
  const state = { callbacks: [] as any[], events: [] as any[], phoneReads: 0, limitChecks: 0 };
  const settings: VoiceSettings = {
    tenant_id: 't-de', mode: 'test', lookup_enabled: true, callback_enabled: true, summary_enabled: true,
    expected_agent_id: AGENT, summary_retention_days: 30, ...over,
  };
  const store: VoiceStore = {
    settings: async () => { if (opts.failSettings) throw new Error('db'); return settings; },
    customerPhones: async () => { state.phoneReads++; return [{ id: 'c1', phone: '0171 5550100' }, { id: 'c2', phone: '+49 171 5550199' }, { id: 'c3', phone: '01715550199' }]; },
    recordLookup: async (e) => { state.events.push(e); },
    rateLimited: async () => { state.limitChecks++; return !!opts.limited; },
    findCallback: async (_t, key) => state.callbacks.find((c) => c.idempotency_key === key) ?? null,
    insertCallback: async (row) => { const saved = { ...row, id: `cb-${state.callbacks.length + 1}-0000` }; state.callbacks.push(saved); return saved; },
    summaryReceived: async (_t, id) => state.events.some((e) => e.conversation_id === id && 'summary' in e),
    saveSummary: async (e) => { state.events.push(e); },
    purgeExpired: async () => {},
  };
  return { store, state };
}
const post = (body: unknown, headers: Record<string, string> = { 'x-voice-secret': SECRET }) =>
  new Request(URL_, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

Deno.test('Rufnummern: deutsche Vorwahl und Schreibweisen ergeben dieselbe E.164-Nummer', () => {
  for (const raw of ['030 23125 001', '+49 30 23125001', '0049 (0)30 23125-001', '493023125001', 'sip:+493023125001@pbx']) {
    assertEquals(normalizeE164(raw), '+493023125001');
  }
  assertEquals(normalizeE164('anonymous'), null);
  assertEquals(normalizeE164('114'), null);
  assertEquals(isSyntheticNumber('+493023125001'), true);
  assertEquals(isSyntheticNumber('+491715550100'), false);
});

Deno.test('Zuordnung: genau ein Treffer ist bekannt, mehrere sind mehrdeutig', () => {
  const rows = [{ id: 'a', phone: '0171 5550100' }, { id: 'b', phone: '0171 5550199' }, { id: 'c', phone: '+491715550199' }];
  assertEquals(matchPhone('+491715550100', rows), { status: 'known', customerId: 'a' });
  assertEquals(matchPhone('+491715550199', rows), { status: 'ambiguous', customerId: null });
  assertEquals(matchPhone('+491715550111', rows), { status: 'unknown', customerId: null });
});

Deno.test('Lookup: fehlendes oder zu kurzes Secret sperrt den Endpunkt', async () => {
  const { store } = memory();
  assertEquals((await handleLookup(post({}), { secret: undefined, store })).status, 503);
  assertEquals((await handleLookup(post({}, { 'x-voice-secret': 'short' }), { secret: 'short', store })).status, 503);
});

Deno.test('Lookup: ohne oder mit falschem Secret 401, GET 405', async () => {
  const { store, state } = memory();
  assertEquals((await handleLookup(post({ agent_id: AGENT }, {}), { secret: SECRET, store })).status, 401);
  assertEquals((await handleLookup(post({ agent_id: AGENT }, { authorization: 'Bearer wrong-secret-wrong-secret-wrong-secret' }), { secret: SECRET, store })).status, 401);
  assertEquals((await handleLookup(new Request(URL_), { secret: SECRET, store })).status, 405);
  assertEquals(state.events.length, 0);
});

Deno.test('Lookup im Testmodus: synthetischer Treffer, Antwort ohne Personenbezug, kein Kundenzugriff', async () => {
  const { store, state } = memory();
  const res = await handleLookup(post({ caller_id: '030 23125 001', agent_id: AGENT, conversation_id: 'conv-1' }), { secret: SECRET, store });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    type: 'conversation_initiation_client_data',
    dynamic_variables: { lookup_status: 'known', identity_verified: false, alixwork_mode: 'test' },
  });
  assertEquals(state.phoneReads, 0);
  assertEquals(state.events[0].is_test, true);
  assertEquals(state.events[0].matched_customer_id, null);
});

Deno.test('Lookup im Testmodus: mehrdeutig, unbekannt und echte Nummern ohne Kundenzugriff', async () => {
  const { store, state } = memory();
  const status = async (caller: string) => (await (await handleLookup(post({ caller_id: caller, agent_id: AGENT, conversation_id: 'c' }), { secret: SECRET, store })).json()).dynamic_variables.lookup_status;
  assertEquals(await status('+493023125002'), 'ambiguous');
  assertEquals(await status('+493023125999'), 'unknown');
  const before = state.events.length;
  assertEquals(await status('0171 5550100'), 'unknown');
  assertEquals(state.phoneReads, 0);
  assertEquals(state.events.length, before);
});

Deno.test('Lookup: Kill Switch aus, falscher Agent und Datenbankfehler', async () => {
  const off = memory({ mode: 'off' });
  assertEquals((await (await handleLookup(post({ caller_id: '+493023125001', agent_id: AGENT }), { secret: SECRET, store: off.store })).json()).dynamic_variables.lookup_status, 'disabled');
  const noSwitch = memory({ lookup_enabled: false });
  assertEquals((await (await handleLookup(post({ caller_id: '+493023125001', agent_id: AGENT }), { secret: SECRET, store: noSwitch.store })).json()).dynamic_variables.lookup_status, 'disabled');
  assertEquals((await handleLookup(post({ caller_id: '+493023125001', agent_id: 'other' }), { secret: SECRET, store: memory().store })).status, 403);
  assertEquals((await handleLookup(post({ caller_id: '+493023125001', agent_id: AGENT }), { secret: SECRET, store: memory({ expected_agent_id: null }).store })).status, 403);
  const broken = await handleLookup(post({ caller_id: '+493023125001', agent_id: AGENT }), { secret: SECRET, store: memory({}, { failSettings: true }).store });
  assertEquals(broken.status, 200);
  assertEquals((await broken.json()).dynamic_variables.lookup_status, 'unavailable');
  const bad = await handleLookup(post('not json'), { secret: SECRET, store: memory().store });
  assertEquals([bad.status, (await bad.json()).dynamic_variables.lookup_status], [200, 'invalid_request']);
});

Deno.test('Lookup aktiv: eindeutiger Kontakt wird nur intern gemerkt, Antwort bleibt neutral', async () => {
  const { store, state } = memory({ mode: 'active' });
  const res = await handleLookup(post({ caller_id: '01715550100', agent_id: AGENT, call_sid: 'sid-1' }), { secret: SECRET, store });
  const body = await res.json();
  assertEquals(body.dynamic_variables, { lookup_status: 'known', identity_verified: false, alixwork_mode: 'active' });
  assertEquals(JSON.stringify(body).includes('c1'), false);
  assertEquals(state.events[0].matched_customer_id, 'c1');
  // Rufnummer wird für Rückrufe intern gespeichert, geht aber nie an den Sprachagenten zurück.
  assertEquals(state.events[0].caller_phone_e164, '+491715550100');
  assertEquals(JSON.stringify(body).includes('1715550100'), false);
  const amb = await handleLookup(post({ caller_id: '01715550199', agent_id: AGENT, call_sid: 'sid-2' }), { secret: SECRET, store });
  assertEquals((await amb.json()).dynamic_variables.lookup_status, 'ambiguous');
  assertEquals(state.events[1].matched_customer_id, null);
});

const cb = (over: Record<string, unknown> = {}) => ({ agent_id: AGENT, conversation_id: 'conv-9', explicit_request: true, phone: '030 23125 007', name: 'Erika Beispiel', concern: 'Rückruf zum Testgerät', department: 'technik', ...over });

Deno.test('Rückruf: fehlendes Secret 503, falsches Secret 401, nichts gespeichert', async () => {
  const { store, state } = memory();
  assertEquals((await handleCallback(post(cb()), { secret: '', store })).status, 503);
  assertEquals((await handleCallback(post(cb(), { 'x-voice-secret': 'x'.repeat(40) }), { secret: SECRET, store })).status, 401);
  assertEquals(state.callbacks.length, 0);
});

Deno.test('Rückruf: derselbe Wunsch wird nur einmal angelegt', async () => {
  const { store, state } = memory();
  const first = await (await handleCallback(post(cb()), { secret: SECRET, store })).json();
  const second = await (await handleCallback(post(cb({ phone: '+49 30 23125007' })), { secret: SECRET, store })).json();
  assertEquals([first.accepted, first.duplicate], [true, false]);
  assertEquals([second.accepted, second.duplicate, second.reference], [true, true, first.reference]);
  assertEquals(state.callbacks.length, 1);
  assertEquals(state.callbacks[0].phone_e164, '+493023125007');
  assertEquals(state.callbacks[0].is_test, true);
  assertEquals(JSON.stringify(first).includes('Erika'), false);
});

Deno.test('Rückruf: nur ausdrücklicher Wunsch, gültige Nummer und bekannte Abteilung', async () => {
  const { store, state } = memory();
  assertEquals((await handleCallback(post(cb({ explicit_request: false })), { secret: SECRET, store })).status, 400);
  assertEquals((await handleCallback(post(cb({ phone: '12' })), { secret: SECRET, store })).status, 400);
  assertEquals((await handleCallback(post(cb({ department: 'vorstand' })), { secret: SECRET, store })).status, 400);
  assertEquals((await handleCallback(post(cb({ concern: 'x'.repeat(501) })), { secret: SECRET, store })).status, 400);
  assertEquals(state.callbacks.length, 0);
});

Deno.test('Rückruf: Testmodus lehnt echte Nummern ab, Livebetrieb lehnt Testnummern ab', async () => {
  const test = memory();
  assertEquals((await (await handleCallback(post(cb({ phone: '0171 5550100' })), { secret: SECRET, store: test.store })).json()).status, 'test_mode_synthetic_only');
  const live = memory({ mode: 'active' });
  assertEquals((await (await handleCallback(post(cb()), { secret: SECRET, store: live.store })).json()).status, 'synthetic_number_rejected');
  assertEquals(test.state.callbacks.length + live.state.callbacks.length, 0);
});

Deno.test('Rückruf: Kill Switch, falscher Agent, Mengenbegrenzung und Datenbankfehler', async () => {
  assertEquals((await (await handleCallback(post(cb()), { secret: SECRET, store: memory({ mode: 'off' }).store })).json()).status, 'disabled');
  assertEquals((await (await handleCallback(post(cb()), { secret: SECRET, store: memory({ callback_enabled: false }).store })).json()).status, 'disabled');
  assertEquals((await handleCallback(post(cb({ agent_id: 'other' })), { secret: SECRET, store: memory().store })).status, 403);
  const limited = memory({}, { limited: true });
  assertEquals((await handleCallback(post(cb()), { secret: SECRET, store: limited.store })).status, 429);
  assertEquals(limited.state.callbacks.length, 0);
  assertEquals((await handleCallback(post(cb()), { secret: SECRET, store: memory({}, { failSettings: true }).store })).status, 503);
});

const summaryBody = (id = 'test_conv-1') => JSON.stringify({
  type: 'post_call_transcription', event_timestamp: 1,
  data: { agent_id: AGENT, conversation_id: id, transcript: [{ role: 'user', message: 'GEHEIMER VOLLTEXT' }],
    metadata: { call_duration_secs: 62.4 }, analysis: { transcript_summary: '  Anrufer bat um   Rückruf. ', call_successful: 'success' } },
});
const NOW = 1_800_000_000_000;
async function signed(body: string, opts: { secret?: string; t?: number } = {}) {
  const t = opts.t ?? Math.floor(NOW / 1000);
  const v0 = await hmacHex(opts.secret ?? SECRET, `${t}.${body}`);
  return new Request(URL_, { method: 'POST', headers: { 'ElevenLabs-Signature': `t=${t},v0=${v0}` }, body });
}

Deno.test('Zusammenfassung: fehlendes Secret, fehlende, falsche und veraltete Signatur', async () => {
  const { store, state } = memory();
  const body = summaryBody();
  assertEquals((await handleSummary(await signed(body), { secret: null, store, now: () => NOW })).status, 503);
  assertEquals((await handleSummary(post(body, {}), { secret: SECRET, store, now: () => NOW })).status, 401);
  assertEquals((await handleSummary(await signed(body, { secret: 'another-secret-another-secret-another' }), { secret: SECRET, store, now: () => NOW })).status, 401);
  assertEquals((await handleSummary(await signed(body, { t: Math.floor(NOW / 1000) - 1801 }), { secret: SECRET, store, now: () => NOW })).status, 401);
  // Signatur gilt für den Rohtext: ein nachträglich veränderter Inhalt fällt durch.
  const tampered = await signed(body);
  const forged = new Request(URL_, { method: 'POST', headers: tampered.headers, body: body.replace('success', 'failure') });
  assertEquals((await handleSummary(forged, { secret: SECRET, store, now: () => NOW })).status, 401);
  assertEquals(state.events.length, 0);
});

Deno.test('Zusammenfassung: standardmäßig aus – bestätigt, aber nichts gespeichert', async () => {
  const { store, state } = memory({ summary_enabled: false });
  const res = await handleSummary(await signed(summaryBody()), { secret: SECRET, store, now: () => NOW });
  assertEquals([res.status, (await res.json()).stored], [202, false]);
  assertEquals(state.events.length, 0);
});

Deno.test('Zusammenfassung: nur Kurzfassung, kein Transkript, Wiederholung ohne zweite Speicherung', async () => {
  const { store, state } = memory();
  const first = await handleSummary(await signed(summaryBody()), { secret: SECRET, store, now: () => NOW });
  assertEquals(await first.json(), { stored: true, duplicate: false });
  const replay = await handleSummary(await signed(summaryBody()), { secret: SECRET, store, now: () => NOW });
  assertEquals(await replay.json(), { stored: false, duplicate: true });
  assertEquals(state.events.length, 1);
  assertEquals(state.events[0].summary, 'Anrufer bat um Rückruf.');
  assertEquals(state.events[0].duration_seconds, 62);
  assertEquals(state.events[0].purge_after, new Date(NOW + 30 * 86_400_000).toISOString());
  assertEquals(JSON.stringify(state.events).includes('GEHEIMER'), false);
});

Deno.test('Zusammenfassung: Testmodus speichert keine echten Gespräche, falscher Agent 403', async () => {
  const { store, state } = memory();
  const res = await handleSummary(await signed(summaryBody('conv_real')), { secret: SECRET, store, now: () => NOW });
  assertEquals((await res.json()).status, 'test_mode_synthetic_only');
  assertEquals(state.events.length, 0);
  assertEquals((await handleSummary(await signed(summaryBody()), { secret: SECRET, store: memory({ expected_agent_id: 'x' }).store, now: () => NOW })).status, 403);
});

Deno.test('Einstellungen: nur Super Admin, Livebetrieb ohne Freigabe gesperrt', () => {
  assertEquals(typeof settingsDenied(['Admin'], 'test', false, AGENT), 'string');
  assertEquals(typeof settingsDenied(['Super Admin'], 'active', false, AGENT), 'string');
  assertEquals(typeof settingsDenied(['Super Admin'], 'test', false, null), 'string');
  assertEquals(settingsDenied(['Super Admin'], 'test', false, AGENT), null);
  assertEquals(settingsDenied(['Super Admin'], 'off', false, null), null);
  assertEquals(settingsDenied(['Super Admin'], 'active', true, AGENT), null);
});
