import { assertEquals } from 'jsr:@std/assert@1';
import { handle, type HandlerDeps } from '../src/handler.ts';
import { PATHS, signedHeaders, VERSION, parseCollectionRequest, parseContractEvent } from '../src/wire.ts';
import { world } from './memory_store.ts';
import { contractEvent, CUSTOMERS } from './helpers.ts';

// Ausschließlich Testschlüssel; keine echten Zugangsdaten.
const SECRETS: Record<string, string> = {
  EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET: 'unit-test-ss-in-sandbox-not-a-real-key-0000000001',
  EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET: 'unit-test-ss-in-production-not-a-real-key-000002',
  EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET: 'unit-test-ss-out-sandbox-not-a-real-key-00000003',
  EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET: 'unit-test-ss-out-production-not-a-real-key-00004',
};
const ORIGIN = 'https://alixwork.test';
const NOW = 1_800_000_000;
function setup(enabled = true) {
  const sandbox = world({ enabled, collection_enabled: enabled }, CUSTOMERS), production = world({ enabled, collection_enabled: enabled }, CUSTOMERS);
  const deps: HandlerDeps = { origin: ORIGIN, now: () => NOW, today: () => '2027-01-15', secret: (n) => SECRETS[n], env: { sandbox: sandbox.deps, production: production.deps } };
  return { sandbox, production, deps };
}
type Opt = { keyId?: string; secret?: string; origin?: string; skew?: number; nonce?: string; tamper?: boolean; version?: string; idem?: string; host?: string };
async function call(deps: HandlerDeps, method: string, path: string, payload?: Record<string, unknown>, o: Opt = {}) {
  const body = payload === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(payload));
  const keyId = o.keyId ?? 'ss-in-production-v1';
  const headers = await signedHeaders(o.secret ?? SECRETS.EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET, {
    keyId, method, origin: o.origin ?? ORIGIN, path, timestamp: String(NOW + (o.skew ?? 0)), nonce: o.nonce ?? crypto.randomUUID(), eventId: o.idem ?? String(payload?.event_id ?? ''), body,
  });
  if (o.version) headers['X-EA-SS-Version'] = o.version;
  const sent = o.tamper ? new TextEncoder().encode(JSON.stringify({ ...payload, tariff_code: 'booking-anamnesis' })) : body;
  const res = await handle(new Request(`${o.host ?? ORIGIN}${path}`, { method, headers, body: method === 'GET' ? undefined : sent }), deps);
  return { status: res.status, data: await res.json() };
}
const ev = (id: string) => contractEvent(id, 'booking', 'direct', '2027-01-15') as unknown as Record<string, unknown>;

Deno.test('Signatur: gültige Meldung angenommen; Manipulation, falsche Origin, Version, Schlüssel, Zeit und Wiederholung abgewiesen', async () => {
  const { deps, production, sandbox } = setup();
  const ok = await call(deps, 'POST', PATHS.contracts, ev('w1'));
  assertEquals([ok.status, ok.data.invoice.status, ok.data.invoice.payment], [201, 'issued', 'paid']);
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { tamper: true })).status, 401);
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { origin: 'https://angreifer.test' })).status, 401);
  // Der Host der Anfrage zählt nicht: auch wenn Host und signierte Origin übereinstimmend fremd sind, wird abgewiesen.
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { origin: 'https://angreifer.test', host: 'https://angreifer.test' })).status, 401);
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { version: 'ea-selfservice-v0' })).data.error.code, 'VERSION_UNSUPPORTED');
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { secret: 'x'.repeat(48) })).status, 401);
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { skew: -900 })).data.error.code, 'SIGNATURE_EXPIRED');
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { idem: 'anderer-schluessel' })).status, 400);
  // Schlüssel der Gegenrichtung und der bestehenden Schnittstelle gelten hier nicht.
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { keyId: 'ss-out-production-v1', secret: SECRETS.EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET })).status, 401);
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('w2'), { keyId: 'production-v1' })).status, 401);
  const nonce = crypto.randomUUID();
  assertEquals((await call(deps, 'GET', `${PATHS.contracts}/w1`, undefined, { nonce })).status, 200);
  assertEquals((await call(deps, 'GET', `${PATHS.contracts}/w1`, undefined, { nonce })).data.error.code, 'REPLAY_REJECTED');
  assertEquals([production.invoices().length, sandbox.invoices().length], [1, 0]);
});

Deno.test('Umgebungstrennung: Sandbox-Schlüssel erreicht nie den Produktionsspeicher', async () => {
  const { deps, production, sandbox } = setup();
  const res = await call(deps, 'POST', PATHS.contracts, ev('s1'), { keyId: 'ss-in-sandbox-v1', secret: SECRETS.EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET });
  assertEquals(res.status, 201);
  assertEquals([sandbox.state.contracts.size, production.state.contracts.size, production.invoices().length], [1, 0, 0]);
  assertEquals((await call(deps, 'GET', `${PATHS.contracts}/s1`)).data.error.code, 'CONTRACT_NOT_FOUND');
  assertEquals((await call(deps, 'POST', PATHS.contracts, ev('s2'), { keyId: 'ss-in-sandbox-v1' })).status, 401);
});

Deno.test('Schalter standardmäßig AUS: signierte Meldung wird abgelehnt und hinterlässt nichts', async () => {
  const { deps, production } = setup(false);
  const res = await call(deps, 'POST', PATHS.contracts, ev('off1'));
  assertEquals([res.status, res.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
  assertEquals((await call(deps, 'GET', `${PATHS.contracts}/off1`)).data.error.code, 'ENVIRONMENT_DISABLED');
  assertEquals([production.state.contracts.size, production.state.events.size, production.invoices().length, production.sent.mails.length], [0, 0, 0, 0]);
});

Deno.test('Nutzdaten: unbekannte Felder abgelehnt, Gesundheitsfelder als FORBIDDEN_DATA ohne Feldnamen, Pflichtfelder geprüft', async () => {
  const { deps, production } = setup();
  const forbidden = await call(deps, 'POST', PATHS.contracts, { ...ev('p1'), patient_name: 'x' });
  assertEquals([forbidden.status, forbidden.data.error.code, forbidden.data.error.fields], [400, 'FORBIDDEN_DATA', []]);
  const nested = await call(deps, 'POST', PATHS.contracts, { ...ev('p1'), billing_party: { ...(ev('p1').billing_party as object), diagnose: 'x' } });
  assertEquals(nested.data.error.code, 'FORBIDDEN_DATA');
  const extra = await call(deps, 'POST', PATHS.contracts, { ...ev('p1'), note: 'x' });
  assertEquals([extra.status, extra.data.error.fields], [400, ['*']]);
  assertEquals(parseContractEvent({ ...ev('p1'), currency: 'CHF', checkout_mode: 'trial' }), { ok: false, code: 'INVALID_INPUT', fields: ['checkout_mode', 'currency'] });
  assertEquals(parseContractEvent({ ...ev('p1'), payment: { payment_intent_id: 'in_123', status: 'succeeded', amount_minor: 2255, paid_at: '2027-01-15T11:00:00Z' } }).ok, false);
  assertEquals(production.state.contracts.size, 0);
  assertEquals(VERSION, 'ea-selfservice-v1');
  assertEquals(parseCollectionRequest({ version: VERSION }).ok, false);
});
