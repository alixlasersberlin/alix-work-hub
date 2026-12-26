import { assert, assertEquals } from 'jsr:@std/assert@1';
import { FUNCTION_PATH, parseSync, type Snapshot } from './contract.ts';
import { signRequest } from './auth.ts';
import { checkConfig, simulateMonth } from './rules.ts';
import { handle, type Deps } from './handler.ts';
import type { CommitArgs, ContractState, Store } from './service.ts';

const SECRET = 'unit-test-secret-not-a-real-key-0123456789';
const NOW = 1_800_000_000;

function memory() {
  const events = new Map<string, { hash: string; result: Record<string, unknown> }>();
  const bindings = new Map<string, { customer_number: string }>();
  const contracts = new Map<string, ContractState>();
  const nonces = new Set<string>();
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const store: Store = {
    async getEvent(id) { await tick(); return events.get(id) ?? null; },
    async getBinding(id) { await tick(); return bindings.get(id) ?? null; },
    async getContract(id) { await tick(); return contracts.get(id) ?? null; },
    async commit(a: CommitArgs) {
      await tick();
      const seen = events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const b = bindings.get(a.studio_id);
      if (b && b.customer_number !== a.customer_number) return { outcome: 'binding_conflict' };
      const c = contracts.get(a.contract_id);
      if (c && c.studio_id !== a.studio_id) return { outcome: 'binding_conflict' };
      if ((c ? c.version : null) !== a.expected_version) return { outcome: 'stale' };
      if (!b) bindings.set(a.studio_id, { customer_number: a.customer_number });
      if (a.contract) contracts.set(a.contract_id, a.contract);
      events.set(a.event_id, { hash: a.event_hash, result: a.result });
      return { outcome: 'committed', result: a.result };
    },
  };
  const deps: Deps = {
    now: () => NOW, secret: (n) => (n === 'EANAMNESE_SANDBOX_HMAC_SECRET' ? SECRET : undefined),
    async claimNonce(k, n) { const id = `${k}:${n}`; if (nonces.has(id)) return false; nonces.add(id); return true; },
    store,
  };
  return { deps, events, bindings, contracts };
}

const base = (over: Record<string, unknown> = {}, billing: Record<string, unknown> = {}) => ({
  event_id: 'evt-demo-0001', studio_id: 'studio-demo-01', studio_name: 'Teststudio Sonnenblick', alixwork_customer_number: 'TEST-ALIX-0001',
  contract_id: 'contract-demo-01', contract_version: 1, modules: ['forms', 'consent'], package: { code: 'demo-standard', name: 'Testpaket' },
  monthly_price_minor: 4900, currency: 'EUR', price_basis: 'net', contract_start: '2027-01-01', status: 'active', effective_from: '2027-01-01', effective_end: null,
  ...over,
  billing: { tax_treatment: 'domestic_standard', vat_rate_basis_points: 1900, first_billing_month: '2027-01', invoice_day: 1, due_days: 14, free_until: null, free_period_confirmed: true, partial_month_policy: 'calendar_days', ...billing },
});
const snap = (over = {}, billing = {}) => { const p = parseSync(base(over, billing)); if (!p.ok) throw new Error('fixture'); return p.data as Snapshot; };

type Opt = { secret?: string; ts?: number; nonce?: string; idem?: string | null; keyId?: string; signPath?: string; unsigned?: boolean; rawBody?: string };
async function call(deps: Deps, method: string, rest: string, payload?: unknown, o: Opt = {}) {
  const text = o.rawBody ?? (payload === undefined ? '' : JSON.stringify(payload));
  const body = new TextEncoder().encode(text);
  const timestamp = String(o.ts ?? NOW), nonce = o.nonce ?? crypto.randomUUID(), keyId = o.keyId ?? 'sandbox-v1';
  const idem = o.idem === null ? '' : o.idem ?? ((payload as any)?.event_id ?? '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!o.unsigned) {
    headers['X-EAnamnese-Key-Id'] = keyId; headers['X-EAnamnese-Timestamp'] = timestamp; headers['X-EAnamnese-Nonce'] = nonce;
    headers['X-EAnamnese-Signature'] = await signRequest(o.secret ?? SECRET, { keyId, method, path: o.signPath ?? `${FUNCTION_PATH}${rest}`, timestamp, nonce, idempotencyKey: idem, body });
    if (idem) headers['Idempotency-Key'] = idem;
  }
  const res = await handle(new Request(`https://x.supabase.co/eanamnese-api${rest}`, { method, headers, body: method === 'GET' ? undefined : body }), deps);
  return { status: res.status, data: await res.json() };
}
const SYNC = '/v1/sandbox/contracts/sync';
const status = (deps: Deps, month: string, id = 'contract-demo-01') => call(deps, 'GET', `/v1/sandbox/contracts/${id}/status?billing_month=${month}`);

// ---- Rechenregeln (Abschnitt 10.4) ----
Deno.test('voller Januar netto: 49,00 + 9,31 = 58,31, fällig 15.01.', () => {
  const s = simulateMonth([snap()], '2027-01', true);
  assertEquals([s.billable, s.net_minor, s.tax_minor, s.gross_minor, s.invoice_date, s.due_date], [true, 4900, 931, 5831, '2027-01-01', '2027-01-15']);
});
Deno.test('ausdrücklich brutto: 49,00 bleibt 49,00 = 41,18 + 7,82', () => {
  const s = simulateMonth([snap({ price_basis: 'gross' })], '2027-01', true);
  assertEquals([s.net_minor, s.tax_minor, s.gross_minor], [4118, 782, 4900]);
});
Deno.test('Beginn 20.01.: 12 von 31 Tagen = 18,97 + 3,60 = 22,57, fällig 03.02.', () => {
  const s = simulateMonth([snap({ contract_start: '2027-01-20', effective_from: '2027-01-20' })], '2027-01', true);
  assertEquals([s.billable_days, s.days_in_month, s.net_minor, s.tax_minor, s.gross_minor, s.invoice_date, s.due_date], [12, 31, 1897, 360, 2257, '2027-01-20', '2027-02-03']);
});
Deno.test('gratis bis 14.01.: 17 Tage = 26,87 + 5,11 = 31,98; Februar wieder voll', () => {
  const v = [snap({}, { free_until: '2027-01-14' })];
  const jan = simulateMonth(v, '2027-01', true);
  assertEquals([jan.billable_days, jan.net_minor, jan.tax_minor, jan.gross_minor, jan.invoice_date], [17, 2687, 511, 3198, '2027-01-15']);
  assertEquals(simulateMonth(v, '2027-02', true).net_minor, 4900);
});
Deno.test('Januar vollständig gratis: keine Rechnung', () => {
  const s = simulateMonth([snap({}, { free_until: '2027-01-31' })], '2027-01', true);
  assertEquals([s.billable, s.reason, s.gross_minor], [false, 'FREE_PERIOD', null]);
});
Deno.test('späterer erster Abrechnungsmonat: keine automatische Januarrechnung', () => {
  const v = [snap({}, { first_billing_month: '2027-02' })];
  assertEquals(simulateMonth(v, '2027-01', true).reason, 'BEFORE_FIRST_BILLING_MONTH');
  assertEquals(simulateMonth(v, '2027-02', true).gross_minor, 5831);
});
Deno.test('Schaltjahr und Monatslängen: Teilmonat nach tatsächlichen Tagen', () => {
  const s = simulateMonth([snap({ contract_start: '2028-02-15', effective_from: '2028-02-15' }, { first_billing_month: '2028-02' })], '2028-02', true);
  assertEquals([s.billable_days, s.days_in_month, s.net_minor], [15, 29, 2534]);
});
Deno.test('fehlende Bestätigungen sperren; nichts wird angenommen', () => {
  const c = checkConfig(snap({ price_basis: 'unconfirmed' }, { tax_treatment: null, vat_rate_basis_points: null, first_billing_month: null, invoice_day: null, due_days: null, free_period_confirmed: false, partial_month_policy: null }), true);
  assertEquals(c.status, 'pending_configuration');
  assertEquals(c.missing_fields.length, 8);
  const s = simulateMonth([snap({}, { free_period_confirmed: false })], '2027-01', true);
  assertEquals([s.billable, s.simulated_status, s.gross_minor], [false, 'pending_configuration', null]);
});
Deno.test('Sondersteuerfall, abweichende Fälligkeit, fehlender Empfänger und Nullpreis erzeugen keine Rechnung', () => {
  assertEquals(simulateMonth([snap({}, { tax_treatment: 'reverse_charge', vat_rate_basis_points: 0 })], '2027-01', true).reason, 'TAX_REVIEW_REQUIRED');
  assertEquals(simulateMonth([snap({}, { due_days: 30 })], '2027-01', true).reason, 'TERMS_REQUIRE_REVIEW');
  assertEquals(simulateMonth([snap()], '2027-01', false).reason, 'NO_RECIPIENT');
  const zero = simulateMonth([snap({ monthly_price_minor: 0 })], '2027-01', true);
  assertEquals([zero.billable, zero.reason], [false, 'ZERO_PRICE']);
});

// ---- Zugang ----
Deno.test('Signatur: unsigniert, falscher Schlüssel, fremde Kennung, anderer Pfad und veränderter Inhalt werden abgewiesen', async () => {
  const { deps, events } = memory();
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { unsigned: true })).status, 401);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { secret: 'y'.repeat(40) })).status, 401);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { keyId: 'unknown-v9' })).status, 401);
  // Die Produktionskennung existiert, ist hier aber ohne eigenen Schlüssel: nicht eingerichtet, kein Zugang.
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { keyId: 'production-v1' })).status, 503);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { signPath: `${FUNCTION_PATH}/v1/sandbox/contracts/sync` })).status, 401);
  const tampered = await call(deps, 'POST', SYNC, base(), { rawBody: JSON.stringify(base({ monthly_price_minor: 1 })), signPath: undefined });
  assertEquals(tampered.status, 201); // korrekt signierter anderer Inhalt ist ein eigener Aufruf …
  events.clear();
  const body = JSON.stringify(base());
  const ts = String(NOW), nonce = crypto.randomUUID();
  const sig = await signRequest(SECRET, { keyId: 'sandbox-v1', method: 'POST', path: `${FUNCTION_PATH}${SYNC}`, timestamp: ts, nonce, idempotencyKey: 'evt-demo-0001', body: new TextEncoder().encode(body) });
  const res = await handle(new Request(`https://x.supabase.co/eanamnese-api${SYNC}`, { method: 'POST', body: body.replace('4900', '4901'),
    headers: { 'X-EAnamnese-Key-Id': 'sandbox-v1', 'X-EAnamnese-Timestamp': ts, 'X-EAnamnese-Nonce': nonce, 'X-EAnamnese-Signature': sig, 'Idempotency-Key': 'evt-demo-0001' } }), deps);
  assertEquals(res.status, 401); // … ein nachträglich veränderter Inhalt nicht
});
Deno.test('Zeitfenster ±5 Minuten und Nonce nur einmal', async () => {
  const { deps } = memory();
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { ts: NOW - 301 })).data.error.code, 'SIGNATURE_EXPIRED');
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { ts: NOW + 301 })).data.error.code, 'SIGNATURE_EXPIRED');
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { ts: NOW - 299 })).status, 200);
  const nonce = crypto.randomUUID();
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health', undefined, { nonce })).status, 200);
  const again = await call(deps, 'GET', '/v1/sandbox/health', undefined, { nonce });
  assertEquals([again.status, again.data.error.code], [401, 'REPLAY_REJECTED']);
});
Deno.test('ohne hinterlegten Schlüssel: NOT_CONFIGURED; Nonce-Speicher gestört: keine Verarbeitung', async () => {
  const { deps, contracts } = memory();
  assertEquals((await call({ ...deps, secret: () => undefined }, 'GET', '/v1/sandbox/health')).data.error.code, 'NOT_CONFIGURED');
  assertEquals((await call({ ...deps, secret: () => 'short' }, 'GET', '/v1/sandbox/health')).status, 503);
  const down = await call({ ...deps, claimNonce: () => Promise.reject(new Error('down')) }, 'POST', SYNC, base());
  assertEquals([down.status, down.data.error.retryable, contracts.size], [503, true, 0]);
});
Deno.test('Produktion ist gesperrt, auch mit gültiger Sandbox-Signatur', async () => {
  const { deps, contracts } = memory();
  for (const [m, p, b] of [['GET', '/v1/production/health', undefined], ['POST', '/v1/production/contracts/sync', base()], ['GET', '/v1/production/contracts/contract-demo-01/status', undefined]] as const) {
    const r = await call(deps, m, p, b);
    assertEquals([r.status, r.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
  }
  assertEquals(contracts.size, 0);
});
Deno.test('Größe, Methode, Pfad', async () => {
  const { deps } = memory();
  assertEquals((await call(deps, 'POST', SYNC, undefined, { rawBody: JSON.stringify({ pad: 'x'.repeat(33 * 1024) }) })).status, 413);
  assertEquals((await call(deps, 'POST', '/v1/sandbox/health', {})).status, 405);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/invoices')).status, 404);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/health')).data.locks, { production_enabled: false, billing_enabled: false, real_invoices: false, customer_emails: false, live_customer_lookup: false });
});

// ---- Meldungen ----
Deno.test('bekannter künstlicher Kunde: Vermerk simuliert, keine echten Effekte', async () => {
  const { deps } = memory();
  const r = await call(deps, 'POST', SYNC, base());
  assertEquals(r.status, 201);
  assertEquals([r.data.replayed, r.data.customer_match.status, r.data.note, r.data.billing.status, r.data.billing.reason, r.data.invoice, r.data.delivery.status],
    [false, 'matched', { status: 'simulated', action: 'created' }, 'disabled', 'SANDBOX_ONLY', { status: 'not_created', billing_month: '2027-01' }, 'not_sent']);
  assertEquals(r.data.effects, { customer_records_changed: false, real_invoices_created: 0, customer_emails_sent: 0 });
  assertEquals(r.data.simulation.gross_minor, 5831);
});
Deno.test('unbekannt, mehrdeutig, nicht freigegeben, Austria: abgewiesen ohne gespeicherten Zustand', async () => {
  const { deps, contracts, bindings, events } = memory();
  const cases: [string, number, string][] = [['TEST-ALIX-9999', 404, 'CUSTOMER_UNKNOWN'], ['0001', 404, 'CUSTOMER_UNKNOWN'], ['test-alix-0001', 404, 'CUSTOMER_UNKNOWN'],
    ['TEST-ALIX-AMBIGUOUS', 409, 'CUSTOMER_AMBIGUOUS'], ['TEST-ALIX-UNAUTHORIZED', 403, 'CUSTOMER_NOT_AUTHORIZED'], ['TEST-ALIX-AT', 422, 'TENANT_BLOCKED'], ['__proto__', 404, 'CUSTOMER_UNKNOWN']];
  for (const [n, s, code] of cases) {
    const r = await call(deps, 'POST', SYNC, base({ alixwork_customer_number: n }));
    assertEquals([r.status, r.data.error.code, r.data.effects.real_invoices_created], [s, code, 0]);
  }
  assertEquals([contracts.size, bindings.size, events.size], [0, 0, 0]);
});
Deno.test('Studio und Vertrag wandern nicht zu einem anderen Kunden', async () => {
  const { deps, contracts } = memory();
  await call(deps, 'POST', SYNC, base());
  const other = await call(deps, 'POST', SYNC, base({ event_id: 'evt-demo-0002', alixwork_customer_number: 'TEST-ALIX-0002', contract_id: 'contract-demo-02' }));
  assertEquals([other.status, other.data.error.code], [409, 'CUSTOMER_BINDING_CONFLICT']);
  const moved = await call(deps, 'POST', SYNC, base({ event_id: 'evt-demo-0003', studio_id: 'studio-demo-02', contract_version: 2 }));
  assertEquals([moved.status, moved.data.error.code, contracts.size], [409, 'CUSTOMER_BINDING_CONFLICT', 1]);
});
Deno.test('dasselbe Event seriell und parallel: ein Zustand; anderer Preis: Konflikt', async () => {
  const { deps, contracts, events } = memory();
  const many = await Promise.all(Array.from({ length: 8 }, () => call(deps, 'POST', SYNC, base())));
  assertEquals(many.filter((r) => r.status === 201).length, 1);
  assertEquals(many.filter((r) => r.status === 200 && r.data.replayed === true).length, 7);
  const again = await call(deps, 'POST', SYNC, base());
  assertEquals([again.status, again.data.replayed, again.data.simulation.gross_minor], [200, true, 5831]);
  const conflict = await call(deps, 'POST', SYNC, base({ monthly_price_minor: 5900 }));
  assertEquals([conflict.status, conflict.data.error.code], [409, 'IDEMPOTENCY_CONFLICT']);
  assertEquals([contracts.size, events.size, contracts.get('contract-demo-01')!.versions.length], [1, 1, 1]);
  assertEquals((await status(deps, '2027-01')).data.simulation.net_minor, 4900);
});
Deno.test('parallele unterschiedliche Erstmeldungen desselben Vertrags: genau eine gewinnt', async () => {
  const { deps, contracts } = memory();
  const r = await Promise.all([call(deps, 'POST', SYNC, base({ event_id: 'evt-a' })), call(deps, 'POST', SYNC, base({ event_id: 'evt-b', monthly_price_minor: 5900 }))]);
  assertEquals(r.map((x) => x.status).sort(), [201, 409]);
  assertEquals(r.find((x) => x.status === 409)!.data.error.code, 'VERSION_CONFLICT');
  assertEquals(contracts.get('contract-demo-01')!.versions.length, 1);
});
Deno.test('Versionen: gleiche Version gleicher Inhalt ohne neue Effekte; älter, Lücke und abweichend abgelehnt', async () => {
  const { deps, contracts } = memory();
  await call(deps, 'POST', SYNC, base());
  const same = await call(deps, 'POST', SYNC, base({ event_id: 'evt-2' }));
  assertEquals([same.status, same.data.note.action, same.data.replayed], [200, 'unchanged', false]);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 3 }))).data.error.code, 'CHANGE_REQUIRES_REVIEW');
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-4', contract_id: 'contract-new', contract_version: 2 }))).data.error.code, 'CHANGE_REQUIRES_REVIEW');
  const v2 = await call(deps, 'POST', SYNC, base({ event_id: 'evt-5', contract_version: 2, monthly_price_minor: 5900, effective_from: '2027-03-01' }));
  assertEquals([v2.status, v2.data.note.action], [201, 'updated']);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-6' }))).data.error.code, 'VERSION_CONFLICT');
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-7', contract_version: 2, monthly_price_minor: 6900, effective_from: '2027-03-01' }))).data.error.code, 'VERSION_CONFLICT');
  assertEquals(contracts.get('contract-demo-01')!.version, 2);
});
Deno.test('Preiswechsel gilt ab bestätigtem Monatsersten; rückwirkend oder mitten im Monat nur zur Prüfung', async () => {
  const { deps } = memory();
  await call(deps, 'POST', SYNC, base());
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, monthly_price_minor: 5900, effective_from: '2027-03-15' }))).data.error.code, 'CHANGE_REQUIRES_REVIEW');
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 2, contract_start: '2026-12-01', effective_from: '2026-12-01' }, { first_billing_month: '2027-01' }))).data.error.code, 'CHANGE_REQUIRES_REVIEW');
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-4', contract_version: 2, monthly_price_minor: 5900, effective_from: '2027-03-01' }))).status, 201);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-5', contract_version: 3, monthly_price_minor: 6900, effective_from: '2027-02-01' }))).data.error.code, 'CHANGE_REQUIRES_REVIEW');
  assertEquals((await status(deps, '2027-02')).data.simulation.net_minor, 4900);
  const mar = (await status(deps, '2027-03')).data.simulation;
  assertEquals([mar.net_minor, mar.price_version, mar.gross_minor], [5900, 2, 7021]);
});
Deno.test('Kündigung: letzter Leistungstag eingeschlossen, danach nichts; Pause stoppt ab Wirksamkeit', async () => {
  const { deps } = memory();
  await call(deps, 'POST', SYNC, base());
  const cancel = await call(deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, status: 'cancelled', effective_from: '2027-02-10', effective_end: '2027-02-10' }));
  assertEquals(cancel.status, 201);
  assertEquals((await status(deps, '2027-01')).data.simulation.net_minor, 4900);
  const feb = (await status(deps, '2027-02')).data.simulation;
  assertEquals([feb.billable_days, feb.period_end, feb.net_minor], [10, '2027-02-10', 1750]);
  const mar = (await status(deps, '2027-03')).data;
  assertEquals([mar.simulation.billable, mar.simulation.reason, mar.invoice.status, mar.billing.simulated_status], [false, 'ENDED', 'not_due', 'ended']);

  const p = memory();
  await call(p.deps, 'POST', SYNC, base());
  await call(p.deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, status: 'paused', effective_from: '2027-02-15' }));
  assertEquals((await status(p.deps, '2027-02')).data.simulation.billable_days, 14);
  const paused = (await status(p.deps, '2027-03')).data;
  assertEquals([paused.simulation.billable, paused.simulation.reason, paused.billing.simulated_status], [false, 'PAUSED', 'paused']);
  const missingEnd = await call(p.deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 3, status: 'cancelled', effective_from: '2027-03-01' }));
  assertEquals([missingEnd.status, missingEnd.data.error.code, missingEnd.data.error.fields], [400, 'INVALID_INPUT', ['effective_end']]);
});
Deno.test('unbestätigte Abrechnungsangaben: Vermerk ja, Abrechnung gesperrt mit Liste; widersprüchliche Angaben abgelehnt', async () => {
  const { deps, contracts } = memory();
  const r = await call(deps, 'POST', SYNC, base({ price_basis: 'unconfirmed' }, { tax_treatment: null, vat_rate_basis_points: null, free_period_confirmed: false }));
  assertEquals([r.status, r.data.note.status, r.data.billing.simulated_status, r.data.invoice.status, r.data.simulation.gross_minor], [201, 'simulated', 'pending_configuration', 'blocked', null]);
  assertEquals(r.data.billing.missing_fields, ['price_basis', 'billing.tax_treatment', 'billing.vat_rate_basis_points', 'billing.free_period_confirmed']);
  const m = memory();
  const bad: [Record<string, unknown>, Record<string, unknown>, string][] = [[{ currency: 'CHF' }, {}, 'currency'], [{}, { vat_rate_basis_points: 700 }, 'billing.vat_rate_basis_points'],
    [{}, { first_billing_month: '2026-12' }, 'billing.first_billing_month'], [{ effective_from: '2026-12-01' }, {}, 'effective_from'], [{}, { free_until: '2026-12-31' }, 'billing.free_until']];
  for (const [o, b, field] of bad) {
    const x = await call(m.deps, 'POST', SYNC, base(o, b));
    assertEquals([x.status, x.data.error.code, x.data.error.fields], [422, 'BILLING_CONFIGURATION_INVALID', [field]]);
  }
  assertEquals([contracts.size, m.contracts.size], [1, 0]);
  const noRecipient = await call(m.deps, 'POST', SYNC, base({ alixwork_customer_number: 'TEST-ALIX-NO-RECIPIENT' }));
  assertEquals([noRecipient.data.delivery.status, noRecipient.data.billing.simulated_reason, noRecipient.data.invoice.status], ['no_recipient', 'NO_RECIPIENT', 'blocked']);
});
Deno.test('Gesundheits- und unbekannte Felder werden abgelehnt und nicht zurückgegeben', async () => {
  const { deps, contracts } = memory();
  for (const extra of [{ patient_name: 'Vertraulich' }, { anamnesis: { allergies: ['x'] } }, { billing: { ...base().billing, diagnosis: 'x' } }, { modules: [{ gesundheitsdaten: 1 }] }]) {
    const r = await call(deps, 'POST', SYNC, { ...base(), ...extra });
    assertEquals([r.status, r.data.error.code], [400, 'FORBIDDEN_DATA']);
    assert(!JSON.stringify(r.data).match(/Vertraulich|patient_name|anamnesis|allergies|diagnosis/i));
  }
  const other = await call(deps, 'POST', SYNC, { ...base(), recipient_email: 'a@example.invalid' });
  assertEquals([other.status, other.data.error.code, other.data.error.fields], [400, 'INVALID_INPUT', []]);
  assertEquals((await call(deps, 'POST', SYNC, base({ monthly_price_minor: 49.5 }))).data.error.fields, ['monthly_price_minor']);
  assertEquals((await call(deps, 'POST', SYNC, base({ studio_name: 'Zeile1\nZeile2' }))).status, 400);
  assertEquals((await call(deps, 'POST', SYNC, base({ contract_start: '2027-02-30' }))).status, 400);
  assertEquals((await call(deps, 'POST', SYNC, base(), { idem: 'evt-other' })).data.error.fields, ['Idempotency-Key']);
  assertEquals((await call(deps, 'POST', SYNC, undefined, { rawBody: '{not json', idem: 'evt-demo-0001' })).status, 400);
  assertEquals(contracts.size, 0);
});
Deno.test('Statusabfrage: nur eigener Vertrag, simulierter Zustand, nie „gesendet“', async () => {
  const { deps } = memory();
  assertEquals((await status(deps, '2027-01')).data.error.code, 'CONTRACT_NOT_FOUND');
  await call(deps, 'POST', SYNC, base());
  const r = await status(deps, '2027-01');
  assertEquals([r.status, r.data.contract, r.data.note.status, r.data.invoice.status, r.data.delivery.status, r.data.billing.status],
    [200, { id: 'contract-demo-01', version: 1, status: 'active' }, 'simulated', 'not_created', 'not_sent', 'disabled']);
  assert(!JSON.stringify(r.data).match(/@|street|address|invoice_number|pdf/i));
  assertEquals((await status(deps, '2027-13')).status, 400);
  assertEquals((await call(deps, 'GET', '/v1/sandbox/contracts/contract-demo-01/status?billing_month=2027-01&customer=1')).status, 400);
  assertEquals((await status(deps, '2026-12')).data.simulation.reason, 'BEFORE_CONTRACT_START');
});
Deno.test('Speicherausfall beim Schreiben: keine erfundene Bestätigung, Wiederholung mit derselben Event-ID möglich', async () => {
  const { deps, contracts } = memory();
  const broken = { ...deps, store: { ...deps.store, commit: () => Promise.reject(new Error('timeout')) } };
  const r = await call(broken, 'POST', SYNC, base());
  assertEquals([r.status, r.data.error.code, r.data.error.retryable, r.data.processing_unknown], [503, 'TEMPORARILY_UNAVAILABLE', true, true]);
  const retry = await call(deps, 'POST', SYNC, base());
  assertEquals([retry.status, contracts.size], [201, 1]);
});
Deno.test('Pause bleibt nach Fortsetzung oder Kündigung unberechnet', async () => {
  const { deps } = memory();
  await call(deps, 'POST', SYNC, base());
  await call(deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, status: 'paused', effective_from: '2027-02-15' }));
  const resume = await call(deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 3, status: 'active', effective_from: '2027-03-15' }));
  assertEquals(resume.status, 201);
  const feb = (await status(deps, '2027-02')).data.simulation;
  assertEquals([feb.billable_days, feb.period_end, feb.net_minor], [14, '2027-02-14', 2450]);
  const mar = (await status(deps, '2027-03')).data.simulation;
  assertEquals([mar.billable_days, mar.period_start, mar.invoice_date, mar.due_date, mar.net_minor], [17, '2027-03-15', '2027-03-15', '2027-03-29', 2687]);
  assertEquals((await status(deps, '2027-04')).data.simulation.net_minor, 4900);
  await call(deps, 'POST', SYNC, base({ event_id: 'evt-4', contract_version: 4, status: 'cancelled', effective_from: '2027-04-30', effective_end: '2027-04-30' }));
  assertEquals((await status(deps, '2027-02')).data.simulation.billable_days, 14);
  assertEquals((await status(deps, '2027-04')).data.simulation.billable_days, 30);
  assertEquals((await status(deps, '2027-05')).data.simulation.reason, 'ENDED');

  const p = memory();
  await call(p.deps, 'POST', SYNC, base());
  await call(p.deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, status: 'paused', effective_from: '2027-02-01' }));
  await call(p.deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 3, status: 'active', effective_from: '2027-04-01' }));
  const whole = (await status(p.deps, '2027-03')).data;
  assertEquals([whole.simulation.billable, whole.simulation.reason, whole.invoice.status], [false, 'PAUSED', 'not_due']);
});
Deno.test('Preisversion, Lücke, Pause, Fortsetzung und Kündigung in einem Verlauf', async () => {
  const { deps } = memory();
  const P = { monthly_price_minor: 5900 };
  await call(deps, 'POST', SYNC, base());
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-2', contract_version: 2, ...P, effective_from: '2027-03-15' }))).status, 422);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-3', contract_version: 2, ...P, effective_from: '2027-03-01' }))).status, 201);
  const gap = await call(deps, 'POST', SYNC, base({ event_id: 'evt-4', contract_version: 4, ...P, status: 'paused', effective_from: '2027-04-15' }));
  assertEquals([gap.status, gap.data.error.code], [422, 'CHANGE_REQUIRES_REVIEW']);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-5', contract_version: 3, ...P, status: 'paused', effective_from: '2027-04-15' }))).status, 201);
  const apr = (await status(deps, '2027-04')).data.simulation;
  assertEquals([apr.billable_days, apr.period_end, apr.net_minor], [14, '2027-04-14', 2753]);
  const mayPaused = (await status(deps, '2027-05')).data;
  assertEquals([mayPaused.simulation.billable, mayPaused.simulation.reason, mayPaused.invoice.status], [false, 'PAUSED', 'not_due']);
  assertEquals((await call(deps, 'POST', SYNC, base({ event_id: 'evt-6', contract_version: 4, ...P, status: 'active', effective_from: '2027-05-15' }))).status, 201);
  const may = (await status(deps, '2027-05')).data.simulation;
  assertEquals([may.billable_days, may.period_start, may.invoice_date, may.due_date, may.net_minor], [17, '2027-05-15', '2027-05-15', '2027-05-29', 3235]);
  const cancel = base({ event_id: 'evt-7', contract_version: 5, ...P, status: 'cancelled', effective_from: '2027-06-30', effective_end: '2027-06-30' });
  assertEquals((await call(deps, 'POST', SYNC, cancel)).status, 201);
  const replay = await call(deps, 'POST', SYNC, cancel);
  assertEquals([replay.status, replay.data.replayed], [200, true]);
  const jun = (await status(deps, '2027-06')).data.simulation;
  assertEquals([jun.billable_days, jun.net_minor], [30, 5900]);
  const jul = (await status(deps, '2027-07')).data.simulation;
  assertEquals([jul.billable, jul.reason], [false, 'ENDED']);
  assertEquals((await status(deps, '2027-04')).data.simulation.billable_days, 14);
});


Deno.test('ganze Februar-Pause bleibt nach März-Fortsetzung eindeutig nicht abrechenbar', async () => {
  const w = memory();
  const p = (version: number, over: Record<string, unknown> = {}) => base({ event_id: `feb-status-${version}`, contract_version: version, monthly_price_minor: 3900, ...over });
  assertEquals((await call(w.deps,'POST',SYNC,p(1))).status,201);
  assertEquals((await call(w.deps,'POST',SYNC,p(2,{status:'paused',effective_from:'2027-02-01'}))).status,201);
  assertEquals((await call(w.deps,'POST',SYNC,p(3,{status:'active',effective_from:'2027-03-01'}))).status,201);
  const feb = (await status(w.deps,'2027-02')).data;
  assertEquals([feb.simulation.billable,feb.simulation.billable_days,feb.simulation.reason,feb.simulation.simulated_status,feb.billing.simulated_status,feb.invoice.status],[false,0,'PAUSED','paused','paused','not_due']);
  assertEquals([feb.simulation.net_minor,feb.simulation.invoice_date],[null,null]);
  const jan = (await status(w.deps,'2027-01')).data.simulation;
  assertEquals([jan.simulated_status,jan.billable_days,jan.net_minor],['ready',31,3900]);
  const replay = await call(w.deps,'POST',SYNC,p(3,{status:'active',effective_from:'2027-03-01'}));
  assertEquals(replay.status,200); assertEquals(replay.data.replayed,true);
  const after = (await status(w.deps,'2027-02')).data;
  assertEquals(after.simulation.simulated_status,'paused');
});
Deno.test('Teilpause 10.–19. Februar bleibt 18 Tage und 25,07 EUR netto',async()=>{
  const w=memory();const p=(v:number,over:Record<string,unknown>={})=>base({event_id:`partial-status-${v}`,contract_version:v,monthly_price_minor:3900,...over});
  await call(w.deps,'POST',SYNC,p(1));await call(w.deps,'POST',SYNC,p(2,{status:'paused',effective_from:'2027-02-10'}));await call(w.deps,'POST',SYNC,p(3,{status:'active',effective_from:'2027-02-20'}));
  const r=(await status(w.deps,'2027-02')).data.simulation;
  assertEquals([r.billable,r.billable_days,r.net_minor,r.simulated_status],[true,18,2507,'ready']);
});
Deno.test('Vorbeginn und Monate nach Kündigung sind nie ready',async()=>{
  const w=memory();await call(w.deps,'POST',SYNC,base({monthly_price_minor:3900}));
  const before=(await status(w.deps,'2026-12')).data;
  assertEquals([before.simulation.simulated_status,before.simulation.reason,before.invoice.status],['not_billable','BEFORE_CONTRACT_START','not_due']);
  await call(w.deps,'POST',SYNC,base({event_id:'cancel-status-2',contract_version:2,status:'cancelled',effective_from:'2027-01-31',effective_end:'2027-01-31',monthly_price_minor:3900}));
  const after=(await status(w.deps,'2027-02')).data;
  assertEquals([after.simulation.simulated_status,after.billing.simulated_status,after.simulation.reason,after.invoice.status],['ended','ended','ENDED','not_due']);
});
Deno.test('alte Event-Wiederholung repariert nur widersprüchliche nicht-abrechenbare Statusmetadaten',async()=>{
 const w=memory();const p=base({monthly_price_minor:0});await call(w.deps,'POST',SYNC,p);
 const e=w.events.get(p.event_id)!; const simulation=(e.result.simulation as any); simulation.simulated_status='ready'; (e.result.billing as any).simulated_status='ready';
 const r=await call(w.deps,'POST',SYNC,p);
 assertEquals(r.data.replayed,true);assertEquals([r.data.simulation.billable,r.data.simulation.simulated_status,r.data.billing.simulated_status],[false,'not_billable','not_billable']);
 assertEquals(w.events.size,1);
});
