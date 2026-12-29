import { assertEquals } from 'jsr:@std/assert@1';
import { hmacHex } from '../_shared/voice-connect/auth.ts';
import { handleCallback } from '../_shared/voice-connect/callback.ts';
import { handleLookup } from '../_shared/voice-connect/lookup.ts';
import { handleSummary } from '../_shared/voice-connect/summary.ts';
import type { VoiceSettings, VoiceStore } from '../_shared/voice-connect/store.ts';
import { CALLBACK_ONLY_AGENTS } from './agents.ts';

const SECRET = 'synthetic-test-secret-0123456789abcdef';
const TENANT = '8e2ae7d9-8c34-46d1-9e6a-180e4871a905';
const MAIN = 'agent_2701ma668kjdeen92qn1aa8n30n9';
const SECOND = 'agent_2801magr4nxdeb6s73mbv3hv8cb7';
const NOW = 1_800_000_000_000;

function memory(over: Partial<VoiceSettings> = {}, limited = false) {
  const state = { callbacks: [] as any[], events: [] as any[], phoneReads: 0, limitChecks: 0, notified: [] as string[] };
  const settings: VoiceSettings = { tenant_id: TENANT, mode: 'test', lookup_enabled: true, callback_enabled: true, summary_enabled: true, expected_agent_id: MAIN, summary_retention_days: 30, ...over };
  const store: VoiceStore = {
    settings: async () => settings,
    customerPhones: async () => { state.phoneReads++; return []; },
    recordLookup: async (e) => { state.events.push(e); },
    rateLimited: async () => { state.limitChecks++; return limited; },
    findCallback: async (_t, key) => state.callbacks.find((c) => c.idempotency_key === key) ?? null,
    insertCallback: async (row) => { const saved = { ...row, id: `cb-${state.callbacks.length + 1}-0000` }; state.callbacks.push(saved); return saved; },
    summaryReceived: async () => false,
    saveSummary: async (e) => { state.events.push(e); },
    purgeExpired: async () => {},
  };
  return { store, state, deps: { secret: SECRET, store, callbackOnlyAgents: CALLBACK_ONLY_AGENTS, onCreated: async (id: string) => { state.notified.push(id); } } };
}
const post = (body: unknown, headers: Record<string, string> = { 'x-voice-secret': SECRET }) =>
  new Request('https://example.invalid/fn', { method: 'POST', headers, body: JSON.stringify(body) });
const cb = (over: Record<string, unknown> = {}) => ({ agent_id: SECOND, conversation_id: 'conv-2', explicit_request: true, phone: '030 23125 007', department: 'technik', name_asked: true, ...over });

Deno.test('Freigabe: genau eine zusätzliche Kennung, nur für ALIX LASERS Deutschland', () => {
  assertEquals(CALLBACK_ONLY_AGENTS, { [TENANT]: [SECOND] });
});

Deno.test('Rückruf: Hauptagent und Rückrufservice-Agent dürfen anlegen, Wiederholung bleibt ein Eintrag', async () => {
  const { deps, state } = memory();
  assertEquals(await (await handleCallback(post(cb({ agent_id: MAIN, conversation_id: 'conv-1' })), deps)).json(), { accepted: true, duplicate: false, send_email: true, reference: 'cb-1-000' });
  const first = await handleCallback(post(cb()), deps);
  assertEquals(first.status, 200);
  assertEquals((await first.json()).duplicate, false);
  assertEquals((await (await handleCallback(post(cb({ phone: '+49 30 23125007' })), deps)).json()).duplicate, true);
  assertEquals(state.callbacks.length, 2);
  assertEquals(state.callbacks.every((c) => c.is_test && c.tenant_id === TENANT && c.phone_e164 === '+493023125007'), true);
  assertEquals(state.notified, []);
});

Deno.test('Rückruf: andere, ähnliche und leere Kennungen werden abgewiesen', async () => {
  const { deps, state } = memory();
  for (const id of ['agent_other', SECOND + 'x', SECOND.slice(0, -1), SECOND.toUpperCase(), ` ${SECOND}`, '*', 'constructor', 'length', '0']) {
    assertEquals((await handleCallback(post(cb({ agent_id: id })), deps)).status, 403, id);
  }
  assertEquals((await handleCallback(post(cb({ agent_id: '' })), deps)).status, 400);
  assertEquals(state.callbacks.length, 0);
});

Deno.test('Rückruf: Zusatzkennung gilt nicht für andere Mandanten und nicht ohne Übergabe', async () => {
  const other = memory({ tenant_id: 'another-tenant' });
  assertEquals((await handleCallback(post(cb()), other.deps)).status, 403);
  const proto = memory({ tenant_id: 'constructor' });
  assertEquals((await handleCallback(post(cb()), proto.deps)).status, 403);
  const plain = memory();
  assertEquals((await handleCallback(post(cb()), { secret: SECRET, store: plain.store })).status, 403);
  assertEquals(plain.state.callbacks.length, 0);
});

Deno.test('Rückruf-Agent: Schlüssel, Einwilligung, Nummer, Modus, Schalter und Mengenbegrenzung gelten unverändert', async () => {
  const { deps, state } = memory();
  assertEquals((await handleCallback(post(cb(), {}), deps)).status, 401);
  assertEquals((await handleCallback(post(cb(), { 'x-voice-secret': 'wrong-secret-0123456789abcdef-wrong' }), deps)).status, 401);
  assertEquals((await handleCallback(post(cb()), { ...deps, secret: undefined })).status, 503);
  assertEquals((await handleCallback(post(cb({ explicit_request: false })), deps)).status, 400);
  assertEquals((await handleCallback(post(cb({ phone: 'anonymous' })), deps)).status, 400);
  assertEquals((await handleCallback(post(cb({ department: 'vorstand' })), deps)).status, 400);
  assertEquals((await (await handleCallback(post(cb({ phone: '0171 5550100' })), deps)).json()).status, 'test_mode_synthetic_only');
  assertEquals((await (await handleCallback(post(cb()), memory({ mode: 'active' }).deps)).json()).status, 'synthetic_number_rejected');
  assertEquals((await (await handleCallback(post(cb()), memory({ mode: 'off' }).deps)).json()).status, 'disabled');
  assertEquals((await (await handleCallback(post(cb()), memory({ callback_enabled: false }).deps)).json()).status, 'disabled');
  assertEquals((await handleCallback(post(cb()), memory({}, true).deps)).status, 429);
  assertEquals(state.callbacks.length, 0);
});

Deno.test('Rückruf-Agent: ohne gestellte Namensfrage entsteht kein Rückruf und keine Benachrichtigung', async () => {
  for (const agent of [MAIN, SECOND]) for (const asked of [undefined, false]) {
    const { deps, state } = memory();
    const response = await handleCallback(post(cb({ agent_id: agent, name_asked: asked })), deps);
    assertEquals(response.status, 400);
    assertEquals(await response.json(), { accepted: false, status: 'name_question_required', send_email: false });
    assertEquals([state.callbacks.length, state.limitChecks, state.notified.length], [0, 0, 0]);
  }
  // Ein genannter Name ersetzt die Bestätigung der Frage; die Mengenbegrenzung wird dann geprüft.
  const named = memory();
  assertEquals((await handleCallback(post(cb({ name_asked: undefined, name: 'Erika Beispiel' })), named.deps)).status, 200);
  assertEquals([named.state.callbacks.length, named.state.callbacks[0].caller_name, named.state.limitChecks], [1, 'Erika Beispiel', 2]);
});

Deno.test('Rückruf-Agent ist von Kundenerkennung und Zusammenfassung ausgeschlossen', async () => {
  const { store, state } = memory();
  assertEquals((await handleLookup(post({ caller_id: '030 23125 001', agent_id: SECOND, conversation_id: 'c' }), { secret: SECRET, store })).status, 403);
  assertEquals((await handleLookup(post({ caller_id: '030 23125 001', agent_id: MAIN, conversation_id: 'c' }), { secret: SECRET, store })).status, 200);
  const signed = async (agent: string) => {
    const raw = JSON.stringify({ type: 'post_call_transcription', event_timestamp: Math.floor(NOW / 1000), data: { agent_id: agent, conversation_id: 'conv-s', analysis: { transcript_summary: 'Kurzfassung', call_successful: 'success' }, metadata: { call_duration_secs: 10 } } });
    const t = Math.floor(NOW / 1000);
    return new Request('https://example.invalid/fn', { method: 'POST', headers: { 'elevenlabs-signature': `t=${t},v0=${await hmacHex(SECRET, `${t}.${raw}`)}` }, body: raw });
  };
  assertEquals((await handleSummary(await signed(SECOND), { secret: SECRET, store, now: () => NOW })).status, 403);
  assertEquals(state.events.filter((e) => e.agent_id === SECOND).length, 0);
  assertEquals(state.phoneReads, 0);
});
