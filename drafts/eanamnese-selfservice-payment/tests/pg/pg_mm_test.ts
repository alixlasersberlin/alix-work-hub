// ECHTE DATENBANK (lokal, Wegwerf) – Aussteller je Vertrag (Betreiberentscheidung 26.12.2026, 20:46 UTC):
// NEUE Verträge ausschließlich Medi Metropole GmbH mit eigenem Mandanten, eigenem Kundenbestand und eigenem Nummernkreis;
// Bestandsverträge der Alix Lasers GmbH laufen unverändert weiter. Künstliche Daten, Attrappen nur für Außenwirkungen.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { selfserviceRun } from '../../src/core.ts';
import { type Mode } from '../../src/schedule.ts';
import { LEGACY_DOCUMENTS, VERSION, sha256Hex, type BillingParty } from '../../src/wire.ts';
import { contractEvent, noon, paymentEvent, pi } from '../helpers.ts';
import { ADMIN, MM_RELEASE, party, pgWorld, preflightBody, seedMm, SUPER, type PgWorld } from './pg_world.ts';
import { text } from '../pdf_text.ts';

const SS = `source = 'eanamnese:selfservice'`;
const at = (w: PgWorld, day: string) => { w.clock.today = day; w.clock.now = Date.parse(noon(day)); };
let n = 800;
const studioParty = (tag: string, over: Partial<BillingParty> = {}) => party({ company_name: `MM ${tag} (Test) GmbH`, street: `MM-Weg ${++n}`, postal_code: String(30000 + n), invoice_email: `rechnung@mm-${tag}.example`, ...over });
const run = (w: PgWorld, day: string) => { at(w, day); return selfserviceRun(w.prod, day, false); };
async function onboard(w: PgWorld, order: string, tariff: string, mode: Mode, start: string, p = studioParty(order)) {
  at(w, start);
  const pre = await w.send('/preflights', preflightBody(w, `studio-${order}`, p, undefined, tariff, mode));
  assertEquals(pre.body.payment_release, 'allowed', JSON.stringify(pre.body));
  const ev = contractEvent(order, tariff, mode, start);
  ev.billing_party = { ...p, alixwork_customer_number: pre.body.alixwork_customer_number };
  const res = await w.send('/contracts', ev as never);
  return { pre, res, ev };
}
const pay = (w: PgWorld, order: string, tariff: string, mode: Mode, start: string, k: number, result: Parameters<typeof paymentEvent>[5]) => w.send('/payments', paymentEvent(order, tariff, mode, start, k, result) as never);
const each = async <T>(make: () => Promise<T>, body: (w: T & { close(): Promise<void> }) => Promise<void>) => { const w = await make() as T & { close(): Promise<void> }; try { await body(w); } finally { await w.close(); } };
const T = (name: string, body: (w: PgWorld) => Promise<void>, make: () => Promise<PgWorld> = () => pgWorld()) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: () => each(make, body) });
const hash = (w: PgWorld, table: string, where = 'true') => w.one(`select coalesce(md5(string_agg(x::text, '|' order by x.id)), '') as h from ${table} x where ${where}`).then((r) => r.h as string);

T('Medi Metropole GmbH: eigener Mandant, eigener Kunde, eigene Rechnung, eigene Buchung, eigener lückenloser Nummernkreis – nichts davon bei Alix Deutschland (zoho_eu_1)', async (w) => {
  const de = (await w.one(`select id from tenants where code = 'DE'`)).id, mm = (await w.one(`select id from tenants where code = 'MM'`)).id;
  const a = await onboard(w, 'mm-1', 'booking-anamnesis', 'direct', '2027-01-15');
  assertEquals([a.res.status, a.res.body.issuer_code, a.res.body.invoice.number, a.res.body.invoice.payment, a.pre.body.issuer_code], [201, 'MM', 'RE-MMTEST-2027-01-0001', 'paid', 'MM']);
  const b = await onboard(w, 'mm-2', 'booking', 'direct', '2027-01-15');
  assertEquals(b.res.body.invoice.number, 'RE-MMTEST-2027-01-0002');
  const r = await run(w, '2027-02-15');
  assertEquals(r.items.map((i) => i.number).sort(), ['RE-MMTEST-2027-02-0001', 'RE-MMTEST-2027-02-0002']);
  assertEquals((await pay(w, 'mm-1', 'booking-anamnesis', 'direct', '2027-01-15', 1, 'succeeded')).body.outcome, 'booked');
  // Rechnungen: Belegquelle und Mandant der Medi Metropole GmbH, Aussteller am Beleg, gesperrte eigene Nummer mit Vergabeprotokoll.
  const inv = await w.sql`select source_system, tenant_id, invoice_number, legal_invoice_number, legal_number_locked, customer_id, total::float8 as total, raw_data from zoho_invoices order by invoice_number`;
  assertEquals(inv.map((i) => [i.source_system, i.tenant_id, i.legal_number_locked, i.raw_data.issuer.code, i.raw_data.issuer.vat_id, i.raw_data.issuer.tenant_id, i.raw_data.tenant_confirmation.source_system, i.raw_data.tax_rate]),
    Array(4).fill(['mm_internal', mm, true, 'MM', 'DE353962891', mm, 'mm_internal', 19]));
  assertEquals(inv.map((i) => [i.invoice_number, i.legal_invoice_number]), [['RE-MMTEST-2027-01-0001', 'MMTEST-2027-01-0001'], ['RE-MMTEST-2027-01-0002', 'MMTEST-2027-01-0002'], ['RE-MMTEST-2027-02-0001', 'MMTEST-2027-02-0001'], ['RE-MMTEST-2027-02-0002', 'MMTEST-2027-02-0002']]);
  assert(!JSON.stringify(inv).includes('zoho_eu_1') && !JSON.stringify(inv).includes('Alix'));
  assertEquals([await w.count('invoice_number_audit', `action = 'assign' and new_number like 'MMTEST-%'`), await w.count('zoho_invoices', `tenant_id = '${de}' or source_system = 'internal'`),
    // Der Alix-Nummernkreis (Perioden JJJJ-MM) wurde weder angelegt noch benutzt.
    await w.count('invoice_number_ranges', `period not like 'MMTEST-%'`), await w.count('invoice_number_ranges', `period like 'MMTEST-%' and last_value > 0`)], [4, 0, 0, 2]);
  // Kunden, Buchungen und Mailprotokoll gehören zum selben Mandanten.
  const cust = await w.sql`select source_system, external_customer_id, raw_data from customers order by external_customer_id`;
  assertEquals(cust.map((c) => [c.source_system, /^MMTEST-KD-\d{4}-\d{5}$/.test(c.external_customer_id), c.raw_data.issuer, c.raw_data.tenant_id]), Array(2).fill(['mm_internal', true, 'MM', mm]));
  assertEquals((await w.sql`select tenant_id, reference from finance_transactions order by booking_date, reference`).map((t) => t.tenant_id), [mm, mm, mm]);
  assertEquals((await w.sql`select distinct source_system from email_send_log`).map((m) => m.source_system), ['mm_internal']);
  assertEquals([...new Set(w.sent.mails.map((m) => `${m.from}|${m.reply_to}`))], ['Medi Metropole GmbH <support@medi-metropole.de>|support@medi-metropole.de']);
  assert(w.sent.mails.every((m) => !/Alix|alix-operation/.test(m.text + m.subject + m.from)));
  const pdf = await text(Uint8Array.from(atob(w.sent.mails[0].attachments![0].content), (c) => c.charCodeAt(0)));
  for (const needle of ['Medi Metropole GmbH', 'Lilienthalstraße 4', 'USt-IdNr. DE353962891', 'HRB 239565 B', 'Umsatzsteuer 19 %']) assert(pdf.flat.includes(needle), needle);
  assert(!/Alix|Zeppelinstraße|DE321691012|IBAN|Geschäftsführer/.test(pdf.flat));
  // Vertrag: Aussteller und Mandant festgeschrieben; Stand der Schnittstelle nennt nur die Kennung.
  const c = (await w.one(`select payload from integration_logs where ${SS} and event = 'contract' and external_id = 'mm-1'`)).payload;
  assertEquals([c.issuer.code, c.issuer.tenant_id, c.issuer.tenant_code, c.issuer.invoice_source, c.issuer.terms_version, c.issuer.payment_authorization_version, c.terms.invoice_issuer, 'issuer_code' in c],
    ['MM', mm, 'MM', 'mm_internal', 'EA-MM-B2B-2026-12-26-V1.0', 'EA-MM-KARTE-2026-12-26-V1.0', 'Medi Metropole GmbH', false]);
  const st = (await w.send('/contracts/mm-1', null)).body;
  assertEquals([st.issuer_code, st.contract.documents.terms_version, st.periods.map((p: any) => p.payment)], ['MM', 'EA-MM-B2B-2026-12-26-V1.0', ['paid', 'paid']]);
  // GoBD: finalisierte Rechnung und vergebene Nummer sind nicht änderbar; Nummern sind eindeutig.
  await assertRejects(() => w.sql`update zoho_invoices set total = 1 where invoice_number = 'RE-MMTEST-2027-01-0001'`, Error, 'GoBD');
  await assertRejects(() => w.sql`update zoho_invoices set legal_invoice_number = 'MMTEST-2027-01-0009' where invoice_number = 'RE-MMTEST-2027-01-0001'`, Error);
  assertEquals(await w.count('zoho_invoices', `legal_invoice_number in (select legal_invoice_number from zoho_invoices group by 1 having count(*) > 1)`), 0);
});

T('Unveränderliche Identität: Aussteller, Mandant, Fassungen und Vertragsdaten eines Vertrags lassen sich nachträglich nicht ändern (auch nicht mit Datenbankrechten); Status und Sperren bleiben änderbar', async (w) => {
  await onboard(w, 'fix-1', 'booking', 'direct', '2027-01-15');
  const set = (patch: string) => w.sql.unsafe(`update integration_logs set payload = ${patch} where ${SS} and event = 'contract' and external_id = 'fix-1'`);
  for (const patch of [`payload - 'issuer'`, `jsonb_set(payload, '{issuer,code}', '"ALIX"')`, `jsonb_set(payload, '{issuer,tenant_id}', to_jsonb((select id from tenants where code = 'DE')))`,
    `jsonb_set(payload, '{documents,terms_version}', '"EA-B2B-2026-12-26-V1.0"')`, `jsonb_set(payload, '{terms,invoice_issuer}', '"Alix Lasers GmbH"')`, `payload || '{"studio_id": "anderes"}'`, `payload || '{"contract_start": "2027-01-16"}'`]) {
    await assertRejects(() => set(patch), Error, 'EA_SS_CONTRACT_IMMUTABLE', patch);
  }
  await assertRejects(() => w.sql`update integration_logs set external_id = 'fix-2' where source = 'eanamnese:selfservice' and event = 'contract' and external_id = 'fix-1'`, Error, 'EA_SS_CONTRACT_IMMUTABLE');
  // Zulässige Fortschreibung (Einzugssperre durch Super Admin) bleibt möglich und ändert die Identität nicht.
  const before = (await w.one(`select payload->'issuer' as i from integration_logs where ${SS} and event = 'contract' and external_id = 'fix-1'`)).i;
  await w.user(SUPER).rpc('ea_ss_hold', { p_order_id: 'fix-1', p_action: 'set', p_note: 'Test der Sperre (MM)' });
  const after = (await w.one(`select payload->'issuer' as i, payload->'collection_hold' as h from integration_logs where ${SS} and event = 'contract' and external_id = 'fix-1'`));
  assertEquals([after.i, typeof after.h], [before, 'object']);
});

T('Mandantentrennung Kunde/Dublette: Kunden von Alix Deutschland sind für Medi Metropole nicht vorhanden – kein Treffer, kein Dublettenverdacht, kein Vorschlag in der Prüfliste, keine Zuordnung per Entscheidung; Alix-Kunden bleiben unverändert', async (w) => {
  const alixId = await w.seedCustomer({ number: 'KD-ALIX-77', company: 'Doppelstudio (Test) GmbH', email: 'rechnung@doppel.example', zip: '50001', street: 'Doppelweg 1', source: 'zoho_eu_1', vat: 'DE777777777' });
  const before = await hash(w, 'customers');
  const same = party({ company_name: 'Doppelstudio (Test) GmbH', invoice_email: 'rechnung@doppel.example', postal_code: '50001', street: 'Doppelweg 1', vat_id: 'DE777777777' });
  // 1) Kundennummer der anderen Gesellschaft: unbekannt. Antwort und Prüffall enthalten keinen Hinweis auf den Alix-Kunden.
  const foreign = await w.send('/preflights', preflightBody(w, 'studio-doppel', { ...same, alixwork_customer_number: 'KD-ALIX-77' }));
  assertEquals([foreign.body.payment_release, foreign.body.reason, foreign.body.customer_id, foreign.body.alixwork_customer_number], ['blocked', 'CUSTOMER_NONE', null, null]);
  const review = (await w.one(`select payload from integration_logs where ${SS} and event = 'review' and external_id = 'cust:MM|studio-doppel'`)).payload;
  assertEquals([review.candidates, review.issuer], [[], 'MM']);
  assert(!JSON.stringify(foreign.body).includes(alixId) && !JSON.stringify(review.candidates).includes(alixId));
  const listed = (await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' }))[0];
  assertEquals([listed.issuer, listed.candidates], ['MM', []]);
  // 2) Zuordnung des Alix-Kunden per Entscheidung ist ausgeschlossen (für diesen Aussteller nicht vorhanden).
  await assertRejects(() => w.user(SUPER).rpc('ea_ss_review_decide', { p_review_id: 'cust:MM|studio-doppel', p_decision: 'link_existing', p_customer_id: alixId, p_note: 'Versuch der mandantenübergreifenden Zuordnung' }), Error, 'nicht verwendbar');
  // 3) Gleiche Firma, E-Mail, Anschrift und USt-IdNr. ohne Kundennummer: eigener neuer Kunde der Medi Metropole GmbH – kein Dublettenverdacht.
  const fresh = await w.send('/preflights', preflightBody(w, 'studio-doppel-neu', same));
  assertEquals([fresh.body.payment_release, fresh.body.reason, fresh.body.customer_created, /^MMTEST-KD-/.test(fresh.body.alixwork_customer_number), fresh.body.customer_id !== alixId], ['allowed', null, true, true, true]);
  assertEquals([await w.count('customers'), await w.count('customers', `source_system = 'mm_internal'`), await hash(w, 'customers', `source_system <> 'mm_internal'`) === before], [2, 1, true]);
  // 4) Innerhalb der Medi Metropole GmbH greift die Dublettenprüfung unverändert.
  const p4 = { ...same, invoice_email: 'andere@doppel.example' };
  const dup2 = await w.send('/preflights', preflightBody(w, 'studio-doppel-vier', p4));
  assertEquals([dup2.body.payment_release, dup2.body.reason], ['blocked', 'DUPLICATE_SUSPECTED']);
  const cand = (await w.one(`select payload->'candidates' as c from integration_logs where ${SS} and event = 'review' and external_id = 'cust:MM|studio-doppel-vier'`)).c;
  assertEquals(cand, [fresh.body.customer_id]);
});

T('Falsche oder fehlende Kombination wird abgelehnt: ohne Aussteller, anderer Aussteller, Fassungen der Alix Lasers GmbH – über die Schnittstelle und unmittelbar in der Datenbank; nichts wird gespeichert', async (w) => {
  const p = studioParty('kombi'), base = preflightBody(w, 'studio-kombi', p);
  for (const bad of [undefined, 'ALIX', 'XX']) {
    const { issuer_code: _drop, ...rest } = base;
    const res = await w.send('/preflights', { ...rest, event_id: crypto.randomUUID(), ...(bad ? { issuer_code: bad } : {}) });
    assertEquals([res.status, res.body.error.code, res.body.error.fields], [422, 'ISSUER_MISMATCH', ['issuer_code']], String(bad));
  }
  assertEquals((await w.send('/preflights', { ...base, event_id: crypto.randomUUID(), issuer_code: 'mm' })).status, 400);
  const ok = await w.send('/preflights', base);
  assertEquals(ok.body.payment_release, 'allowed');
  const ev = contractEvent('kombi', 'booking', 'direct', '2027-01-15');
  ev.billing_party = { ...p, alixwork_customer_number: ok.body.alixwork_customer_number };
  const legacyDocs = { ...LEGACY_DOCUMENTS, accepted_at: ev.accepted_at };
  for (const [over, fields] of [[{ issuer_code: undefined }, ['issuer_code']], [{ documents: undefined }, ['documents']], [{ issuer_code: 'ALIX', documents: legacyDocs }, ['issuer_code', 'documents']], [{ documents: legacyDocs }, ['documents']]] as const) {
    const res = await w.send('/contracts', JSON.parse(JSON.stringify({ ...ev, ...over, event_id: crypto.randomUUID() })));
    assertEquals([res.status, res.body.error.code, res.body.error.fields], [422, 'ISSUER_MISMATCH', fields], JSON.stringify(over));
  }
  // Zweite Sicherung in der Datenbank (unabhängig vom Dienst).
  const contract = (issuer: string | null, documents: unknown) => ({ order_id: 'kombi-db', studio_id: 'studio-kombi', tariff_code: 'booking', checkout_mode: 'direct', contract_start: '2027-01-15', first_paid_day: '2027-01-15',
    min_term_end: '2028-01-15', cancel_by: '2027-10-14', billing_party: ev.billing_party, documents, ...(issuer ? { issuer_code: issuer } : {}) });
  const accept = async (issuer: string | null, documents: unknown) => (await w.rpc('ea_ss_accept', { p_event_id: crypto.randomUUID(), p_event_hash: await sha256Hex(crypto.randomUUID()), p_contract: contract(issuer, documents), p_first_payment: null, p_result: {}, p_sandbox: false }) as any).outcome;
  assertEquals([await accept(null, ev.documents), await accept('ALIX', legacyDocs), await accept('MM', legacyDocs), await accept('MM', null), await accept('XX', ev.documents)], Array(5).fill('issuer_rejected'));
  for (const issuer of ['ALIX', null, 'XX']) {
    assertEquals((await w.rpc('ea_ss_resolve_customer', { p_event_id: crypto.randomUUID(), p_studio_id: 'studio-db', p_party: p, p_checks: { email: 'verified', company: 'verified' }, p_sandbox: false, p_issuer: issuer }) as any).outcome, 'issuer_rejected');
  }
  assertEquals([await w.count('integration_logs', `${SS} and event in ('contract', 'studio', 'parked_payment', 'payment_intent')`), await w.count('zoho_invoices'), await w.count('customers')], [0, 0, 1]);
});

T('Stand des echten Projekts (kein Mandant, keine Freigabe, kein Nummernkreis der Medi Metropole GmbH): keine Vorabprüfung, kein Kunde, kein Vertrag – und kein Rückfall auf Alix Deutschland', async (w) => {
  const p = studioParty('ohne');
  const pre = await w.send('/preflights', preflightBody(w, 'studio-ohne', p));
  assertEquals([pre.status, pre.body.error.code], [403, 'ISSUER_NOT_CONFIGURED']);
  const ev = contractEvent('ohne', 'booking', 'direct', '2027-01-15');
  const res = await w.send('/contracts', ev as never);
  assertEquals([res.status, res.body.error.code], [403, 'ISSUER_NOT_CONFIGURED']);
  const reason = async () => (await w.one(`select public.ea_ss_issuer('MM', false) as i`)).i.reason;
  assertEquals(await reason(), 'ISSUER_NOT_RELEASED');
  // Schrittweise Einrichtung: jede fehlende Voraussetzung hält den Aussteller geschlossen.
  const settings = (issuers: unknown) => w.sql`update app_settings set value = ${JSON.stringify({ enabled: true, collection_enabled: true, issuers })} where key = 'eanamnese_selfservice'`;
  await settings({ MM: { released: true, number_prefix: 'RE' } });
  assertEquals(await reason(), 'NUMBER_PREFIX_INVALID');
  await settings(MM_RELEASE);
  assertEquals(await reason(), 'ISSUER_TENANT_MISSING');
  await seedMm(w.sql);
  assertEquals((await w.one(`select public.ea_ss_issuer('MM', false) as i`)).i.configured, true);
  await w.sql`update number_ranges set active = false where code = 'mm_customer'`;
  assertEquals(await reason(), 'CUSTOMER_RANGE_NOT_RELEASED');
  await w.sql`update number_ranges set active = true where code = 'mm_customer'`;
  await w.sql`update tenants set zoho_source_system = 'zoho_eu_1' where code = 'MM'`;
  assertEquals(await reason(), 'ISSUER_TENANT_MISSING');
  await w.sql`update tenants set zoho_source_system = 'mm_internal' where code = 'MM'`;
  assertEquals([await w.count('customers'), await w.count('zoho_invoices'), await w.count('integration_logs', `${SS} and event <> 'nonce'`), await w.count('invoice_number_ranges', `last_value > 0 or period not like 'MMTEST-%'`)], [0, 0, 0, 0]);
  // Fehlt nur der Rechnungsnummernkreis des Monats: Vertrag und bezahlte erste Rate werden gehalten, aber keine Rechnung entsteht (kein Ersatzkreis).
  await w.sql`delete from invoice_number_ranges where period = 'MMTEST-2027-01'`;
  const made = await onboard(w, 'kreis', 'booking', 'direct', '2027-01-15');
  assertEquals([made.res.status, made.res.body.invoice.status, await w.count('zoho_invoices'), await w.count('integration_logs', `${SS} and event = 'parked_payment'`)], [201, 'pending', 0, 1]);
  assertEquals((await run(w, '2027-01-16')).items[0].reason, 'NUMBER_RANGE_NOT_RELEASED');
  assertEquals([await w.count('zoho_invoices'), await w.count('invoice_number_ranges', `period not like 'MMTEST-%'`)], [0, 0]);
  await w.sql`insert into invoice_number_ranges (period, start_value, digits) values ('MMTEST-2027-01', 1, 4)`;
  const later = await run(w, '2027-01-17');
  assertEquals([later.items[0].number, later.items[0].payment, await w.count('finance_transactions')], ['RE-MMTEST-2027-01-0001', 'paid', 1]);
}, () => pgWorld({ enabled: true, collection_enabled: true }, { mm: false }));

T('Bestandsvertrag der Alix Lasers GmbH (vor der Entscheidung gespeichert, ohne Ausstellerfeld): läuft unverändert unter Alix Deutschland mit dem bestehenden Nummernkreis weiter; keine neue Fassung, kein Wechsel des Mandanten, kein neuer Alix-Vorgang', async (w) => {
  const de = (await w.one(`select id from tenants where code = 'DE'`)).id, order = 'alt-1', start = '2027-01-15', studio = 'studio-alt';
  const custId = await w.seedCustomer({ number: 'KD-ALT-1', company: 'Altstudio (Test) GmbH', email: 'rechnung@alt.example', zip: '60001', street: 'Altweg 1', source: 'zoho_eu_1' });
  const ev = contractEvent(order, 'booking', 'direct', start), docs = { ...LEGACY_DOCUMENTS, accepted_at: noon(start) };
  const log = (event: string, id: string, payload: unknown) => w.sql`insert into integration_logs (source, event, external_id, status, message, payload) values ('eanamnese:selfservice', ${event}, ${id}, 'ok', 'selfservice', ${w.sql.json(payload as never)})`;
  // Genau die Zeilen, die die Annahme vor der Betreiberentscheidung geschrieben hat (kein Ausstellerfeld, Schlüssel = studio_id).
  await log('customer_link', studio, { customer_id: custId, customer_number: 'KD-ALT-1', fingerprint_base: 'x', created: false, by: 'preflight', event_id: 'evt-alt-pre', linked_at: '2026-12-26T19:00:00Z' });
  await log('preflight', 'evt-alt-pre', { studio_id: studio, fingerprint_base: 'x', checks: { email: 'verified', company: 'verified' }, evaluated_at: new Date().toISOString(), outcome: 'allowed', reason: null });
  await log('contract', order, { order_id: order, studio_id: studio, tariff_code: 'booking', checkout_mode: 'direct', contract_start: start, first_paid_day: ev.first_paid_day, min_term_end: ev.min_term_end, cancel_by: ev.cancel_by,
    billing_party: { ...ev.billing_party, alixwork_customer_number: 'KD-ALT-1' }, documents: docs, terms: { contracting_party: 'Alix Lasers GmbH', invoice_issuer: 'Alix Lasers GmbH' },
    customer: { state: 'matched', customer_id: custId, customer_number: 'KD-ALT-1' }, status: 'active', end_date: null, env: 'production' });
  await log('studio', studio, { order_id: order });
  await log('payment_intent', pi('alt_0'), { order_id: order, period_start: start });
  await log('parked_payment', `${order}:${start}`, { payment_intent_id: pi('alt_0'), amount_minor: 2255, occurred_at: noon(start) });
  const contractBefore = (await w.one(`select payload from integration_logs where ${SS} and event = 'contract' and external_id = ${"'" + order + "'"}`)).payload;

  const first = await run(w, start);
  assertEquals([first.created, first.items[0].number, first.items[0].payment], [1, 'RE-2027-01-0001', 'paid']);
  const second = await run(w, '2027-02-15');
  assertEquals([second.items[0].number, second.items[0].collection, w.sent.collections.length], ['RE-2027-02-0001', 'accepted', 1]);
  assertEquals((await pay(w, order, 'booking', 'direct', start, 1, 'succeeded')).body.outcome, 'booked');
  const inv = await w.sql`select source_system, tenant_id, invoice_number, legal_invoice_number, raw_data from zoho_invoices order by invoice_number`;
  assertEquals(inv.map((i) => [i.source_system, i.tenant_id, i.legal_invoice_number, i.raw_data.tenant_confirmation.source_system, 'issuer' in i.raw_data]), [['internal', de, '2027-01-0001', 'zoho_eu_1', false], ['internal', de, '2027-02-0001', 'zoho_eu_1', false]]);
  assertEquals([(await w.sql`select distinct tenant_id from finance_transactions`).map((t) => t.tenant_id), await w.count('invoice_number_ranges', `period like 'MMTEST-%' and last_value > 0`), await w.count('customers', `source_system = 'mm_internal'`)], [[de], 0, 0]);
  // Belege und Mails des Bestands bleiben bei der Alix Lasers GmbH.
  assertEquals([...new Set(w.sent.mails.map((m) => m.from))], ['Alix Lasers GmbH <help@alix-operation.de>']);
  const pdf = await text(Uint8Array.from(atob(w.sent.mails[0].attachments![0].content), (c) => c.charCodeAt(0)));
  assert(pdf.flat.includes('Alix Lasers GmbH') && pdf.flat.includes('DE321691012') && !pdf.flat.includes('Medi Metropole'));
  // Stand, Widerruf und Kündigung wirken wie bisher; Fassungen und (fehlender) Aussteller bleiben, wie sie gespeichert wurden.
  const st = (await w.send(`/contracts/${order}`, null)).body;
  assertEquals([st.issuer_code, st.contract.documents, st.periods.map((p: any) => p.payment)], ['ALIX', docs, ['paid', 'paid']]);
  const rev = await w.send('/payment-authorizations', { version: VERSION, event_type: 'payment_authorization.revoked', event_id: 'evt-alt-rev', order_id: order, revoked_at: '2027-02-20T10:00:00Z' });
  assertEquals([rev.status, rev.body.collection_hold], [200, true]);
  const contractAfter = (await w.one(`select payload from integration_logs where ${SS} and event = 'contract' and external_id = ${"'" + order + "'"}`)).payload;
  assertEquals(['issuer' in contractAfter, contractAfter.documents, contractAfter.terms, contractAfter.customer], [false, contractBefore.documents, contractBefore.terms, contractBefore.customer]);
  // Kein neuer Alix-Vorgang: die gespeicherte alte Vorabprüfung gibt keine Zahlung mehr frei, und das Studio kann keinen zweiten Vertrag daneben schließen.
  const old = await w.send('/preflights/evt-alt-pre', null);
  assertEquals([old.status, old.body.payment_release, old.body.reason, old.body.issuer_code, old.body.customer_id], [200, 'blocked', 'ISSUER_MISMATCH', 'ALIX', null]);
  const again = await onboard(w, 'alt-neu', 'booking', 'direct', '2027-03-01', studioParty('alt-neu')).catch((e) => e);
  assert(!(again instanceof Error));
  // Schon die Vorabprüfung gibt für dieses Studio keine Zahlung frei (laufender Bestandsvertrag) – und legt keinen Kunden an.
  const mmCustomers = await w.count('customers', `source_system = 'mm_internal'`);
  const p2 = studioParty('alt-zwei'), body2 = preflightBody(w, studio, p2), pre2 = await w.send('/preflights', body2);
  assertEquals([pre2.body.payment_release, pre2.body.reason, pre2.body.alixwork_customer_number, await w.count('customers', `source_system = 'mm_internal'`)], ['blocked', 'STUDIO_CONTRACT_EXISTS', null, mmCustomers]);
  assertEquals((await w.send(`/preflights/${body2.event_id}`, null)).body.reason, 'STUDIO_CONTRACT_EXISTS');
  // Zweite Sicherung: auch eine dennoch gesendete Vertragsmeldung scheitert.
  const ev2 = contractEvent('alt-2', 'booking', 'direct', '2027-03-01'); ev2.studio_id = studio; ev2.billing_party = { ...p2, alixwork_customer_number: 'MMTEST-KD-2027-99999' };
  const conflict = await w.send('/contracts', ev2 as never);
  assertEquals([conflict.status, conflict.body.error.code], [409, 'STUDIO_CONTRACT_CONFLICT']);
  // Die Alix-Zuordnung des Studios und der Alix-Kunde sind durch den MM-Versuch unverändert; es gibt keine MM-Zuordnung für dieses Studio.
  assertEquals([(await w.one(`select payload->>'customer_number' as n from integration_logs where ${SS} and event = 'customer_link' and external_id = ${"'" + studio + "'"}`)).n,
    await w.count('integration_logs', `${SS} and event = 'customer_link' and external_id = 'MM|${studio}'`), await w.count('customers', `source_system = 'zoho_eu_1'`)], ['KD-ALT-1', 0, 1]);
  await w.user(SUPER).rpc('ea_ss_review_decide', { p_review_id: `cust:MM|${studio}`, p_decision: 'reject', p_customer_id: null, p_note: 'Studio hat bereits einen laufenden Vertrag' });
  // Prüfliste: Bestandsfälle sieht der Admin wie bisher, Fälle der Medi Metropole GmbH nicht.
  await log('review', 'cust:studio-alt-offen', { kind: 'customer', reason: 'DUPLICATE_SUSPECTED', studio_id: 'studio-alt-offen', opened_at: '2026-12-26T19:00:00Z', candidates: [custId], party: {} });
  await w.sql`update integration_logs set status = 'open' where event = 'review' and external_id = 'cust:studio-alt-offen'`;
  await w.send('/preflights', preflightBody(w, 'studio-mm-offen', { ...studioParty('mm-offen'), country: 'AT' }));
  const forAdmin = await w.user(ADMIN).rpc('ea_ss_review_list', { p_status: 'open' }), forSuper = await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' });
  assertEquals([forAdmin.map((r: any) => [r.id, r.issuer, r.candidates.length]).sort(), forSuper.map((r: any) => r.issuer).sort()], [[['cust:studio-alt-offen', 'ALIX', 1], ['ctr:alt-1', 'ALIX', 0]].sort(), ['ALIX', 'ALIX', 'MM']]);
});
