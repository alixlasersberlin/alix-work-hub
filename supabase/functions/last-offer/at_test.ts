// Isolierter Funktionstest der Austria-Übernahmefälle: echte Serverlogik, künstliche Daten im Speicher, jeder Netzaufruf gesperrt.
import { handleAt } from './at.ts';

function check(v: unknown, msg = 'Assertion failed') { if (!v) throw new Error(msg); }
type Row = Record<string, any>;
class Db {
  writes: { table: string; op: string }[] = [];
  constructor(public tables: Record<string, Row[]>, private readonly = false) {}
  from(table: string) { return new Q(this, table, this.readonly); }
}
class Q {
  private filters: ((r: Row) => boolean)[] = []; private op: 'select' | 'insert' | 'update' = 'select'; private payload: Row = {}; private max = Infinity;
  constructor(private db: Db, private table: string, private readonly: boolean) {}
  select() { return this; } order() { return this; } or() { return this; }
  range(a: number, b: number) { this.max = b - a + 1; return this; }
  limit(n: number) { this.max = n; return this; }
  eq(k: string, v: any) { this.filters.push((r) => r[k] === v); return this; }
  neq(k: string, v: any) { this.filters.push((r) => r[k] !== v); return this; }
  in(k: string, v: any[]) { this.filters.push((r) => v.includes(r[k])); return this; }
  insert(row: Row) { this.op = 'insert'; this.payload = row; return this; }
  update(patch: Row) { this.op = 'update'; this.payload = patch; return this; }
  private run(): { data: Row[]; error: any } {
    const rows = this.db.tables[this.table] ??= [];
    if (this.op !== 'select') {
      if (this.readonly) throw new Error(`Schreibzugriff mit Leserechten auf ${this.table}`);
      this.db.writes.push({ table: this.table, op: this.op });
    }
    if (this.op === 'insert') {
      if (this.table === 'lo_at_takeovers' && rows.some((r) => r.original_offer_id === this.payload.original_offer_id && r.status !== 'cancelled')) return { data: [], error: { code: '23505' } };
      const row = { id: crypto.randomUUID(), tax_rate: null, de_customer_id: null, ...this.payload };
      rows.push(row); return { data: [row], error: null };
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r))).slice(0, this.max);
    if (this.op === 'update') for (const r of hit) Object.assign(r, this.payload);
    return { data: hit, error: null };
  }
  maybeSingle() { const r = this.run(); return Promise.resolve({ data: r.data[0] ?? null, error: r.error }); }
  single() { const r = this.run(); return Promise.resolve({ data: r.data[0] ?? null, error: r.error ?? (r.data[0] ? null : { code: 'PGRST116' }) }); }
  then(res: (v: { data: Row[]; error: any }) => unknown) { return Promise.resolve(this.run()).then(res); }
}

const AT = 'tenant-at', DE = 'tenant-de';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function world(auditOk = true) {
  const data = {
    tenants: [{ id: AT, code: 'AT' }, { id: DE, code: 'DE' }],
    offers: [
      { id: U(1), offer_number: 'ANG-AT-1', tenant_id: AT, status: 'draft', customer_id: U(11), customer_name: 'Studio Wien', total_gross: 1000 },
      { id: U(2), offer_number: 'ANG-DE-1', tenant_id: DE, status: 'draft', customer_id: U(12), customer_name: 'Studio Berlin', total_gross: 2000 },
      { id: U(3), offer_number: 'ANG-AT-2', tenant_id: AT, status: 'order', customer_id: U(11), customer_name: 'Studio Wien', total_gross: 3000 },
    ],
    offer_outcomes: [] as Row[],
    customers: [
      { id: U(11), company_name: 'Studio Wien', source_system: 'zoho_eu_2' },
      { id: U(12), company_name: 'Studio Berlin', source_system: 'zoho_eu_1' },
      { id: U(13), company_name: 'Studio Graz', source_system: 'zoho_eu_2' },
    ],
    lo_at_takeovers: [] as Row[],
  };
  const snapshot = JSON.stringify({ offers: data.offers, customers: data.customers });
  const caller = new Db(data, true), admin = new Db(data);
  const audits: string[] = [];
  const ctx = {
    caller, admin, userId: U(99),
    audit: (_u: string, action: string) => { audits.push(action); return Promise.resolve(auditOk); },
    json: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
  };
  const call = async (action: string, body: Row = {}) => { const r = await handleAt(action, { action, ...body }, ctx); return { status: r.status, body: await r.json() }; };
  const untouched = () => JSON.stringify({ offers: data.offers, customers: data.customers }) === snapshot && admin.writes.every((w) => w.table === 'lo_at_takeovers');
  return { data, call, audits, untouched };
}
const full = { authorized_entity: 'Beispiel GmbH', authorization_evidence: 'Schreiben vom 01.12.2026', tax_rule: 'Regel laut Bestätigung', tax_rate: 19, tax_confirmed_by: 'Steuerberatung', tax_evidence: 'E-Mail vom 02.12.2026', case_evidence: 'Freigabe vom 03.12.2026' };

async function noNetwork(run: () => Promise<void>) {
  const f = globalThis.fetch; let calls = 0;
  globalThis.fetch = (() => { calls++; return Promise.reject(new Error('Netzaufruf im Test gesperrt')); }) as typeof fetch;
  try { await run(); check(calls === 0, 'Es wurde ein Netzaufruf versucht'); } finally { globalThis.fetch = f; }
}

Deno.test('Austria: nur offene Angebote des Mandanten Alix Austria, je Angebot ein laufender Fall', () => noNetwork(async () => {
  const w = world();
  check((await w.call('at_case_save', { offer_id: U(2) })).status === 409, 'deutsches Angebot muss abgelehnt werden');
  check((await w.call('at_case_save', { offer_id: U(3) })).status === 409, 'nicht mehr offenes Angebot muss abgelehnt werden');
  check((await w.call('at_case_save', { offer_id: U(7) })).status === 409, 'unbekanntes Angebot muss abgelehnt werden');
  check(w.data.lo_at_takeovers.length === 0);
  const made = await w.call('at_case_save', { offer_id: U(1) });
  check(made.status === 200 && made.body.case.status === 'draft');
  check((await w.call('at_case_save', { offer_id: U(1) })).status === 409, 'zweiter laufender Fall muss abgelehnt werden');
  const ov = await w.call('at_overview');
  check(ov.body.open_offers.length === 1 && ov.body.open_offers[0].number === 'ANG-AT-1' && ov.body.cases.length === 1, 'Übersicht zeigt nur offene Austria-Angebote');
  check(w.untouched(), 'Angebote oder Kunden wurden verändert');
}));

Deno.test('Austria: nichts wird vorbelegt, deutsche Kundenanlage muss getrennt sein', () => noNetwork(async () => {
  const w = world();
  const c = (await w.call('at_case_save', { offer_id: U(1) })).body.case;
  check(c.tax_rate === null && !c.authorized_entity && !c.tax_rule && !c.de_customer_id && c.missing.length === 8, 'Angaben wurden vorbelegt');
  check((await w.call('at_case_save', { id: c.id, de_customer_id: U(11) })).status === 409, 'Austria-Kunde selbst muss abgelehnt werden');
  check((await w.call('at_case_save', { id: c.id, de_customer_id: U(13) })).status === 409, 'anderer Austria-Datensatz muss abgelehnt werden');
  check((await w.call('at_case_save', { id: c.id, de_customer_id: U(8) })).status === 409, 'unbekannter Kunde muss abgelehnt werden');
  const ok = await w.call('at_case_save', { id: c.id, de_customer_id: U(12) });
  check(ok.status === 200 && ok.body.case.de_customer_name === 'Studio Berlin' && ok.body.case.tax_rate === null);
  check((await w.call('at_case_save', { id: c.id, tax_rate: 120 })).status === 400, 'ungültiger Steuersatz');
  check(w.untouched());
}));

Deno.test('Austria: Bestätigung nur vollständig, mit Satz und Protokoll; danach unveränderbar', () => noNetwork(async () => {
  const w = world();
  const id = (await w.call('at_case_save', { offer_id: U(1) })).body.case.id;
  const early = await w.call('at_case_confirm', { id, confirm_phrase: 'FALL BESTÄTIGEN' });
  check(early.status === 409 && early.body.blockers.some((b: string) => b.includes('Steuersatz')), 'unvollständiger Fall wurde bestätigt');
  await w.call('at_case_save', { id, de_customer_id: U(12), ...full });
  check((await w.call('at_case_confirm', { id, confirm_phrase: 'fall bestätigen' })).status === 400, 'falscher Satz');
  w.data.offers[0].status = 'order';
  check((await w.call('at_case_confirm', { id, confirm_phrase: 'FALL BESTÄTIGEN' })).status === 409, 'inzwischen geschlossenes Angebot');
  w.data.offers[0].status = 'draft';
  w.data.customers[1].source_system = 'zoho_eu_2';
  check((await w.call('at_case_confirm', { id, confirm_phrase: 'FALL BESTÄTIGEN' })).status === 409, 'Kundenanlage inzwischen Austria');
  w.data.customers[1].source_system = 'zoho_eu_1';
  check(w.data.lo_at_takeovers[0].status === 'draft');
  const done = await w.call('at_case_confirm', { id, confirm_phrase: 'FALL BESTÄTIGEN' });
  check(done.status === 200 && w.data.lo_at_takeovers[0].status === 'confirmed' && w.data.lo_at_takeovers[0].confirmed_by === U(99));
  check((await w.call('at_case_save', { id, tax_rate: 0 })).status === 409, 'bestätigter Fall wurde bearbeitet');
  check(w.data.lo_at_takeovers[0].tax_rate === 19);
  check((await w.call('at_case_cancel', { id, reason: 'x' })).status === 400, 'Zurückziehen ohne Grund');
  check((await w.call('at_case_cancel', { id, reason: 'Fall hinfällig' })).status === 200 && w.data.lo_at_takeovers[0].status === 'cancelled');
  check(w.audits.includes('at_case_confirm_requested') && w.audits.includes('at_case_confirmed') && w.audits.includes('at_case_cancelled'));
  check(w.data.offers.length === 3 && w.data.customers.length === 3 && w.data.offers[0].tenant_id === AT, 'kein Angebot, kein Kunde, keine Umstellung');
}));

Deno.test('Austria: ohne speicherbares Protokoll keine Bestätigung', () => noNetwork(async () => {
  const w = world(false);
  const id = (await w.call('at_case_save', { offer_id: U(1) })).body.case.id;
  await w.call('at_case_save', { id, de_customer_id: U(12), ...full });
  check((await w.call('at_case_confirm', { id, confirm_phrase: 'FALL BESTÄTIGEN' })).status === 503);
  check(w.data.lo_at_takeovers[0].status === 'draft');
  check((await w.call('at_unbekannt')).status === 400);
}));
