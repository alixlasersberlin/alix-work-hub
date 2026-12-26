// OHNE DATENBANK, OHNE NETZ: Sicherungen der Testbranch-Funktion (testbranch/entry.ts). Jede Außenwirkung ist eine zählende Attrappe.
import { assertEquals } from 'jsr:@std/assert@1';
import { createTestbranchHandler, fixtureVerifier, guardProblem, LIVE_REF, TESTBRANCH_ORIGIN, TESTBRANCH_REF } from '../testbranch/entry.ts';
import { BASE } from '../src/wire.ts';

const good: Record<string, string> = {
  SUPABASE_URL: TESTBRANCH_ORIGIN, SUPABASE_SERVICE_ROLE_KEY: 'FAKE-TEST-ONLY', EANAMNESE_SS_OWN_ORIGIN: TESTBRANCH_ORIGIN,
  EANAMNESE_SS_EA_ORIGIN: 'https://eanamnese-test.example.invalid', CRON_SECRET: 'FAKE-TEST-ONLY-cron-00000000000000000000',
};
const env = (over: Record<string, string | undefined> = {}) => (name: string) => ({ ...good, ...over } as Record<string, string | undefined>)[name];

Deno.test('Testbranch-Sicherung: außerhalb des Testbranchs (echtes Projekt, fremde Adresse, falsche Origin, fehlende Gegenstelle) antwortet jede Route 503 – ohne Datenbank- oder Netzaufruf', async () => {
  const cases: [string, Record<string, string | undefined>][] = [
    ['LIVE_PROJECT', { SUPABASE_URL: `https://${LIVE_REF}.supabase.co`, EANAMNESE_SS_OWN_ORIGIN: `https://${LIVE_REF}.supabase.co` }],
    ['NOT_TESTBRANCH', { SUPABASE_URL: 'https://irgendein-anderes-projekt.supabase.co' }],
    ['NOT_TESTBRANCH', { SUPABASE_URL: `https://${TESTBRANCH_REF}.supabase.co.example.invalid` }],
    ['NOT_TESTBRANCH', { SUPABASE_URL: undefined }],
    ['OWN_ORIGIN', { EANAMNESE_SS_OWN_ORIGIN: 'https://alixwork.de' }],
    ['EA_ORIGIN', { EANAMNESE_SS_EA_ORIGIN: undefined }],
    ['EA_ORIGIN', { EANAMNESE_SS_EA_ORIGIN: 'http://eanamnese-test.example.invalid' }],
    ['EA_ORIGIN', { EANAMNESE_SS_EA_ORIGIN: 'https://eanamnese-test.example.invalid/' }],
    ['EA_ORIGIN', { EANAMNESE_SS_EA_ORIGIN: `https://${LIVE_REF}.supabase.co` }],
    ['CRON_SECRET', { CRON_SECRET: 'kurz' }],
  ];
  for (const [expected, over] of cases) {
    assertEquals(guardProblem(env(over)), expected);
    let calls = 0;
    const h = createTestbranchHandler(env(over), { rpc: () => { calls++; return Promise.resolve(null); }, fetch: (() => { calls++; return Promise.reject(new Error('x')); }) as typeof fetch, marker: () => { calls++; return Promise.resolve(true); } });
    for (const [method, path] of [['POST', `${BASE}/preflights`], ['POST', `${BASE}/contracts`], ['POST', `${BASE}/payments`], ['POST', `${BASE}/internal/run`], ['GET', `${BASE}/testbranch/health`]]) {
      const res = await h(new Request(`https://x.invalid${path}`, { method, body: method === 'POST' ? '{}' : undefined }));
      assertEquals([res.status, (await res.json()).error.code], [503, 'TESTBRANCH_GUARD'], `${expected} ${path}`);
    }
    assertEquals((await h(new Request('https://x.invalid/functions/v1/eanamnese-api/v1/contracts', { method: 'POST', body: '{}' }))).status, 404);
    assertEquals(calls, 0);
  }
  assertEquals(guardProblem(env()), null);
});

Deno.test('Testbranch-Sicherung: ohne Datenbank-Markierung 503; Zustand lesbar; Lauf und PDF nur mit Zeitplan-Geheimnis; übrige Routen der echten Funktion fehlen', async () => {
  let marked = false, rpcCalls = 0;
  const h = createTestbranchHandler(env(), { rpc: () => { rpcCalls++; return Promise.resolve({ enabled: false, collection_enabled: false, earliest_contract_start: null }); }, fetch: (() => Promise.reject(new Error('kein Netz'))) as typeof fetch, marker: () => Promise.resolve(marked), log: () => {} });
  const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: string) => { const r = await h(new Request(`${TESTBRANCH_ORIGIN}${path}`, { method, headers, body })); return [r.status, await r.json().catch(() => null)] as const; };
  assertEquals((await call('POST', `${BASE}/preflights`, {}, '{}'))[1].error.fields, ['DATABASE_MARKER']);
  assertEquals(await call('GET', `${BASE}/testbranch/health`), [200, { ok: false, testbranch: true, ref: TESTBRANCH_REF, version: 'ea-selfservice-v1', database_marker: false, mail: 'fake', stripe: 'none', vat_check: 'fixture', new_contract_issuer: 'MM' }]);
  assertEquals(rpcCalls, 0);
  marked = true;
  assertEquals((await call('GET', `${BASE}/testbranch/health`))[1].ok, true);
  assertEquals([(await call('POST', `${BASE}/internal/run`, {}, '{}'))[0], (await call('POST', `${BASE}/internal/run`, { Authorization: 'Bearer falsch' }, '{}'))[0], (await call('POST', `${BASE}/internal/pdf`, {}, '{}'))[0]], [401, 401, 401]);
  const auth = { Authorization: `Bearer ${good.CRON_SECRET}` };
  assertEquals((await call('POST', `${BASE}/internal/run`, auth, '{"today":"2027-02-30"}'))[0], 400);
  const run = await call('POST', `${BASE}/internal/run`, auth, '{"today":"2027-02-15"}');
  assertEquals([run[0], run[1].date, run[1].dry_run, run[1].skipped], [200, '2027-02-15', true, 'SELFSERVICE_SWITCH_OFF']);
  // Unsignierte Anfrage an eine Selfservice-Route und Routen des Kalendermonatslaufs.
  assertEquals([(await call('POST', `${BASE}/contracts`, {}, '{}'))[0], (await call('POST', '/functions/v1/eanamnese-api/v1/contracts', {}, '{}'))[0], (await call('GET', '/functions/v1/eanamnese-api/v1/health'))[0]], [400, 404, 404]);
});

Deno.test('Testbranch: künstliche USt-IdNr.-Prüfung ohne Netz – nur …999 gültig, …000 ungültig, alles andere nicht prüfbar (→ Prüfliste)', async () => {
  assertEquals([await fixtureVerifier.vat('DE 999 999 999'), await fixtureVerifier.vat('DE000000000'), await fixtureVerifier.vat('DE123456789'), await fixtureVerifier.vat('ATU12345678')], ['valid', 'invalid', 'unavailable', 'unavailable']);
});
