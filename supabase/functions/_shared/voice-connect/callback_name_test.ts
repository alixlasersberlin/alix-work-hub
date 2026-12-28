import { assertEquals } from 'jsr:@std/assert@1';
import { callbackKey, handleCallback } from './callback.ts';
import { supabaseStore, type VoiceStore } from './store.ts';
const SECRET = 'synthetic-test-secret-0123456789abcdef';
const phone = '+493023125007';
const body = { agent_id: 'test-agent', conversation_id: 'test-conversation', explicit_request: true, phone };
const request = (over: object = {}) => new Request('https://example.invalid', { method: 'POST', headers: { 'x-voice-secret': SECRET }, body: JSON.stringify({ ...body, ...over }) });
async function fixture(existing = false) {
  const key = await callbackKey(body.conversation_id, phone);
  const rows: any[] = existing ? [{ id: 'callback-test-1', tenant_id: 'test-de', idempotency_key: key, conversation_id: body.conversation_id, phone_e164: phone, is_test: true, caller_name: null }] : [];
  let notifications = 0;
  const store: VoiceStore = {
    settings: async () => ({ tenant_id: 'test-de', mode: 'test', lookup_enabled: true, callback_enabled: true, summary_enabled: false, expected_agent_id: body.agent_id, summary_retention_days: 30 }),
    customerPhones: async () => [], recordLookup: async () => {}, rateLimited: async () => false,
    findCallback: async (tenant, key) => rows.find(r => r.tenant_id === tenant && r.idempotency_key === key) ?? null,
    fillCallbackName: async (tenant, key, conversation, number, test, name) => {
      const r = rows.find(r => r.tenant_id === tenant && r.idempotency_key === key && r.conversation_id === conversation && r.phone_e164 === number && r.is_test === test && r.caller_name === null);
      if (!r) return false; r.caller_name = name; return true;
    },
    insertCallback: async row => { if (rows.length) return 'duplicate'; const r = { ...row, id: 'callback-test-1' }; rows.push(r); return r; },
    summaryReceived: async () => false, saveSummary: async () => {}, purgeExpired: async () => {},
  };
  return { rows, store, run: async (over: object = {}) => (await handleCallback(request(over), { secret: SECRET, store, onCreated: async () => { notifications++; } })).json(), notifications: () => notifications };
}
Deno.test('Namensfrage: neuer Rückruf ohne Name oder bestätigte Frage wird abgewiesen', async () => {
  const f = await fixture(); const r = await f.run({ name: '  ' });
  assertEquals(r.status, 'name_question_required'); assertEquals(r.send_email, false); assertEquals(f.rows.length, 0);
});
Deno.test('Namensfrage: verweigerter Name nach Frage erlaubt genau einen Rückruf', async () => {
  const f = await fixture(); const r = await f.run({ name_asked: true });
  assertEquals(r.accepted, true); assertEquals(f.rows.length, 1); assertEquals(f.rows[0].caller_name, null);
});
Deno.test('Namensfrage: genannter Name wird bei Anlage gespeichert', async () => {
  const f = await fixture(); const r = await f.run({ name: '  Erika Beispiel  ' });
  assertEquals(r.send_email, true); assertEquals(f.rows[0].caller_name, 'Erika Beispiel');
});
Deno.test('Namenergänzung: gleiche Identität ergänzt leer ohne zweiten Eintrag oder Mail', async () => {
  const f = await fixture(true); const r = await f.run({ name: 'Erika Beispiel' });
  assertEquals([r.duplicate, r.name_updated, r.send_email], [true, true, false]);
  assertEquals(f.rows.length, 1); assertEquals(f.rows[0].caller_name, 'Erika Beispiel'); assertEquals(f.notifications(), 0);
  const retry = await f.run({ name: 'Anderer Name' }); assertEquals(retry.name_updated, false); assertEquals(f.rows[0].caller_name, 'Erika Beispiel');
});
Deno.test('Namenergänzung: parallele Ergänzungen gewinnen nur einmal', async () => {
  const f = await fixture(true); const r = await Promise.all([f.run({ name: 'Erika' }), f.run({ name: 'Maria' })]);
  assertEquals(r.filter(r => r.name_updated).length, 1); assertEquals(r.every(r => r.send_email === false), true); assertEquals(f.rows.length, 1);
});
Deno.test('Namenergänzung: fremde Firma, Gespräch, Nummer und Testmodus bleiben unverändert', async () => {
  for (const change of [{ tenant_id: 'foreign' }, { conversation_id: 'foreign' }, { phone_e164: '+493023125008' }, { is_test: false }]) {
    const f = await fixture(true); Object.assign(f.rows[0], change);
    await f.run({ name: 'Erika' }); assertEquals(f.rows[0].caller_name, null);
  }
});
Deno.test('Namenergänzung: Speicherfehler bestätigt keine Ergänzung und löst keine Mail aus', async () => {
  const f = await fixture(true); f.store.fillCallbackName = async () => { throw new Error('synthetic'); };
  const r = await f.run({ name: 'Erika' }); assertEquals(r.accepted, false); assertEquals(f.rows[0].caller_name, null); assertEquals(f.notifications(), 0);
});
Deno.test('Namenergänzung: echter Speicher verwendet atomare leere-Namen-Bedingung und alle Scopefilter', async () => {
  const filters: any[] = []; let patch: any; let updating = false;
  const oldHistory = [{ action: 'notiz' }];
  const builder: any = { update: (p: any) => { updating = true; patch = p; return builder; }, eq: (k: string, v: any) => { filters.push([k, v]); return builder; }, is: (k: string, v: any) => { filters.push([k, v]); return builder; },
    select: () => updating ? Promise.resolve({ data: [{ id: 'one' }], error: null }) : builder,
    maybeSingle: async () => ({ data: { id: 'one', history: oldHistory, updated_at: 'version' }, error: null }) };
  const store = supabaseStore({ from: (table: string) => { assertEquals(table, 'voice_callback_requests'); return builder; } });
  assertEquals(await store.fillCallbackName!('t', 'key', 'conv', phone, true, 'Erika'), true);
  assertEquals(patch.caller_name, 'Erika'); assertEquals(patch.history[0], oldHistory[0]); assertEquals(patch.history[1].action, 'name_ergaenzt');
  assertEquals(filters.slice(-8), [['id','one'], ['tenant_id','t'], ['idempotency_key','key'], ['conversation_id','conv'], ['phone_e164',phone], ['is_test',true], ['updated_at','version'], ['caller_name',null]]);
});
