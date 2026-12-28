import { assertEquals } from 'jsr:@std/assert@1';
import { handleLookup } from './lookup.ts';
import { NEUTRAL_GREETING, type GreetingName } from './greeting.ts';
import { closureFor, closureGreeting, easterDay } from './holidays.ts';
import type { VoiceSettings, VoiceStore } from './store.ts';

// Ausschließlich erfundene Kontakte und feste Zeitpunkte; keine Datenbank, keine echten Aufrufe.
const SECRET = 'synthetic-test-secret-0123456789abcdef';
const MAIN = 'agent_2701ma668kjdeen92qn1aa8n30n9';
const HELPER = 'agent_2801magr4nxdeb6s73mbv3hv8cb7';
const TENANT = '8e2ae7d9-8c34-46d1-9e6a-180e4871a905';
const PERSONAL_REST = ', Herr Beispiel. Schön, dass Sie wieder anrufen! Ich bin Ihr persönlicher KI-Assistent von ALIX LASERS.';
const NEUTRAL_REST = ' und herzlich willkommen bei ALIX LASERS. Ich bin Ihr persönlicher KI-Assistent.';
const ASK = ' Wie kann ich Ihnen helfen?';
const notice = (label: string) => ` Heute ist ${label}, deshalb haben wir geschlossen. Gern nehme ich einen Rückrufwunsch für Sie auf.`;

function memory(over: Partial<VoiceSettings> = {}, failSettings = false) {
  const state = { phoneReads: 0, consentReads: 0 };
  const consent: GreetingName = { salutation: 'herr', first_name: 'Max', last_name: 'Beispiel' };
  const settings: VoiceSettings = { tenant_id: TENANT, mode: 'active', lookup_enabled: true, callback_enabled: true, summary_enabled: true, expected_agent_id: MAIN, summary_retention_days: 30, ...over };
  const store: VoiceStore = {
    settings: async () => { if (failSettings) throw new Error('db'); return settings; },
    customerPhones: async () => { state.phoneReads++; return [{ id: 'c1', phone: '0171 5550100' }]; },
    greetingConsent: async (_t, id) => { state.consentReads++; return id === 'c1' ? consent : null; },
    previousCustomerCall: async () => true, // Feiertagsfälle betreffen einen wiederkehrenden Kunden.
    recordLookup: async () => {}, rateLimited: async () => false, findCallback: async () => null,
    insertCallback: async () => ({ id: 'cb-1-0000' }), summaryReceived: async () => false, saveSummary: async () => {}, purgeExpired: async () => {},
  };
  return { store, state };
}
const post = (body: unknown) => new Request('https://example.invalid/fn', { method: 'POST', headers: { 'x-voice-secret': SECRET }, body: JSON.stringify(body) });
const call = async (store: VoiceStore, instant: string, caller = '01715550100', extra: Record<string, unknown> = {}) =>
  (await handleLookup(post({ caller_id: caller, agent_id: MAIN, conversation_id: 'second-call' }), { secret: SECRET, store, greetingAgent: MAIN, now: () => new Date(instant), ...extra })).json();

// Erwartete Schließtage unabhängig vom Rechenweg notiert (Berliner Mittag als UTC).
const CLOSED = [
  ['2026-01-01', 'Neujahr'], ['2026-04-03', 'Karfreitag'], ['2026-04-05', 'Ostersonntag'], ['2026-04-06', 'Ostermontag'],
  ['2026-05-01', 'der Tag der Arbeit'], ['2026-05-14', 'Christi Himmelfahrt'], ['2026-05-24', 'Pfingstsonntag'], ['2026-05-25', 'Pfingstmontag'],
  ['2026-10-03', 'der Tag der Deutschen Einheit'], ['2026-10-31', 'der Reformationstag'], ['2026-12-24', 'Heiligabend'],
  ['2026-12-25', 'der erste Weihnachtsfeiertag'], ['2026-12-26', 'der zweite Weihnachtsfeiertag'], ['2026-12-31', 'Silvester'], ['2027-01-01', 'Neujahr'],
  // Bewegliche Feiertage weiterer Jahre: früher Termin, Schaltjahr, spätestmögliches Ostern.
  ['2027-03-26', 'Karfreitag'], ['2027-03-28', 'Ostersonntag'], ['2027-03-29', 'Ostermontag'], ['2027-05-06', 'Christi Himmelfahrt'], ['2027-05-16', 'Pfingstsonntag'], ['2027-05-17', 'Pfingstmontag'],
  ['2028-04-14', 'Karfreitag'], ['2028-04-16', 'Ostersonntag'], ['2028-04-17', 'Ostermontag'], ['2028-05-25', 'Christi Himmelfahrt'], ['2028-06-04', 'Pfingstsonntag'], ['2028-06-05', 'Pfingstmontag'],
  ['2038-04-23', 'Karfreitag'], ['2038-04-25', 'Ostersonntag'], ['2038-04-26', 'Ostermontag'], ['2038-06-03', 'Christi Himmelfahrt'], ['2038-06-13', 'Pfingstsonntag'], ['2038-06-14', 'Pfingstmontag'],
  ['2027-12-24', 'Heiligabend'], ['2027-12-31', 'Silvester'], ['2031-12-24', 'Heiligabend'], ['2031-12-31', 'Silvester'],
] as const;

Deno.test('Schließtage: Brandenburger Feiertage sowie Heiligabend und Silvester, jedes Jahr', () => {
  for (const [day, label] of CLOSED) assertEquals([day, closureFor(new Date(`${day}T11:00:00Z`))], [day, { status: 'closed', label }]);
});

Deno.test('Schließtage: normale Tage, Wochenenden und Feiertage anderer Länder bleiben normal', () => {
  // u. a. Heilige Drei Könige, Karsamstag, Fronleichnam, Mariä Himmelfahrt, Allerheiligen, Buß- und Bettag, Tage zwischen den Jahren.
  for (const day of ['2026-01-02', '2026-01-06', '2026-04-02', '2026-04-04', '2026-04-07', '2026-05-13', '2026-05-15', '2026-05-26', '2026-06-04', '2026-08-15',
    '2026-10-02', '2026-10-04', '2026-11-01', '2026-11-18', '2026-12-23', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2027-01-02', '2027-01-03', '2028-02-29']) {
    assertEquals([day, closureFor(new Date(`${day}T11:00:00Z`))], [day, { status: 'normal', label: null }]);
  }
});

Deno.test('Schließtage: Ostersonntag der Jahre 2024–2038 stimmt mit dem Kalender überein', () => {
  const known: Record<number, string> = { 2024: '03-31', 2025: '04-20', 2026: '04-05', 2027: '03-28', 2028: '04-16', 2029: '04-01', 2030: '04-21', 2031: '04-13', 2032: '03-28', 2033: '04-17', 2034: '04-09', 2035: '03-25', 2036: '04-13', 2037: '04-05', 2038: '04-25' };
  for (const [year, md] of Object.entries(known)) assertEquals(new Date(easterDay(Number(year)) * 86_400_000).toISOString().slice(0, 10), `${year}-${md}`);
});

// Tagesgrenzen in Berliner Ortszeit: Winterzeit = UTC+1, Sommerzeit = UTC+2.
const EDGES = [
  ['23.12. 23:59:59', '2026-12-23T22:59:59Z', 'normal'], ['Heiligabend 00:00', '2026-12-23T23:00:00Z', 'closed'],
  ['Heiligabend 23:59:59', '2026-12-24T22:59:59Z', 'closed'], ['1. Weihnachtstag 00:00', '2026-12-24T23:00:00Z', 'closed'],
  ['2. Weihnachtstag 23:59:59', '2026-12-26T22:59:59Z', 'closed'], ['27.12. 00:00', '2026-12-26T23:00:00Z', 'normal'],
  ['30.12. 23:59:59', '2026-12-30T22:59:59Z', 'normal'], ['Silvester 00:00', '2026-12-30T23:00:00Z', 'closed'],
  ['Silvester 23:59:59', '2026-12-31T22:59:59Z', 'closed'], ['Neujahr 00:00', '2026-12-31T23:00:00Z', 'closed'],
  ['Neujahr 23:59:59', '2027-01-01T22:59:59Z', 'closed'], ['2.1. 00:00', '2027-01-01T23:00:00Z', 'normal'],
  ['Pfingstsamstag 23:59:59 (Sommerzeit)', '2026-05-23T21:59:59Z', 'normal'], ['Pfingstsonntag 00:00 (Sommerzeit)', '2026-05-23T22:00:00Z', 'closed'],
  ['Pfingstmontag 23:59:59 (Sommerzeit)', '2026-05-25T21:59:59Z', 'closed'], ['Dienstag nach Pfingsten 00:00', '2026-05-25T22:00:00Z', 'normal'],
  ['2.10. 23:59:59 (Sommerzeit)', '2026-10-02T21:59:59Z', 'normal'], ['3.10. 00:00 (Sommerzeit)', '2026-10-02T22:00:00Z', 'closed'],
  ['30.10. 23:59:59 (wieder Winterzeit)', '2026-10-30T22:59:59Z', 'normal'], ['31.10. 00:00', '2026-10-30T23:00:00Z', 'closed'],
  // Ostersonntag 2027 ist zugleich der Tag der Umstellung auf Sommerzeit.
  ['Karsamstag 2027 23:59:59', '2027-03-27T22:59:59Z', 'normal'], ['Ostersonntag 2027 00:00', '2027-03-27T23:00:00Z', 'closed'],
  ['Ostersonntag 2027 nach der Umstellung', '2027-03-28T01:00:00Z', 'closed'], ['Ostermontag 2027 23:59:59', '2027-03-29T21:59:59Z', 'closed'],
  ['Dienstag nach Ostern 2027 00:00', '2027-03-29T22:00:00Z', 'normal'],
] as const;

Deno.test('Schließtage: Tagesgrenzen, Jahreswechsel und Sommer-/Winterzeit nach Berliner Kalendertag', async () => {
  const { store } = memory();
  for (const [label, instant, status] of EDGES) {
    assertEquals([label, closureFor(new Date(instant)).status], [label, status]);
    assertEquals([label, (await call(store, instant, 'anonymous')).dynamic_variables.holiday_status], [label, status]);
  }
});

Deno.test('Schließtag: persönliche und neutrale Begrüßung behalten Name und Tageszeit und erhalten Hinweis mit Rückrufangebot', async () => {
  const { store } = memory();
  for (const [instant, opening, label] of [
    ['2026-12-24T07:00:00Z', 'Guten Morgen', 'Heiligabend'], ['2026-12-24T11:00:00Z', 'Guten Tag', 'Heiligabend'],
    ['2026-12-31T19:00:00Z', 'Guten Abend', 'Silvester'], ['2026-12-31T23:30:00Z', 'Guten Abend', 'Neujahr'],
    ['2026-04-03T06:00:00Z', 'Guten Morgen', 'Karfreitag'], ['2026-10-03T12:00:00Z', 'Guten Tag', 'der Tag der Deutschen Einheit'],
  ] as const) {
    assertEquals(await call(store, instant), { type: 'conversation_initiation_client_data', dynamic_variables: {
      lookup_status: 'known', identity_verified: false, alixwork_mode: 'active', holiday_status: 'closed',
      caller_greeting: opening + PERSONAL_REST + notice(label) + ASK,
    } });
    assertEquals(await call(store, instant, 'anonymous'), { type: 'conversation_initiation_client_data', dynamic_variables: {
      lookup_status: 'unknown', identity_verified: false, alixwork_mode: 'active', holiday_status: 'closed',
      caller_greeting: opening + NEUTRAL_REST + notice(label) + ASK,
    } });
  }
  assertEquals((await call(store, '2026-12-24T11:00:00Z')).dynamic_variables.caller_greeting,
    'Guten Tag, Herr Beispiel. Schön, dass Sie wieder anrufen! Ich bin Ihr persönlicher KI-Assistent von ALIX LASERS. Heute ist Heiligabend, deshalb haben wir geschlossen. Gern nehme ich einen Rückrufwunsch für Sie auf. Wie kann ich Ihnen helfen?');
});

Deno.test('Schließtag: an normalen Tagen bleibt die Begrüßung unverändert und holiday_status ist normal', async () => {
  const { store } = memory();
  assertEquals((await call(store, '2026-12-23T11:00:00Z')).dynamic_variables, { lookup_status: 'known', identity_verified: false, alixwork_mode: 'active', holiday_status: 'normal', caller_greeting: 'Guten Tag' + PERSONAL_REST + ASK });
  assertEquals((await call(store, '2026-12-23T11:00:00Z', 'anonymous')).dynamic_variables, { lookup_status: 'unknown', identity_verified: false, alixwork_mode: 'active', holiday_status: 'normal', caller_greeting: NEUTRAL_GREETING });
  assertEquals(closureGreeting(NEUTRAL_GREETING, { status: 'normal', label: null }), NEUTRAL_GREETING);
});

Deno.test('Schließtag: neutrale Rückfälle (aus, nicht erreichbar, ungültig, Testmodus) nennen keinen Namen und lesen im Testmodus keine Kunden', async () => {
  const closed = 'Guten Tag' + NEUTRAL_REST + notice('Heiligabend') + ASK;
  for (const [m, caller, status, mode] of [
    [memory({ mode: 'off' }), '01715550100', 'disabled', 'off'], [memory({ lookup_enabled: false }), '01715550100', 'disabled', 'active'],
    [memory({}, true), '01715550100', 'unavailable', 'unknown'], [memory(), 'x'.repeat(60), 'invalid_request', 'unknown'],
    [memory({ mode: 'test' }), '+493023125001', 'known', 'test'], [memory({ mode: 'test' }), '01715550100', 'unknown', 'test'],
  ] as const) {
    assertEquals((await call(m.store, '2026-12-24T11:00:00Z', caller)).dynamic_variables, { lookup_status: status, identity_verified: false, alixwork_mode: mode, holiday_status: 'closed', caller_greeting: closed });
    if (mode !== 'active') assertEquals([m.state.phoneReads, m.state.consentReads], [0, 0]);
  }
});

Deno.test('Schließtag: bei Fehler oder Unklarheit unknown und unveränderte Begrüßung, nie eine behauptete Schließung', async () => {
  const { store } = memory();
  const fail = () => { throw new Error('calendar'); };
  assertEquals((await call(store, '2026-12-24T11:00:00Z', '01715550100', { closure: fail })).dynamic_variables,
    { lookup_status: 'known', identity_verified: false, alixwork_mode: 'active', holiday_status: 'unknown', caller_greeting: 'Guten Tag' + PERSONAL_REST + ASK });
  assertEquals((await call(store, '2026-12-24T11:00:00Z', 'anonymous', { closure: () => ({ status: 'unknown', label: 'Heiligabend' }) })).dynamic_variables.caller_greeting, NEUTRAL_GREETING);
  assertEquals(closureFor(new Date(NaN)), { status: 'unknown', label: null });
  assertEquals(closureFor(new Date('1999-12-24T11:00:00Z')), { status: 'unknown', label: null });
  assertEquals(closureGreeting(NEUTRAL_GREETING, { status: 'closed', label: null }), NEUTRAL_GREETING);
});

Deno.test('Schließtag: andere Agenten erhalten weder holiday_status noch Hinweis; Schlüsselprüfung unverändert', async () => {
  const now = () => new Date('2026-12-24T11:00:00Z');
  const other = await handleLookup(post({ caller_id: '01715550100', agent_id: HELPER }), { secret: SECRET, store: memory({ expected_agent_id: HELPER }).store, greetingAgent: MAIN, now });
  assertEquals(await other.json(), { type: 'conversation_initiation_client_data', dynamic_variables: { lookup_status: 'known', identity_verified: false, alixwork_mode: 'active' } });
  const forbidden = await handleLookup(post({ caller_id: '01715550100', agent_id: HELPER }), { secret: SECRET, store: memory().store, greetingAgent: MAIN, now });
  assertEquals([forbidden.status, await forbidden.json()], [403, { error: 'forbidden' }]);
  const none = await handleLookup(post({ caller_id: '01715550100', agent_id: MAIN }), { secret: SECRET, store: memory().store, now });
  assertEquals((await none.json()).dynamic_variables, { lookup_status: 'known', identity_verified: false, alixwork_mode: 'active' });
  const wrong = await handleLookup(new Request('https://example.invalid/fn', { method: 'POST', headers: { 'x-voice-secret': 'wrong-synthetic-secret-000000000000' }, body: JSON.stringify({ caller_id: 'anonymous', agent_id: MAIN }) }), { secret: SECRET, store: memory().store, greetingAgent: MAIN, now });
  assertEquals([wrong.status, await wrong.json()], [401, { error: 'unauthorized' }]);
});
