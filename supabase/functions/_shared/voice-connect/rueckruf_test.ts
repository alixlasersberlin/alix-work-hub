import { assertEquals } from 'jsr:@std/assert@1';
import { handleCallback } from './callback.ts';
import { escalateDue, notifyNew, type Notification, type NotifyDeps, type NotifyRow } from './notify.ts';
import { applyChange, DEFAULT_CONFIG, dueAt, isOverdue, parseConfig, recipientsFor } from './rueckruf.ts';
import type { VoiceStore } from './store.ts';
import { configToSave } from '../../voice-connect-admin/zentrale.ts';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

Deno.test('Frist: 2 Geschäftsstunden, Mo–Fr 10–17 Uhr Berlin', () => {
  // Eingang Mittwoch 05:38 Berlin (Winterzeit) ⇒ fällig 12:00 Berlin
  assertEquals(dueAt('2026-12-23T04:38:00Z', DEFAULT_CONFIG), '2026-12-23T11:00:00.000Z');
  // Eingang Freitag 16:30 Berlin ⇒ 30 Minuten Freitag, Rest Montag ⇒ 11:30 Berlin
  assertEquals(dueAt('2026-12-18T15:30:00Z', DEFAULT_CONFIG), '2026-12-21T10:30:00.000Z');
  // Sommerzeit: Dienstag 11:00 Berlin (09:00 UTC) ⇒ 13:00 Berlin
  assertEquals(dueAt('2026-07-07T09:00:00Z', DEFAULT_CONFIG), '2026-07-07T11:00:00.000Z');
  // Samstag ⇒ Montag 12:00 Berlin
  assertEquals(dueAt('2026-12-19T12:00:00Z', DEFAULT_CONFIG), '2026-12-21T11:00:00.000Z');
});

Deno.test('Überfällig sind nur offene Rückrufe nach Fristablauf', () => {
  const created = '2026-12-23T04:38:00Z';
  const after = Date.parse('2026-12-23T11:00:01Z');
  assertEquals(isOverdue({ status: 'new', created_at: created }, DEFAULT_CONFIG, after), true);
  assertEquals(isOverdue({ status: 'in_progress', created_at: created }, DEFAULT_CONFIG, after), true);
  assertEquals(isOverdue({ status: 'done', created_at: created }, DEFAULT_CONFIG, after), false);
  assertEquals(isOverdue({ status: 'new', created_at: created }, DEFAULT_CONFIG, Date.parse('2026-12-23T10:59:00Z')), false);
});

Deno.test('Regeln: leer oder unlesbar ⇒ Vorschlag, Benachrichtigung und Eskalation aus', () => {
  for (const raw of [{}, null, { deadline_hours: 'viel' }]) {
    const { config, confirmed } = parseConfig(raw);
    assertEquals([confirmed, config.notify_enabled, config.escalation_enabled, config.deadline_hours], [false, false, false, 2]);
  }
  assertEquals(recipientsFor([U1, GONE, U1], [U1, U2]), [U1]);
});

Deno.test('Regeln speichern: nur berechtigte Empfänger, Eskalation nie ohne Empfänger und nie rückwirkend', () => {
  const now = '2026-12-23T08:00:00.000Z';
  assertEquals('error' in configToSave({ recipients: { sales: [GONE] } }, {}, [U1], now), true);
  assertEquals('error' in configToSave({ escalation_enabled: true }, {}, [U1], now), true);
  assertEquals('error' in configToSave({ business_start: '18:00' }, {}, [U1], now), true);
  const on = configToSave({ escalation_enabled: true, escalation_recipients: [U1], escalation_since: '2020-01-01T00:00:00Z' }, {}, [U1], now) as any;
  assertEquals(on.config.escalation_since, now); // ein mitgeschickter früherer Zeitpunkt zählt nicht
  const kept = configToSave({ escalation_enabled: true, escalation_recipients: [U1] }, on.config, [U1], '2026-12-24T08:00:00.000Z') as any;
  assertEquals(kept.config.escalation_since, now);
  assertEquals((configToSave({ escalation_enabled: false }, on.config, [U1], now) as any).config.escalation_since, null);
});

Deno.test('Bearbeitung: Übernahme, Statuswechsel und Notiz hinterlassen Verlauf ohne Notiztext', () => {
  const row = { status: 'new' as const, handled_by: null, handled_at: null, internal_note: null, history: [] };
  const me = { id: U1, name: 'Erika Beispiel' };
  const now = '2026-12-23T09:00:00.000Z';
  const taken = applyChange(row, { take_over: true }, me, now)!;
  assertEquals([taken.status, taken.handled_by, taken.handled_at], ['in_progress', U1, null]);
  assertEquals((taken.history as any[]).map((h) => h.action), ['uebernommen', 'status']);
  const done = applyChange({ ...row, status: 'in_progress', handled_by: U1 }, { status: 'done', internal_note: ' Erreicht. ' }, me, now)!;
  assertEquals([done.status, done.handled_at, done.internal_note], ['done', now, 'Erreicht.']);
  assertEquals(JSON.stringify(done.history).includes('Erreicht'), false);
  const reopened = applyChange({ ...row, status: 'done', handled_by: U1, handled_at: now }, { status: 'in_progress' }, { id: U2, name: 'B' }, now)!;
  assertEquals([reopened.handled_at, 'handled_by' in reopened], [null, false]); // Bearbeiter bleibt, bis jemand übernimmt
  assertEquals(applyChange({ ...row, status: 'in_progress', handled_by: U1 }, { status: 'in_progress', take_over: true, internal_note: '' }, me, now), null);
});

function deps(over: { config?: unknown; rows?: Partial<NotifyRow>[]; staff?: string[] } = {}) {
  const rows: NotifyRow[] = (over.rows ?? [{}]).map((r, i) => ({ id: `cb-${i + 1}`, tenant_id: 't-de', department: 'lieferungen', status: 'new', is_test: false, notified_at: null, escalated_at: null, created_at: '2026-12-23T04:38:00Z', ...r }));
  const sent: Notification[] = [];
  const d: NotifyDeps = {
    callback: async (id) => rows.find((r) => r.id === id) ?? null,
    openCallbacks: async () => rows,
    config: async () => over.config ?? {},
    eligibleStaff: async () => (over.staff ?? [U1, U2]).map((id) => ({ id, name: 'x', roles: ['Admin'] })),
    claim: async (id, column) => { const r = rows.find((x) => x.id === id)!; if (r[column]) return false; r[column] = 'now'; return true; },
    insert: async (n) => { sent.push(...n); },
  };
  return { d, sent, rows };
}
const NOTIFY = { notify_enabled: true, recipients: { lieferungen: [U1, GONE] } };
const NOW = '2026-12-23T12:00:00.000Z';

Deno.test('Benachrichtigung: ohne Regel oder ohne Empfänger geht nichts raus', async () => {
  const off = deps();
  assertEquals(await notifyNew('cb-1', off.d, NOW), 'disabled');
  const other = deps({ config: { notify_enabled: true, recipients: { sales: [U1] } } });
  assertEquals(await notifyNew('cb-1', other.d, NOW), 'no_recipients');
  const noAccess = deps({ config: NOTIFY, staff: [U2] });
  assertEquals(await notifyNew('cb-1', noAccess.d, NOW), 'no_recipients');
  const test = deps({ config: NOTIFY, rows: [{ is_test: true }] });
  assertEquals(await notifyNew('cb-1', test.d, NOW), 'test');
  assertEquals([off.sent, other.sent, noAccess.sent, test.sent].map((s) => s.length), [0, 0, 0, 0]);
});

Deno.test('Benachrichtigung: je Rückruf einmal, nur an berechtigte Empfänger, ohne Anruferdaten', async () => {
  const { d, sent } = deps({ config: NOTIFY });
  assertEquals(await notifyNew('cb-1', d, NOW), 'sent');
  assertEquals(await notifyNew('cb-1', d, NOW), 'already');
  assertEquals(sent.map((n) => n.user_id), [U1]);
  assertEquals(sent[0].action_url, '/operation/rueckrufzentrale?id=cb-1');
  assertEquals(Object.keys(sent[0].metadata).sort(), ['kind', 'voice_callback_id']);
});

Deno.test('Eskalation: aus bis eingeschaltet, nie rückwirkend, nur offen und überfällig, einmal je Rückruf', async () => {
  const off = deps();
  assertEquals(await escalateDue('t-de', off.d, NOW), { escalated: 0, reason: 'disabled' });
  const cfg = { escalation_enabled: true, escalation_recipients: [U2], escalation_since: '2026-12-23T05:00:00.000Z' };
  const { d, sent } = deps({ config: cfg, rows: [
    { created_at: '2026-12-23T04:38:00Z' },                 // vor dem Einschalten eingegangen
    { created_at: '2026-12-23T06:00:00Z' },                 // fällig 12:00 Berlin = 11:00 UTC ⇒ überfällig
    { created_at: '2026-12-23T06:00:00Z', status: 'done' }, // erledigt
    { created_at: '2026-12-23T06:00:00Z', is_test: true },  // Test
    { created_at: '2026-12-23T10:30:00Z' },                 // noch in der Frist
  ] });
  assertEquals(await escalateDue('t-de', d, NOW), { escalated: 1 });
  assertEquals(await escalateDue('t-de', d, NOW), { escalated: 0 });
  assertEquals(sent.map((n) => [n.user_id, n.metadata.voice_callback_id, n.priority]), [[U2, 'cb-2', 'urgent']]);
  assertEquals((await escalateDue('t-de', deps({ config: { ...cfg, escalation_recipients: [GONE] } }).d, NOW)).reason, 'no_recipients');
});

const SECRET = 'synthetic-test-secret-0123456789abcdef';
function store(mode: 'test' | 'active'): VoiceStore {
  const saved: any[] = [];
  return {
    settings: async () => ({ tenant_id: 't-de', mode, lookup_enabled: true, callback_enabled: true, summary_enabled: false, expected_agent_id: 'agent_x', summary_retention_days: 30 }),
    customerPhones: async () => [], recordLookup: async () => {}, rateLimited: async () => false,
    findCallback: async (_t, key) => saved.find((c) => c.idempotency_key === key) ?? null,
    insertCallback: async (row) => { const r = { ...row, id: `cb-${saved.length + 1}-000000` }; saved.push(r); return r; },
    summaryReceived: async () => false, saveSummary: async () => {}, purgeExpired: async () => {},
  };
}
const request = (phone: string) => new Request('https://example.invalid/fn', { method: 'POST', headers: { 'x-voice-secret': SECRET },
  body: JSON.stringify({ agent_id: 'agent_x', conversation_id: 'conv_1', explicit_request: true, name_asked: true, phone, department: 'technik' }) });

Deno.test('Webhook: Benachrichtigung nur beim ersten echten Eingang; ein Fehler dort ändert die Antwort nicht', async () => {
  const calls: string[] = [];
  const live = store('active');
  const first = await handleCallback(request('+49 171 5550100'), { secret: SECRET, store: live, onCreated: async (id) => { calls.push(id); throw new Error('boom'); } });
  assertEquals([first.status, (await first.json()).duplicate], [200, false]);
  const again = await handleCallback(request('+49 171 5550100'), { secret: SECRET, store: live, onCreated: async (id) => { calls.push(id); } });
  assertEquals((await again.json()).duplicate, true);
  assertEquals(calls.length, 1);
  await handleCallback(request('030 23125 007'), { secret: SECRET, store: store('test'), onCreated: async (id) => { calls.push(id); } });
  assertEquals(calls.length, 1);
});
