import { assert, assertEquals } from 'jsr:@std/assert@1';
import { FUNCTION_PATH, parseSync, type Snapshot } from './contract.ts';
import { signRequest } from './auth.ts';
import { handle, type Deps } from './handler.ts';
import { allContractIds, billingRun, noteText, type BillingDeps, type Delivery, type Facts, type InvoiceInfo, type IssueArgs, type ProdCommitArgs, type ProdContract, type ProdStore } from './prod.ts';
import { TARIFFS } from './tariffs.ts';

// Ausschließlich künstliche Kunden; der Speicher bildet Schalter, Kundenfreigabe und die Datenbankregeln im Arbeitsspeicher nach.
const SANDBOX = 'unit-test-sandbox-secret-not-a-real-key-0123456789';
const PROD = 'unit-test-production-secret-not-a-real-key-9876543210';
const NOW = 1_800_000_000;
type Customer = { id: string; email: string; country: string; locked?: boolean };

function world() {
  const settings = { notes_enabled: false, invoices_enabled: false, all_customers: null as null | { notes?: boolean; invoices?: boolean }, customers: {} as Record<string, { notes?: boolean; invoices?: boolean; domestic_confirmed?: boolean }> };
  const customers: Record<string, Customer[]> = {
    'KD-TEST-1001': [{ id: 'c-1001', email: 'rechnung@teststudio.example', country: 'Deutschland' }],
    'KD-TEST-1002': [{ id: 'c-1002', email: '', country: 'DE' }],
    'KD-TEST-DOPPELT': [{ id: 'c-a', email: 'a@x.example', country: 'DE' }, { id: 'c-b', email: 'b@x.example', country: 'DE' }],
    'KD-TEST-AT': [{ id: 'c-at', email: 'at@x.example', country: 'Österreich', locked: true }],
    'KD-TEST-CH': [{ id: 'c-ch', email: 'ch@x.example', country: 'Schweiz' }],
    'KD-TEST-OHNE-LAND': [{ id: 'c-ol', email: 'ol@x.example', country: '' }],
  };
  const events = new Map<string, { hash: string; result: Record<string, unknown> }>();
  const bindings = new Map<string, { customer_number: string }>();
  const contracts = new Map<string, ProdContract>();
  const notes = new Map<string, { customer_id: string; text: string; writes: number }>();
  const invoices = new Map<string, { id: string; number: string; args: IssueArgs; date: string }>();
  const mails: { invoice_id: string; to: string }[] = [];
  const sendLog = new Map<string, InvoiceInfo['delivery']>();
  const nonces = new Set<string>();
  let today = '2027-01-01';
  let nextDelivery: Delivery | null = null;

  const facts = async (n: string): Promise<Facts> => {
    if (!settings.notes_enabled && !settings.invoices_enabled) return { status: 'disabled' };
    const a = settings.customers[n];
    const g = settings.all_customers;
    const write_note = settings.notes_enabled && (a?.notes ?? g?.notes) === true, inv = settings.invoices_enabled && (a?.invoices ?? g?.invoices) === true;
    if (!write_note && !inv) return { status: 'not_authorized' };
    const hit = customers[n] ?? [];
    if (!hit.length) return { status: 'unknown' };
    if (hit.length > 1) return { status: 'ambiguous' };
    if (hit[0].locked) return { status: 'tenant_blocked' };
    const country = hit[0].country.toUpperCase();
    return { status: 'matched', customer_id: hit[0].id, write_note, invoices: inv, recipient: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hit[0].email),
      domestic: ['DE', 'DEUTSCHLAND'].includes(country) || (country === '' && a?.domestic_confirmed === true) };
  };
  const invoice = async (id: string, month: string): Promise<InvoiceInfo | null> => {
    const inv = invoices.get(`${id}:${month}`);
    return inv ? { invoice_id: inv.id, number: inv.number, delivery: sendLog.get(inv.id) ?? 'not_sent' } : null;
  };
  const store: ProdStore = {
    facts, invoice,
    async getEvent(id) { return events.get(id) ?? null; },
    async getBinding(id) { return bindings.get(id) ?? null; },
    async getContract(id) { return contracts.get(id) ?? null; },
    async commit(a: ProdCommitArgs) {
      const f = await facts(a.customer_number);
      if (f.status !== 'matched') return { outcome: f.status };
      if (f.customer_id !== a.customer_id || f.write_note !== a.write_note) return { outcome: 'stale' };
      const seen = events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const b = bindings.get(a.studio_id);
      if (b && b.customer_number !== a.customer_number) return { outcome: 'binding_conflict' };
      const c = contracts.get(a.contract_id);
      if (c && (c.studio_id !== a.studio_id || c.customer_id !== a.customer_id)) return { outcome: 'binding_conflict' };
      if ((c ? c.version : null) !== a.expected_version) return { outcome: 'stale' };
      if (!b) bindings.set(a.studio_id, { customer_number: a.customer_number });
      if (a.contract) contracts.set(a.contract_id, a.contract);
      if (a.write_note) notes.set(`eanamnese:${a.contract_id}`, { customer_id: a.customer_id, text: a.note, writes: (notes.get(`eanamnese:${a.contract_id}`)?.writes ?? 0) + 1 });
      events.set(a.event_id, { hash: a.event_hash, result: a.result });
      return { outcome: 'committed', result: a.result };
    },
  };
  const billing: BillingDeps = {
    invoicesEnabled: async () => settings.invoices_enabled,
    contractIds: async () => [...contracts.keys()],
    getContract: store.getContract, facts, invoice,
    async issue(a) {
      const key = `${a.contract_id}:${a.month}`;
      const existing = invoices.get(key);
      if (existing) return { outcome: 'existing', invoice_id: existing.id, number: existing.number };
      if (!settings.invoices_enabled) return { outcome: 'blocked', reason: 'INVOICES_SWITCH_OFF' };
      const c = contracts.get(a.contract_id);
      if (!c) return { outcome: 'blocked', reason: 'CONTRACT_NOT_FOUND' };
      if (c.version !== a.expected_version) return { outcome: 'stale' };
      if (today.slice(0, 7) !== a.month) return { outcome: 'blocked', reason: 'NOT_CURRENT_MONTH' };
      // Spiegelt die Datenbankprüfung: Standardartikel nur bei passendem Paket, Modulen, Preis und anteiligem Betrag.
      if (a.article_sku) {
        const t = Object.values(TARIFFS).find((x) => x.sku === a.article_sku);
        if (!t) return { outcome: 'blocked', reason: 'ARTICLE_UNKNOWN' };
        if (!c.versions.some((v) => v.package.code === t.code && v.price_basis === 'net' && v.monthly_price_minor === t.net_minor && [...v.modules].sort().join() === [...t.modules].sort().join())) return { outcome: 'blocked', reason: 'ARTICLE_MISMATCH' };
        const dim = new Date(Date.UTC(Number(a.month.slice(0, 4)), Number(a.month.slice(5, 7)), 0)).getUTCDate();
        const expected = a.billable_days === dim ? t.net_minor : Math.floor((2 * t.net_minor * a.billable_days + dim) / (2 * dim));
        if (a.net_minor !== expected) return { outcome: 'blocked', reason: 'AMOUNT_INVALID' };
      } else if (!c.versions.some((v) => Object.hasOwn(TARIFFS, v.package.code))) return { outcome: 'blocked', reason: 'PACKAGE_UNKNOWN' };
      const inv = { id: `inv-${invoices.size + 1}`, number: `RE-TEST-${invoices.size + 1}`, args: a, date: today };
      invoices.set(key, inv);
      return { outcome: 'created', invoice_id: inv.id, number: inv.number };
    },
    async deliver(id) {
      if (!settings.invoices_enabled) return 'switched_off';
      const state = sendLog.get(id);
      if (state && state !== 'failed') return 'already';
      const result = nextDelivery ?? 'sent'; nextDelivery = null;
      sendLog.set(id, result === 'sent' ? 'sent' : result === 'failed' ? 'failed' : 'uncertain');
      if (result === 'sent') mails.push({ invoice_id: id, to: 'recipient' });
      return result;
    },
  };
  const deps: Deps = {
    now: () => NOW,
    secret: (n) => (n === 'EANAMNESE_SANDBOX_HMAC_SECRET' ? SANDBOX : n === 'EANAMNESE_PRODUCTION_HMAC_SECRET' ? PROD : undefined),
    async claimNonce(k, n) { const id = `${k}:${n}`; if (nonces.has(id)) return false; nonces.add(id); return true; },
    store: { getEvent: async () => null, getBinding: async () => null, getContract: async () => null, commit: async () => { throw new Error('sandbox store must not be used'); } },
    production: { store, switches: async () => ({ notes_enabled: settings.notes_enabled, invoices_enabled: settings.invoices_enabled, all_customers: { notes: settings.all_customers?.notes === true, invoices: settings.all_customers?.invoices === true } }) },
  };
  const release = (n: string, r: { notes?: boolean; invoices?: boolean; domestic_confirmed?: boolean } = { notes: true, invoices: true }) => { settings.customers[n] = r; };
  return { deps, billing, settings, release, events, bindings, contracts, notes, invoices, mails, sendLog, setToday: (d: string) => { today = d; }, failNext: (d: Delivery) => { nextDelivery = d; }, run: (dry = false) => billingRun(billing, today, dry) };
}

const base = (over: Record<string, unknown> = {}, billing: Record<string, unknown> = {}) => ({
  event_id: 'evt-prod-0001', studio_id: '7b0f6f0e-3a51-4f0e-9a52-000000000001', studio_name: 'Teststudio Sonnenblick', alixwork_customer_number: 'KD-TEST-1001',
  contract_id: 'contract-7b0f6f0e-3a51-4f0e-9a52-000000000001', contract_version: 1, modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'Termine & Anamnese' },
  monthly_price_minor: 4900, currency: 'EUR', price_basis: 'net', contract_start: '2027-01-01', status: 'active', effective_from: '2027-01-01', effective_end: null,
  ...over,
  billing: { tax_treatment: 'domestic_standard', vat_rate_basis_points: 1900, first_billing_month: '2027-01', invoice_day: 1, due_days: 14, free_until: null, free_period_confirmed: true, partial_month_policy: 'calendar_days', ...billing },
});
const CONTRACT = 'contract-7b0f6f0e-3a51-4f0e-9a52-000000000001';

Deno.test('Alle Studios: Monatslauf liest auch Verträge jenseits der ersten 200', async () => {
  const rows = Array.from({ length: 421 }, (_, i) => `contract-${i}`);
  const pages: number[] = [];
  const ids = await allContractIds(async (offset, size) => { pages.push(offset); return rows.slice(offset, offset + size); });
  assertEquals(ids, rows);
  assertEquals(pages, [0, 200, 400]);
});

Deno.test('Monatslauf: Fehler auf späterer Seite darf nicht unbemerkt Studios auslassen', async () => {
  let rejected = false;
  try { await allContractIds(async (offset) => { if (offset) throw new Error('read_failed'); return Array.from({ length: 200 }, (_, i) => String(i)); }); }
  catch { rejected = true; }
  assertEquals(rejected, true);
});

type Opt = { keyId?: string; secret?: string; unsigned?: boolean };
async function call(deps: Deps, method: string, rest: string, payload?: unknown, o: Opt = {}) {
  const body = new TextEncoder().encode(payload === undefined ? '' : JSON.stringify(payload));
  const keyId = o.keyId ?? 'production-v1', timestamp = String(NOW), nonce = crypto.randomUUID();
  const idem = (payload as any)?.event_id ?? '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!o.unsigned) {
    headers['X-EAnamnese-Key-Id'] = keyId; headers['X-EAnamnese-Timestamp'] = timestamp; headers['X-EAnamnese-Nonce'] = nonce;
    headers['X-EAnamnese-Signature'] = await signRequest(o.secret ?? (keyId === 'production-v1' ? PROD : SANDBOX), { keyId, method, path: `${FUNCTION_PATH}${rest}`, timestamp, nonce, idempotencyKey: idem, body });
    if (idem) headers['Idempotency-Key'] = idem;
  }
  const res = await handle(new Request(`https://x.supabase.co/eanamnese-api${rest}`, { method, headers, body: method === 'GET' ? undefined : body }), deps);
  return { status: res.status, data: await res.json() };
}
const SYNC = '/v1/production/contracts/sync';
const sync = (w: ReturnType<typeof world>, over: Record<string, unknown> = {}, billing: Record<string, unknown> = {}) => call(w.deps, 'POST', SYNC, base(over, billing));
const live = (opts: { notes?: boolean; invoices?: boolean } = { notes: true, invoices: true }) => {
  const w = world();
  w.settings.notes_enabled = opts.notes ?? false; w.settings.invoices_enabled = opts.invoices ?? false;
  w.release('KD-TEST-1001');
  return w;
};

Deno.test('Täglicher Fälligkeitslauf: Teilmonat ab 20. Januar wird erst dann genau einmal abgerechnet', async () => {
  const w = live();
  await sync(w, { monthly_price_minor: 3900, contract_start: '2027-01-20', effective_from: '2027-01-20' });
  w.setToday('2027-01-01');
  assertEquals((await w.run()).created, 0);
  assertEquals(w.mails.length, 0);
  w.setToday('2027-01-20');
  const issued = await w.run();
  assertEquals([issued.created, issued.sent], [1, 1]);
  assertEquals([...w.invoices.values()][0].args.net_minor, 1510);
  w.setToday('2027-01-21');
  assertEquals([(await w.run()).created, w.invoices.size, w.mails.length], [0, 1, 1]);
});

// ---- Schlüssel und Umgebungstrennung ----
Deno.test('Produktion: eigener Schlüssel; Sandbox-Schlüssel und fremde Umgebung werden abgewiesen', async () => {
  const w = world();
  assertEquals((await call(w.deps, 'GET', '/v1/production/health', undefined, { unsigned: true })).status, 401);
  assertEquals((await call(w.deps, 'GET', '/v1/production/health', undefined, { secret: SANDBOX })).status, 401);
  const cross = await call(w.deps, 'GET', '/v1/production/health', undefined, { keyId: 'sandbox-v1' });
  assertEquals([cross.status, cross.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
  const reverse = await call(w.deps, 'GET', '/v1/sandbox/health');
  assertEquals([reverse.status, reverse.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
  const health = await call(w.deps, 'GET', '/v1/production/health');
  assertEquals(health.status, 200);
  assertEquals(health.data.locks, { customer_notes_enabled: false, invoices_enabled: false, customer_release_required: true });
});

Deno.test('Produktion: derselbe Schlüsselwert für beide Umgebungen gilt als nicht eingerichtet', async () => {
  const w = world();
  w.deps.secret = () => SANDBOX;
  const res = await call(w.deps, 'GET', '/v1/production/health', undefined, { secret: SANDBOX });
  assertEquals([res.status, res.data.error.code], [503, 'NOT_CONFIGURED']);
});

Deno.test('Produktion ohne Produktivspeicher bleibt vollständig gesperrt', async () => {
  const w = world();
  delete w.deps.production;
  const res = await call(w.deps, 'GET', '/v1/production/health');
  assertEquals([res.status, res.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
});

// ---- Schalter und Kundenfreigabe ----
Deno.test('beide Schalter aus: Meldung wird abgewiesen, nichts gespeichert', async () => {
  const w = world();
  w.release('KD-TEST-1001');
  const res = await sync(w);
  assertEquals([res.status, res.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
  assertEquals(res.data.effects, { customer_records_changed: false, real_invoices_created: 0, customer_emails_sent: 0 });
  assertEquals([w.events.size, w.contracts.size, w.notes.size, w.bindings.size], [0, 0, 0, 0]);
  const status = await call(w.deps, 'GET', `/v1/production/contracts/${CONTRACT}/status`);
  assertEquals([status.status, status.data.error.code], [403, 'ENVIRONMENT_DISABLED']);
});

Deno.test('Schalter an, Kunde nicht freigegeben: abgewiesen ohne Zuordnung', async () => {
  const w = world();
  w.settings.notes_enabled = true; w.settings.invoices_enabled = true;
  for (const n of ['KD-TEST-1001', 'KD-GIBT-ES-NICHT']) {
    const res = await sync(w, { alixwork_customer_number: n });
    assertEquals([res.status, res.data.error.code], [403, 'CUSTOMER_NOT_AUTHORIZED']);
  }
  assertEquals([w.events.size, w.contracts.size, w.notes.size], [0, 0, 0]);
});

Deno.test('freigegebene, aber unbekannte, mehrdeutige oder gesperrte Nummer: keine Änderung', async () => {
  const w = world();
  w.settings.notes_enabled = true; w.settings.invoices_enabled = true;
  for (const [n, status, code] of [['KD-UNBEKANNT', 404, 'CUSTOMER_UNKNOWN'], ['KD-TEST-DOPPELT', 409, 'CUSTOMER_AMBIGUOUS'], ['KD-TEST-AT', 422, 'TENANT_BLOCKED']] as const) {
    w.release(n);
    const res = await sync(w, { alixwork_customer_number: n, event_id: `evt-${n}` });
    assertEquals([res.status, res.data.error.code], [status, code]);
  }
  assertEquals([w.events.size, w.contracts.size, w.notes.size, w.invoices.size], [0, 0, 0, 0]);
});

// ---- Kundenvermerk ----
Deno.test('Vermerk: einmal angelegt, bei neuer Fassung aktualisiert, nie doppelt', async () => {
  const w = live({ notes: true });
  const first = await sync(w);
  assertEquals([first.status, first.data.mode, first.data.note.status, first.data.note.action], [201, 'production', 'written', 'created']);
  assertEquals(first.data.effects, { customer_records_changed: true, real_invoices_created: 0, customer_emails_sent: 0 });
  assertEquals(first.data.billing, { status: 'disabled', reason: 'INVOICES_NOT_RELEASED', missing_fields: [] });
  const second = await sync(w, { event_id: 'evt-prod-0002', contract_version: 2, status: 'paused', effective_from: '2027-03-10' });
  assertEquals([second.status, second.data.note.action], [201, 'updated']);
  assertEquals(w.notes.size, 1);
  const note = w.notes.get(`eanamnese:${CONTRACT}`)!;
  assertEquals([note.customer_id, note.writes], ['c-1001', 2]);
  assert(note.text.includes('Status: pausiert seit 10.03.2027') && note.text.includes('Vertragsfassung: 2'));
});

Deno.test('Vermerk: Wiederholung derselben Meldung ändert nichts', async () => {
  const w = live({ notes: true });
  await sync(w);
  const again = await sync(w);
  assertEquals([again.status, again.data.replayed, again.data.effects.customer_records_changed], [200, true, false]);
  assertEquals(w.notes.get(`eanamnese:${CONTRACT}`)!.writes, 1);
  const other = await sync(w, { monthly_price_minor: 5900 });
  assertEquals([other.status, other.data.error.code], [409, 'IDEMPOTENCY_CONFLICT']);
});

Deno.test('Vermerk: nur Rechnungsschalter an – Vertrag wird übernommen, kein Vermerk geschrieben', async () => {
  const w = live({ invoices: true });
  const res = await sync(w);
  assertEquals([res.status, res.data.note.status, res.data.effects.customer_records_changed], [201, 'disabled', false]);
  assertEquals([w.contracts.size, w.notes.size], [1, 0]);
  assertEquals([res.data.billing.status, res.data.invoice.status], ['ready', 'pending']);
});

Deno.test('Vermerk: Studio oder Vertrag können nicht auf einen anderen Kunden wechseln', async () => {
  const w = live({ notes: true });
  w.release('KD-TEST-1002');
  await sync(w);
  const moved = await sync(w, { event_id: 'evt-prod-0003', alixwork_customer_number: 'KD-TEST-1002', contract_id: 'contract-anderer' });
  assertEquals([moved.status, moved.data.error.code], [409, 'CUSTOMER_BINDING_CONFLICT']);
  assertEquals(w.notes.size, 1);
});

Deno.test('Vermerktext: alle geforderten Angaben, keine weiteren', () => {
  const p = parseSync(base({ status: 'cancelled', contract_version: 3, effective_from: '2027-06-30', effective_end: '2027-06-30' }, { free_until: '2027-01-14' }));
  assert(p.ok);
  assertEquals(noteText(p.data as Snapshot, '2026-12-26').split('\n'), [
    'Nutzt eAnamnese', 'Studio: Teststudio Sonnenblick', 'Paket: Termine & Anamnese (booking-anamnesis)', 'Module: Terminbuchung, Anamnese',
    'Monatspreis: 49,00 € netto zzgl. USt.', 'Vertragsbeginn: 01.01.2027', 'Gratisphase: bis 14.01.2027', 'Status: gekündigt zum 30.06.2027',
    'Vertragsfassung: 3', 'Letzte Meldung: 26.12.2026',
  ]);
});

Deno.test('Produktion: Patienten- und Gesundheitsfelder werden abgelehnt und nicht gespeichert', async () => {
  const w = live();
  const res = await call(w.deps, 'POST', SYNC, { ...base(), anamnese_antworten: ['x'] });
  assertEquals([res.status, res.data.error.code], [400, 'FORBIDDEN_DATA']);
  assert(!JSON.stringify(res.data).includes('anamnese_antworten'));
  assertEquals([w.events.size, w.contracts.size, w.notes.size], [0, 0, 0]);
});

// ---- Monatsrechnung ----
Deno.test('Rechnung: Schalter aus – der Lauf liest und erzeugt nichts', async () => {
  const w = live({ notes: true });
  await sync(w);
  const out = await w.run();
  assertEquals([out.skipped, out.created, out.sent, out.items.length, w.invoices.size, w.mails.length], ['INVOICES_SWITCH_OFF', 0, 0, 0, 0, 0]);
});

Deno.test('Rechnung: nicht vor Januar 2027', async () => {
  const w = live();
  await sync(w);
  w.setToday('2026-12-31');
  const out = await w.run();
  assertEquals([out.skipped, w.invoices.size], ['BEFORE_FIRST_BILLING_MONTH', 0]);
});

Deno.test('Rechnung: genau eine je Vertrag und Monat, genau eine E-Mail', async () => {
  const w = live();
  await sync(w);
  const first = await w.run();
  assertEquals([first.created, first.sent, first.items[0].result, first.items[0].delivery], [1, 1, 'created', 'sent']);
  const inv = w.invoices.get(`${CONTRACT}:2027-01`)!;
  assertEquals([inv.args.net_minor, inv.args.tax_minor, inv.args.gross_minor, inv.args.period_start, inv.args.period_end, inv.args.package], [4900, 931, 5831, '2027-01-01', '2027-01-31', 'Termine & Anamnese']);
  w.setToday('2027-01-02');
  const again = await w.run();
  assertEquals([again.created, again.sent, again.items[0].result, w.invoices.size, w.mails.length], [0, 0, 'existing', 1, 1]);
  const status = await call(w.deps, 'GET', `/v1/production/contracts/${CONTRACT}/status?billing_month=2027-01`);
  assertEquals([status.data.invoice.status, status.data.invoice.number, status.data.delivery.status], ['issued', 'RE-TEST-1', 'sent']);
  w.setToday('2027-02-01');
  const feb = await w.run();
  assertEquals([feb.created, w.invoices.size, w.mails.length], [1, 2, 2]);
});

Deno.test('Rechnung: Kunde nur für Vermerke freigegeben – keine Rechnung', async () => {
  const w = live();
  w.release('KD-TEST-1001', { notes: true });
  await sync(w);
  const out = await w.run();
  assertEquals([out.created, out.items[0].reason, w.invoices.size], [0, 'CUSTOMER_NOT_RELEASED', 0]);
});

Deno.test('Rechnung: Vorschau schreibt nichts', async () => {
  const w = live();
  await sync(w);
  const out = await w.run(true);
  assertEquals([out.created, out.items[0].result, out.items[0].gross_minor, w.invoices.size, w.mails.length], [0, 'would_create', 5831, 0, 0]);
});

Deno.test('Rechnung: Gratisphase, Teilmonat und erster kostenpflichtiger Tag', async () => {
  const w = live();
  await sync(w, {}, { free_until: '2027-01-14' });
  const early = await w.run();
  assertEquals([early.created, early.items[0].result, early.items[0].reason], [0, 'not_due', 'BEFORE_FIRST_BILLABLE_DAY']);
  w.setToday('2027-01-15');
  const due = await w.run();
  assertEquals(due.created, 1);
  const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
  assertEquals([a.net_minor, a.period_start, a.period_end], [2687, '2027-01-15', '2027-01-31']);
});

Deno.test('Rechnung: vollständig kostenloser Monat, Pause und Kündigung erzeugen keine Rechnung', async () => {
  const free = live();
  await sync(free, {}, { free_until: '2027-01-31' });
  assertEquals([(await free.run()).items[0].reason, free.invoices.size], ['FREE_PERIOD', 0]);

  const paused = live();
  await sync(paused);
  await sync(paused, { event_id: 'evt-prod-0002', contract_version: 2, status: 'paused', effective_from: '2027-01-01' });
  const p = await paused.run();
  assertEquals([p.items[0].result, p.items[0].reason, paused.invoices.size], ['not_due', 'PAUSED', 0]);

  const ended = live();
  await sync(ended);
  await sync(ended, { event_id: 'evt-prod-0002', contract_version: 2, status: 'cancelled', effective_from: '2027-01-20', effective_end: '2027-01-20' });
  assertEquals((await ended.run()).created, 1);
  assertEquals(ended.invoices.get(`${CONTRACT}:2027-01`)!.args.period_end, '2027-01-20');
  ended.setToday('2027-02-01');
  const e = await ended.run();
  assertEquals([e.created, e.items[0].reason, ended.invoices.size], [0, 'ENDED', 1]);
});

Deno.test('Rechnung: Vertragsänderung während des Laufs wird neu geprüft', async () => {
  const w = live();
  await sync(w);
  const original = w.billing.issue;
  let first = true;
  w.billing.issue = async (a) => {
    if (first) {
      first = false;
      // Zwischen Berechnung und Rechnung trifft eine Pause ab dem 11.01. ein.
      await sync(w, { event_id: 'evt-prod-0002', contract_version: 2, status: 'paused', effective_from: '2027-01-11' });
    }
    return original(a);
  };
  const out = await w.run();
  assertEquals(out.created, 1);
  const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
  assertEquals([a.expected_version, a.period_end, a.net_minor], [2, '2027-01-10', 1581]);
});

Deno.test('Rechnung: kein Inlandskunde, fehlender Empfänger oder unbestätigtes Land sperren', async () => {
  for (const [n, reason] of [['KD-TEST-CH', 'TAX_REVIEW_REQUIRED'], ['KD-TEST-1002', 'NO_RECIPIENT'], ['KD-TEST-OHNE-LAND', 'TAX_REVIEW_REQUIRED']] as const) {
    const w = live();
    w.release(n);
    const res = await sync(w, { alixwork_customer_number: n });
    assertEquals(res.status, 201);
    const out = await w.run();
    assertEquals([out.created, out.items[0].result, out.items[0].reason, w.invoices.size, w.mails.length], [0, 'blocked', reason, 0, 0]);
  }
  const confirmed = live();
  confirmed.release('KD-TEST-OHNE-LAND', { notes: true, invoices: true, domestic_confirmed: true });
  await sync(confirmed, { alixwork_customer_number: 'KD-TEST-OHNE-LAND' });
  assertEquals((await confirmed.run()).created, 1);
});

Deno.test('Rechnung: fehlende Bestätigungen aus eAnamnese sperren', async () => {
  const w = live();
  await sync(w, { price_basis: 'unconfirmed' });
  const out = await w.run();
  assertEquals([out.created, out.items[0].result, out.items[0].reason], [0, 'blocked', 'MISSING_CONFIRMATION']);
});

Deno.test('Versand: endgültig abgelehnt wird beim nächsten Lauf wiederholt, unklar nie', async () => {
  const failed = live();
  await sync(failed);
  failed.failNext('failed');
  assertEquals([(await failed.run()).sent, failed.mails.length], [0, 0]);
  const retry = await failed.run();
  assertEquals([retry.created, retry.sent, failed.invoices.size, failed.mails.length], [0, 1, 1, 1]);

  const unclear = live();
  await sync(unclear);
  unclear.failNext('uncertain');
  await unclear.run();
  const later = await unclear.run();
  assertEquals([later.sent, later.items[0].delivery, unclear.invoices.size, unclear.mails.length], [0, 'uncertain', 1, 0]);
});

Deno.test('Schalter wird nach der Rechnung ausgeschaltet: kein weiterer Versand, keine weitere Rechnung', async () => {
  const w = live();
  await sync(w);
  w.failNext('failed');
  await w.run();
  w.settings.invoices_enabled = false;
  const out = await w.run();
  assertEquals([out.skipped, out.sent, w.mails.length], ['INVOICES_SWITCH_OFF', 0, 0]);
});

Deno.test('Produktion: parallele Wiederholung erzeugt genau einen Vertragsstand und Vermerk', async () => {
  const w = live({ notes: true });
  const responses = await Promise.all([sync(w), sync(w), sync(w)]);
  assertEquals(responses.filter((r) => r.status === 201).length, 1);
  assertEquals(responses.filter((r) => r.status === 200 && r.data.replayed).length, 2);
  assertEquals([w.events.size, w.contracts.size, w.notes.size, w.notes.get(`eanamnese:${CONTRACT}`)!.writes], [1, 1, 1, 1]);
});

Deno.test('Produktion: Preisversion, Pause/Fortsetzung und Kündigung bleiben in Monatsrechnungen korrekt', async () => {
  const w = live();
  await sync(w);
  await sync(w, { event_id: 'evt-prod-0002', contract_version: 2, monthly_price_minor: 5900, effective_from: '2027-03-01' });
  await sync(w, { event_id: 'evt-prod-0003', contract_version: 3, monthly_price_minor: 5900, status: 'paused', effective_from: '2027-04-15' });
  await sync(w, { event_id: 'evt-prod-0004', contract_version: 4, monthly_price_minor: 5900, status: 'active', effective_from: '2027-05-15' });
  await sync(w, { event_id: 'evt-prod-0005', contract_version: 5, monthly_price_minor: 5900, status: 'cancelled', effective_from: '2027-06-30', effective_end: '2027-06-30' });
  for (const [today, expectedNet, expectedStart, expectedEnd] of [
    ['2027-02-01',4900,'2027-02-01','2027-02-28'],
    ['2027-03-01',5900,'2027-03-01','2027-03-31'],
    ['2027-04-01',2753,'2027-04-01','2027-04-14'],
    ['2027-05-15',3235,'2027-05-15','2027-05-31'],
    ['2027-06-01',5900,'2027-06-01','2027-06-30'],
  ] as const) {
    w.setToday(today);
    const out = await w.run();
    assertEquals(out.created, 1);
    const inv = w.invoices.get(`${CONTRACT}:${today.slice(0,7)}`)!;
    assertEquals([inv.args.net_minor,inv.args.period_start,inv.args.period_end], [expectedNet,expectedStart,expectedEnd]);
  }
  w.setToday('2027-07-01');
  assertEquals([(await w.run()).items[0].reason,w.invoices.size,w.notes.size], ['ENDED',5,1]);
});

Deno.test('Produktion: Bruttobasis bleibt brutto, Netto und Steuer werden zurückgerechnet', async () => {
  const w = live();
  const res = await sync(w,{price_basis:'gross'});
  assertEquals(res.data.simulation.net_minor,4118);
  assertEquals(res.data.simulation.tax_minor,782);
  assertEquals(w.notes.get(`eanamnese:${CONTRACT}`)!.text.includes('49,00 € brutto inkl. USt.'),true);
  await w.run();
  const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
  assertEquals([a.net_minor,a.tax_minor,a.gross_minor], [4118,782,4900]);
});


Deno.test('isolierte Rechnungserzeugung überspringt ganze Pause nach Fortsetzung ohne 0-EUR-Rechnung',async()=>{
 const w=live();
 await sync(w,{monthly_price_minor:3900});
 await sync(w,{event_id:'prod-pause-feb-2',contract_version:2,monthly_price_minor:3900,status:'paused',effective_from:'2027-02-01'});
 await sync(w,{event_id:'prod-pause-feb-3',contract_version:3,monthly_price_minor:3900,status:'active',effective_from:'2027-03-01'});
 w.setToday('2027-02-01');const r=await w.run();
 assertEquals([r.created,r.sent,w.invoices.size,w.mails.length],[0,0,0,0]);
 assertEquals([r.items[0].result,r.items[0].reason],['not_due','PAUSED']);
});

Deno.test('Freigabe für alle Studios: Schalter AUS bleibt gesperrt, Schalter EIN lässt jedes bekannte Studio zu', async () => {
  const w = world();
  w.settings.all_customers = { notes: true, invoices: true };
  const off = await sync(w);
  assertEquals([off.status, w.events.size, w.contracts.size, w.notes.size], [403, 0, 0, 0]);
  const health = await call(w.deps, 'GET', '/v1/production/health');
  assertEquals(health.data.locks, { customer_notes_enabled: false, invoices_enabled: false, customer_release_required: false });
  w.settings.notes_enabled = true;
  const ok = await sync(w, { event_id: 'evt-all-1' });
  assertEquals([ok.status, w.notes.size], [201, 1]);
  const unknown = await sync(w, { alixwork_customer_number: 'KD-UNBEKANNT', event_id: 'evt-all-2' });
  assertEquals([unknown.status, unknown.data.error.code], [404, 'CUSTOMER_UNKNOWN']);
  const twice = await sync(w, { alixwork_customer_number: 'KD-TEST-DOPPELT', event_id: 'evt-all-3' });
  assertEquals([twice.status, twice.data.error.code], [409, 'CUSTOMER_AMBIGUOUS']);
});

Deno.test('Freigabe für alle Studios: ausdrückliche Einzelsperre hat Vorrang', async () => {
  const w = world();
  w.settings.notes_enabled = true; w.settings.invoices_enabled = true;
  w.settings.all_customers = { notes: true, invoices: true };
  w.settings.customers['KD-TEST-1001'] = { notes: false, invoices: false };
  const res = await sync(w);
  assertEquals([res.status, res.data.error.code, w.notes.size], [403, 'CUSTOMER_NOT_AUTHORIZED', 0]);
});

// ---- Tarifartikel „Termine & eAnamnese“ ----
const STANDARD: [string, string[], number, string, string, number, number][] = [
  ['booking', ['booking'], 1995, 'EA-TERM-PLUS', 'Online Terminplaner Studio Plus', 379, 2374],
  ['anamnesis', ['anamnesis'], 1995, 'EA-ANAM-PLUS', 'eAnamnese Plus', 379, 2374],
  ['booking-anamnesis', ['booking', 'anamnesis'], 2995, 'EA-PRO', 'PRO Paket – Online Terminplaner Studio & eAnamnese Plus', 569, 3564],
];
for (const [code, modules, net, sku, name, tax, gross] of STANDARD) {
  Deno.test(`Tarif ${code}: genau eine Position ${sku} zu ${net} Cent netto`, async () => {
    const w = live();
    const res = await sync(w, { modules, package: { code, name: 'Anzeige aus eAnamnese' }, monthly_price_minor: net });
    assertEquals([res.status, res.data.tariff.kind, res.data.tariff.article_number, res.data.tariff.unit], [201, 'standard', sku, 'Monat']);
    const out = await w.run();
    assertEquals([out.created, out.items[0].article_number, w.invoices.size], [1, sku, 1]);
    const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
    assertEquals([a.article_sku, a.package, a.net_minor, a.tax_minor, a.gross_minor, a.billable_days], [sku, name, net, tax, gross, 31]);
    // Wiederholung am selben und am nächsten Tag: keine zweite Rechnung, keine zweite E-Mail.
    await w.run(); w.setToday('2027-01-02'); await w.run();
    assertEquals([w.invoices.size, w.mails.length], [1, 1]);
  });
}

Deno.test('Tarifkatalog: Steuer und Brutto stimmen, PRO ist 9,95 EUR günstiger als zwei Einzeltarife', () => {
  for (const t of Object.values(TARIFFS)) assertEquals([Math.round(t.net_minor * 0.19), t.net_minor + t.tax_minor], [t.tax_minor, t.gross_minor]);
  assertEquals(TARIFFS.booking.net_minor + TARIFFS.anamnesis.net_minor - TARIFFS['booking-anamnesis'].net_minor, 995);
  assertEquals(new Set(Object.values(TARIFFS).map((t) => t.sku)).size, 3);
});

Deno.test('PRO: beide Module, aber nur eine Rechnung und kein Einzelartikel zusätzlich', async () => {
  const w = live();
  await sync(w, { modules: ['anamnesis', 'booking'], package: { code: 'booking-anamnesis', name: 'PRO' }, monthly_price_minor: 2995 });
  await w.run();
  assertEquals(w.invoices.size, 1);
  const a = [...w.invoices.values()][0].args;
  assertEquals([a.article_sku, a.net_minor], ['EA-PRO', 2995]);
});

Deno.test('Tarif: Teilmonat anteilig nach Kalendertagen mit Artikel', async () => {
  const w = live();
  await sync(w, { modules: ['booking'], package: { code: 'booking', name: 'x' }, monthly_price_minor: 1995, contract_start: '2027-01-20', effective_from: '2027-01-20' });
  w.setToday('2027-01-20');
  await w.run();
  const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
  // 12 von 31 Tagen: 1995 * 12 / 31 = 772,26 -> 772
  assertEquals([a.article_sku, a.billable_days, a.net_minor, a.tax_minor, a.gross_minor], ['EA-TERM-PLUS', 12, 772, 147, 919]);
});

Deno.test('Altvertrag: individueller Preis bleibt, kein Standardartikel, keine Umschreibung', async () => {
  const w = live();
  const res = await sync(w); // booking-anamnesis zu 49,00 EUR netto
  assertEquals([res.data.tariff.kind, res.data.simulation.net_minor], ['individual', 4900]);
  await w.run();
  const a = w.invoices.get(`${CONTRACT}:2027-01`)!.args;
  assertEquals([a.article_sku, a.package, a.net_minor, a.gross_minor], [null, 'Termine & Anamnese', 4900, 5831]);
  assertEquals(w.contracts.get(CONTRACT)!.versions[0].monthly_price_minor, 4900);
});

Deno.test('Tarif: unbekanntes Paket und widersprüchliche Module sperren die Rechnung', async () => {
  for (const [over, reason] of [
    [{ modules: ['booking'], package: { code: 'gold', name: 'x' }, monthly_price_minor: 1995 }, 'PACKAGE_UNKNOWN'],
    [{ modules: ['booking'], package: { code: 'booking-anamnesis', name: 'x' }, monthly_price_minor: 2995 }, 'PACKAGE_MODULES_MISMATCH'],
    [{ modules: ['booking', 'anamnesis'], package: { code: 'booking', name: 'x' }, monthly_price_minor: 1995 }, 'PACKAGE_MODULES_MISMATCH'],
  ] as [Record<string, unknown>, string][]) {
    const w = live();
    const res = await sync(w, over);
    assertEquals([res.status, res.data.billing.status, res.data.billing.reason, res.data.tariff.kind], [201, 'blocked', reason, 'blocked']);
    const out = await w.run();
    assertEquals([out.created, out.items[0].result, out.items[0].reason, w.invoices.size, w.mails.length], [0, 'blocked', reason, 0, 0]);
  }
});

Deno.test('Tarif: manipulierter Artikel oder Betrag wird vor der Rechnung abgelehnt', async () => {
  const w = live();
  await sync(w); // Altvertrag 49,00 EUR
  const args = { contract_id: CONTRACT, month: '2027-01', expected_version: 1, net_minor: 2995, tax_minor: 569, gross_minor: 3564, period_start: '2027-01-01', period_end: '2027-01-31', package: 'x', billable_days: 31 };
  assertEquals((await w.billing.issue({ ...args, article_sku: 'EA-PRO' })).reason, 'ARTICLE_MISMATCH');
  assertEquals((await w.billing.issue({ ...args, article_sku: 'EA-GOLD' })).reason, 'ARTICLE_UNKNOWN');
  const s = live();
  await sync(s, { modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'x' }, monthly_price_minor: 2995 });
  assertEquals((await s.billing.issue({ ...args, article_sku: 'EA-PRO', net_minor: 1995, tax_minor: 379, gross_minor: 2374 })).reason, 'AMOUNT_INVALID');
  assertEquals([w.invoices.size, s.invoices.size], [0, 0]);
});

Deno.test('Tarifwechsel zum Monatsersten: Einzel -> PRO ergibt je Monat genau eine Position', async () => {
  const w = live();
  await sync(w, { modules: ['booking'], package: { code: 'booking', name: 'x' }, monthly_price_minor: 1995 });
  await sync(w, { event_id: 'evt-prod-0002', contract_version: 2, effective_from: '2027-02-01', modules: ['booking', 'anamnesis'], package: { code: 'booking-anamnesis', name: 'x' }, monthly_price_minor: 2995 });
  await w.run();
  w.setToday('2027-02-01');
  await w.run();
  assertEquals([w.invoices.size, w.invoices.get(`${CONTRACT}:2027-01`)!.args.article_sku, w.invoices.get(`${CONTRACT}:2027-02`)!.args.article_sku, w.invoices.get(`${CONTRACT}:2027-02`)!.args.net_minor], [2, 'EA-TERM-PLUS', 'EA-PRO', 2995]);
});
