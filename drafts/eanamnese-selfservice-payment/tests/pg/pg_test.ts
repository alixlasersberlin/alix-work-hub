// ECHTE DATENBANK (lokal, Wegwerf): Diese Tests führen den Entwurfscode (HTTP-Schicht, Signatur, Ablauf, Datenbankanbindung, PDF, Versandlogik)
// gegen die migrationsfähigen SQL-Funktionen in einer lokalen PostgreSQL aus, deren Tabellen, Auslöser und Richtlinien der Live-Datenbank nachgebildet sind.
// Attrappen nur für Außenwirkungen (eAnamnese-Gegenstelle, Mailtransport, USt-IdNr.-Prüfung). Keine Live-Daten, kein Stripe, keine echte Mail.
import { assert, assertEquals, assertMatch, assertRejects } from 'jsr:@std/assert@1';
import { selfserviceRun } from '../../src/core.ts';
import { addDays, addMonths, paidPeriod, type Mode } from '../../src/schedule.ts';
import { VERSION, type BillingParty } from '../../src/wire.ts';
import { contractEvent, EXPECTED, noon, paymentEvent, TARIFF_CODES } from '../helpers.ts';
import { text } from '../pdf_text.ts';
import { ADMIN, EA_ORIGIN, party, pgWorld, preflightBody, proof, STAFF, SUPER, type PgWorld } from './pg_world.ts';

const SS = `source = 'eanamnese:selfservice'`;
const at = (w: PgWorld, day: string) => { w.clock.today = day; w.clock.now = Date.parse(noon(day)); };
let n = 0;
const studioParty = (tag: string, over: Partial<BillingParty> = {}) => party({ company_name: `Studio ${tag} (Test) GmbH`, street: `Prüfweg ${++n}`, postal_code: String(10000 + n), invoice_email: `rechnung@${tag}.example`, ...over });
const run = (w: PgWorld, day: string) => { at(w, day); return selfserviceRun(w.prod, day, false); };
async function onboard(w: PgWorld, order: string, tariff: string, mode: Mode, start: string, p = studioParty(order)) {
  at(w, start);
  const pre = await w.send('/preflights', preflightBody(w, `studio-${order}`, p, undefined, tariff, mode));
  assertEquals(pre.body.payment_release, 'allowed', JSON.stringify(pre.body));
  const ev = contractEvent(order, tariff, mode, start);
  ev.billing_party = { ...p, alixwork_customer_number: pre.body.alixwork_customer_number };
  const res = await w.send('/contracts', ev as never);
  return { pre, res, ev, number: pre.body.alixwork_customer_number as string, party: ev.billing_party };
}
const pay = (w: PgWorld, order: string, tariff: string, mode: Mode, start: string, k: number, result: Parameters<typeof paymentEvent>[5], over: Record<string, unknown> = {}) =>
  w.send('/payments', paymentEvent(order, tariff, mode, start, k, result, over as never) as never);
const pdfText = async (content: string) => (await text(Uint8Array.from(atob(content), (c) => c.charCodeAt(0)))).flat;
const invoice = (w: PgWorld, order: string, start: string) => w.one(`select id, invoice_number, total::float8 as total, balance::float8 as balance, status, payment_status, handed_over_to, to_char(due_date, 'YYYY-MM-DD') as due, to_char(last_payment_date, 'YYYY-MM-DD') as paid, customer_id, raw_data from zoho_invoices where zoho_invoice_id = $1`, [`ea-ss-${order}-${start}`]);
const customersHash = async (w: PgWorld) => (await w.one(`select coalesce(md5(string_agg(c::text, '|' order by c.id)), '') as h from customers c`)).h;
const each = async <T>(make: () => Promise<T>, body: (w: T & { close(): Promise<void> }) => Promise<void>) => { const w = await make() as T & { close(): Promise<void> }; try { await body(w); } finally { await w.close(); } };
const T = (name: string, body: (w: PgWorld) => Promise<void>, switches?: Parameters<typeof pgWorld>[0]) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: () => each(() => pgWorld(switches), body) });

T('Schalter fehlt: jede Anfrage 403, nichts gespeichert, kein Kunde', async (w) => {
  const p = studioParty('aus');
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-aus', p))).body.error.code, 'ENVIRONMENT_DISABLED');
  const ev = contractEvent('aus', 'booking', 'direct', '2027-01-15');
  assertEquals((await w.send('/contracts', ev as never)).status, 403);
  assertEquals([await w.count('integration_logs', `source like 'eanamnese:selfservice%' and event <> 'nonce'`), await w.count('customers'), await w.count('zoho_invoices')], [0, 0, 0]);
}, null);

T('Vorabprüfung Neukunde: eindeutig verifiziert → genau ein Kunde im echten Kundenmodell mit Nummer aus dem Nummernkreis; Wiederholung liefert dieselbe Nummer', async (w) => {
  const p = studioParty('neu', { vat_id: 'DE 123 456 789' });
  const a = await w.send('/preflights', preflightBody(w, 'studio-neu', p));
  assertEquals([a.status, a.body.payment_release, a.body.reason, a.body.customer_created, a.body.review_id], [200, 'allowed', null, true, null]);
  assertMatch(a.body.alixwork_customer_number, /^MMTEST-KD-\d{4}-\d{5}$/);
  const c = await w.one(`select id, source_system, external_customer_id, company_name, email, billing_address, raw_data, accounting_region::text as region from customers`);
  assertEquals([c.id, c.source_system, c.external_customer_id, c.company_name, c.email, c.region], [a.body.customer_id, 'mm_internal', a.body.alixwork_customer_number, p.company_name, p.invoice_email, 'EU']);
  assertEquals([c.billing_address.address, c.billing_address.zip, c.billing_address.country, c.raw_data.created_from, c.raw_data.vat_id, c.raw_data.studio_id], [p.street, p.postal_code, 'Deutschland', 'eanamnese_selfservice', 'DE123456789', 'studio-neu']);
  for (let i = 0; i < 3; i++) {
    const again = await w.send('/preflights', preflightBody(w, 'studio-neu', p));
    assertEquals([again.body.payment_release, again.body.alixwork_customer_number, again.body.customer_created], ['allowed', a.body.alixwork_customer_number, false]);
  }
  // Rückmeldung mit der bestätigten Nummer im Folgeaufruf: weiterhin dieselbe Zuordnung.
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-neu', { ...p, alixwork_customer_number: a.body.alixwork_customer_number }))).body.payment_release, 'allowed');
  assertEquals([await w.count('customers'), await w.count('integration_logs', `${SS} and event = 'customer_link'`), await w.count('finance_audit_trail', `entity_table = 'customers' and action = 'insert'`),
    Number((await w.one(`select current_value from number_ranges where code = 'mm_customer'`)).current_value), await w.count('integration_logs', `${SS} and event = 'review'`)], [1, 1, 1, 1, 0]);
  // Eigener Mandant: Kunde und Protokoll tragen den Aussteller; die Alix-Nummernkreise (Vorgang, Kunde) bleiben unberührt.
  assertEquals([c.raw_data.issuer, c.raw_data.tenant_code, (await w.one(`select coalesce(sum(current_value), 0)::int as n from number_ranges where code in ('case', 'customer')`)).n,
    (await w.one(`select new_data->>'issuer' as i from finance_audit_trail where entity_table = 'customers'`)).i], ['MM', 'MM', 0, 'MM']);
});

T('Vorabprüfung Bestandskunde: eindeutiger Treffer wird wiederverwendet (E-Mail + Firma bzw. Kundennummer), kein Kunde wird angelegt oder verändert', async (w) => {
  await w.seedCustomer({ number: 'KD-ALT-1', company: 'Bestandsstudio (Test) GmbH', email: 'Rechnung@Bestand.example', zip: '20001', street: 'Altweg 1' });
  await w.seedCustomer({ number: 'KD-ALT-2', company: 'Zweitbestand (Test) UG (haftungsbeschränkt)', email: 'rechnung@zweit.example', zip: '20002', street: 'Altweg 2' });
  const before = await customersHash(w);
  const a = await w.send('/preflights', preflightBody(w, 'studio-b1', party({ company_name: 'Bestandsstudio (Test) GmbH', invoice_email: 'rechnung@bestand.example', postal_code: '20001', street: 'Altweg 1' })));
  assertEquals([a.body.payment_release, a.body.alixwork_customer_number, a.body.customer_created], ['allowed', 'KD-ALT-1', false]);
  const b = await w.send('/preflights', preflightBody(w, 'studio-b2', party({ company_name: 'Zweitbestand (Test) UG', invoice_email: 'rechnung@zweit.example', postal_code: '20002', street: 'Altweg 2', alixwork_customer_number: 'KD-ALT-2' })));
  assertEquals([b.body.payment_release, b.body.alixwork_customer_number, b.body.customer_created], ['allowed', 'KD-ALT-2', false]);
  // Derselbe Kunde darf nicht stillschweigend an ein zweites Studio gebunden werden.
  const c = await w.send('/preflights', preflightBody(w, 'studio-b3', party({ company_name: 'Bestandsstudio (Test) GmbH', invoice_email: 'rechnung@bestand.example', postal_code: '20001', street: 'Altweg 1' })));
  assertEquals([c.body.payment_release, c.body.reason], ['blocked', 'CUSTOMER_LINKED_TO_OTHER_STUDIO']);
  assertEquals([await w.count('customers'), await customersHash(w)], [2, before]);
});

T('Vorabprüfung blockiert und überführt in die Prüfliste: fehlende/fremde/alte Nachweise, Selbstauskunft, USt-IdNr., Ausland, ähnliche Firmen, Adress- und E-Mail-Treffer, Konflikte, Mehrfachtreffer, gesperrter Mandant', async (w) => {
  await w.seedCustomer({ number: 'KD-A', company: 'Alpha Kosmetik (Test) GmbH', email: 'kontakt@alpha.example', zip: '30001', street: 'Alphaweg 1', vat: 'DE111111111' });
  await w.seedCustomer({ number: 'KD-B1', company: 'Beta Eins (Test)', email: 'doppelt@beta.example', zip: '30002', street: 'Betaweg 1' });
  await w.seedCustomer({ number: 'KD-B2', company: 'Beta Zwei (Test)', email: 'doppelt@beta.example', zip: '30003', street: 'Betaweg 2' });
  await w.seedCustomer({ number: 'KD-AT', company: 'Wien Studio (Test)', email: 'wien@at.example', zip: '1010', street: 'Ring 1', country: 'Österreich', source: 'zoho_eu_2' });
  const before = await customersHash(w);
  const alpha = { company_name: 'Alpha Kosmetik (Test) GmbH', invoice_email: 'kontakt@alpha.example', postal_code: '30001', street: 'Alphaweg 1' };
  const old = new Date(w.clock.now - 40 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  type Case = [string, Partial<BillingParty>, string, ((p: BillingParty) => unknown)?, ('valid' | 'invalid' | 'unavailable')?];
  const cases: Case[] = [
    ['ohne-nachweis', {}, 'EMAIL_NOT_VERIFIED', () => null],
    ['fremde-mail', {}, 'EMAIL_NOT_VERIFIED', () => proof(w, 'jemand@anders.example')],
    ['alter-nachweis', {}, 'EMAIL_NOT_VERIFIED', (p) => proof(w, p.invoice_email, { email: { verified_at: old } })],
    ['selbstauskunft-fehlt', { company_verified: false }, 'COMPANY_NOT_VERIFIED'],
    ['firmennachweis-leer', {}, 'COMPANY_NOT_VERIFIED', (p) => proof(w, p.invoice_email, { company: { reference: 'x' } })],
    ['ust-ungueltig', { vat_id: 'DE000000000' }, 'COMPANY_NOT_VERIFIED', undefined, 'invalid'],
    ['ust-nicht-pruefbar', { vat_id: 'DE222222222' }, 'COMPANY_NOT_VERIFIED', undefined, 'unavailable'],
    ['ausland', { country: 'AT' }, 'TAX_REVIEW_REQUIRED'],
    ['gleiche-firma-andere-mail', { company_name: 'Alpha Kosmetik (Test)' }, 'DUPLICATE_SUSPECTED'],
    ['aehnliche-firma', { company_name: 'Alpha Kosmetik (Test) GmbH Filiale Nord' }, 'DUPLICATE_SUSPECTED'],
    ['gleiche-adresse', { postal_code: '30001', street: 'Alphaweg 1' }, 'DUPLICATE_SUSPECTED'],
    ['gleiche-mail-andere-firma', { invoice_email: 'kontakt@alpha.example' }, 'DUPLICATE_SUSPECTED'],
    ['nummer-mail-konflikt', { ...alpha, invoice_email: 'neu@alpha.example', alixwork_customer_number: 'KD-A' }, 'EMAIL_CONFLICT'],
    ['nummer-ust-konflikt', { ...alpha, vat_id: 'DE999999999', alixwork_customer_number: 'KD-A' }, 'VAT_CONFLICT'],
    ['nummer-plz-konflikt', { ...alpha, postal_code: '39999', alixwork_customer_number: 'KD-A' }, 'CUSTOMER_DATA_CONFLICT'],
    ['mehrere-treffer', { invoice_email: 'doppelt@beta.example' }, 'CUSTOMER_AMBIGUOUS'],
    ['nummer-unbekannt', { alixwork_customer_number: 'KD-UNBEKANNT' }, 'CUSTOMER_NONE'],
    ['gesperrter-mandant', { company_name: 'Wien Studio (Test)', invoice_email: 'wien@at.example', postal_code: '1010', street: 'Ring 1', alixwork_customer_number: 'KD-AT' }, 'CUSTOMER_NONE'], // Kunde einer anderen Gesellschaft (hier Alix Austria): für Medi Metropole nicht vorhanden
  ];
  for (const [tag, over, reason, makeProof, vat] of cases) {
    const p = studioParty(tag, over);
    w.behaviour.vat = vat ?? 'valid';
    const res = await w.send('/preflights', preflightBody(w, `studio-${tag}`, p, makeProof ? makeProof(p) as never : undefined));
    assertEquals([res.status, res.body.payment_release, res.body.reason, res.body.alixwork_customer_number, res.body.customer_id, res.body.review_id], [200, 'blocked', reason, null, null, `cust:MM|studio-${tag}`], tag);
    const review = await w.one(`select status, payload from integration_logs where ${SS} and event = 'review' and external_id = $1`, [`cust:MM|studio-${tag}`]);
    assertEquals([review.status, review.payload.reason, review.payload.kind], ['open', reason, 'customer'], tag);
  }
  // Nichts angelegt, nichts überschrieben, keine Zuordnung, keine Zahlungsgrundlage.
  assertEquals([await w.count('customers'), await customersHash(w), await w.count('integration_logs', `${SS} and event = 'customer_link'`), await w.count('integration_logs', `${SS} and event = 'review'`)], [4, before, 0, cases.length]);
  // Ein Vertrag ohne bestandene Vorabprüfung führt nie zu einer Rechnung – auch wenn der Absender eine Kundennummer behauptet.
  const ev = contractEvent('ohne-pre', 'booking', 'direct', '2027-01-15');
  ev.billing_party = { ...studioParty('ohne-pre', alpha), alixwork_customer_number: 'KD-A' };
  const res = await w.send('/contracts', ev as never);
  assertEquals([res.status, res.body.customer_match, res.body.invoice.status], [201, { status: 'review_required', reason: 'CUSTOMER_NOT_CONFIRMED' }, 'blocked']);
  await run(w, '2027-01-16');
  assertEquals([await w.count('zoho_invoices'), await w.count('finance_transactions'), await w.count('integration_logs', `${SS} and event = 'parked_payment'`), w.sent.mails.length], [0, 0, 1, 0]);
});

T('Prüfliste: Lesen nur Admin, Entscheiden nur Super Admin mit Begründung; Zuordnen, Neuanlage, Ablehnen; Protokoll; kein Überschreiben; gehaltene erste Rate wird danach abgerechnet', async (w) => {
  const idA = await w.seedCustomer({ number: 'KD-A', company: 'Alpha Kosmetik (Test) GmbH', email: 'kontakt@alpha.example', zip: '30001', street: 'Alphaweg 1' });
  const idC = await w.seedCustomer({ number: 'KD-C', company: 'Gamma Studio (Test) GmbH', email: 'rechnung@r4.example', zip: '30004', street: 'Gammaweg 4' });
  const before = await customersHash(w);
  const p1 = studioParty('r1', { company_name: 'Alpha Kosmetik (Test)' }), p2 = studioParty('r2', { postal_code: '30001', street: 'Alphaweg 1' }), p3 = studioParty('r3', { company_name: 'Alpha Kosmetik (Test) GmbH Süd' });
  for (const [s, p] of [['r1', p1], ['r2', p2], ['r3', p3]] as const) assertEquals((await w.send('/preflights', preflightBody(w, `studio-${s}`, p))).body.reason, 'DUPLICATE_SUSPECTED');
  await assertRejects(() => w.user(STAFF).rpc('ea_ss_review_list', { p_status: 'open' }), Error, 'Keine Berechtigung');
  await assertRejects(() => w.anon(`select public.ea_ss_review_list('open')`), Error, 'permission denied');
  // Fälle der Medi Metropole GmbH sieht ein Admin ohne Freigabe für diesen Mandanten nicht (Super Admin sieht sie).
  assertEquals((await w.user(ADMIN).rpc('ea_ss_review_list', { p_status: 'open' })).length, 0);
  const list = await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' });
  assertEquals(list.map((r: any) => r.issuer), ['MM', 'MM', 'MM']);
  assertEquals([list.length, list[0].id, list[0].reason, list[0].candidates.map((c: any) => c.customer_number), list[0].party.company_name, 'company_verified' in list[0].party], [3, 'cust:MM|studio-r1', 'DUPLICATE_SUSPECTED', ['KD-A'], p1.company_name, false]);
  const decide = (uid: string, id: string, decision: string, customer: string | null, note: string | null) => w.user(uid).rpc('ea_ss_review_decide', { p_review_id: id, p_decision: decision, p_customer_id: customer, p_note: note });
  await assertRejects(() => decide(ADMIN, 'cust:MM|studio-r1', 'link_existing', idA, 'Geprüft: derselbe Kunde'), Error, 'Super Admin vorbehalten');
  await assertRejects(() => decide(STAFF, 'cust:MM|studio-r1', 'reject', null, 'Geprüft und abgelehnt'), Error, 'Super Admin vorbehalten');
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-r1', 'link_existing', idA, 'ok'), Error, 'Begründung');
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-r1', 'retry_collection', null, 'falsche Entscheidung'), Error, 'nicht zulässig');
  // Zuordnen zu bestehendem Kunden
  assertEquals(await decide(SUPER, 'cust:MM|studio-r1', 'link_existing', idA, 'Telefonisch geprüft: derselbe Kunde'), { ok: true, review_id: 'cust:MM|studio-r1', status: 'resolved', customer_id: idA, customer_number: 'KD-A' });
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-r1', 'reject', null, 'zweite Entscheidung'), Error, 'bereits entschieden');
  const again1 = await w.send('/preflights', preflightBody(w, 'studio-r1', { ...p1, alixwork_customer_number: 'KD-A' }));
  assertEquals([again1.body.payment_release, again1.body.alixwork_customer_number, again1.body.customer_created], ['allowed', 'KD-A', false]);
  // Derselbe Kunde kann nicht einem zweiten Studio zugeordnet werden.
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-r2', 'link_existing', idA, 'Versuch der Doppelzuordnung'), Error, 'bereits einem anderen Studio');
  // Neuanlage trotz ähnlichem Treffer (ausdrücklich bestätigt: kein Duplikat)
  const created = await decide(SUPER, 'cust:MM|studio-r2', 'create_new', null, 'Anderes Unternehmen im selben Haus');
  assertMatch(created.customer_number, /^MMTEST-KD-\d{4}-\d{5}$/);
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-r2', p2))).body.alixwork_customer_number, created.customer_number);
  // Auslandsfirma: steuerliche Prüfung; eine Neuanlage als deutscher Kunde ist auch für Super Admin ausgeschlossen.
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-at', studioParty('at', { country: 'AT' })))).body.reason, 'TAX_REVIEW_REQUIRED');
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-at', 'create_new', null, 'Auslandsfirma trotzdem anlegen'), Error, 'Sitz in Deutschland');
  assertEquals(await w.count('customers', `email = 'rechnung@at.example'`), 0);
  // Ablehnen: bleibt abgelehnt, solange die Daten unverändert sind; geänderte Daten öffnen den Fall erneut.
  await decide(SUPER, 'cust:MM|studio-r3', 'reject', null, 'Unternehmen nicht nachvollziehbar');
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-r3', p3))).body.reason, 'REVIEW_REJECTED');
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-r3', { ...p3, postal_code: '30077' }))).body.reason, 'DUPLICATE_SUSPECTED');
  // Vertrag mit bereits bezahlter erster Rate, aber ohne bestätigten Kunden: Zahlung gehalten, Prüffall, nach Zuordnung genau eine bezahlte Rechnung.
  const ev = contractEvent('r4', 'anamnesis', 'direct', '2027-01-15');
  ev.billing_party = { ...party({ company_name: 'Gamma Studio (Test) GmbH', invoice_email: 'rechnung@r4.example', postal_code: '30004', street: 'Gammaweg 4' }) };
  at(w, '2027-01-15');
  assertEquals((await w.send('/contracts', ev as never)).body.invoice.status, 'blocked');
  const r4 = (await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' })).find((r: any) => r.id === 'cust:MM|studio-r4');
  assertEquals([r4.reason, r4.paid_first_rate, r4.order_id], ['CUSTOMER_NOT_CONFIRMED', true, 'r4']);
  await assertRejects(() => decide(SUPER, 'cust:MM|studio-r4', 'create_new', null, 'Neuanlage ohne Nachweis'), Error, 'E-Mail-Prüfung');
  await decide(SUPER, 'cust:MM|studio-r4', 'link_existing', idC, 'Firmendaten mit Handelsregister abgeglichen');
  await run(w, '2027-01-16');
  const inv = await invoice(w, 'r4', '2027-01-15');
  assertEquals([inv.status, inv.balance, inv.customer_id, await w.count('finance_transactions'), await w.count('integration_logs', `${SS} and event = 'parked_payment'`)], ['paid', 0, 'KD-C', 1, 0]);
  // Protokoll je Entscheidung mit Benutzer; bestehende Kunden unverändert (nur der neu angelegte ist hinzugekommen).
  const audit = await w.sql`select action, user_id::text as uid from finance_audit_trail where module = 'eanamnese_selfservice' and action like 'review_%' order by created_at`;
  assertEquals(audit.map((a) => [a.action, a.uid]), [['review_link_existing', SUPER], ['review_create_new', SUPER], ['review_reject', SUPER], ['review_link_existing', SUPER]]);
  assertEquals([await w.count('customers'), (await w.one(`select coalesce(md5(string_agg(c::text, '|' order by c.id)), '') as h from customers c where external_customer_id in ('KD-A', 'KD-C')`)).h], [3, before]);
});

T('Wettlauf Vorabprüfung: parallele Anfragen desselben Studios → genau ein Kunde; zwei Studios mit derselben neuen Firma → genau eine Freigabe, die andere in der Prüfung', async (w) => {
  const p = studioParty('race');
  const same = await Promise.all(Array.from({ length: 10 }, () => w.send('/preflights', preflightBody(w, 'studio-race', p))));
  assertEquals([new Set(same.map((r) => r.body.alixwork_customer_number)).size, same.filter((r) => r.body.customer_created).length, same.every((r) => r.body.payment_release === 'allowed'), await w.count('customers')], [1, 1, true, 1]);
  const q = studioParty('zwilling');
  const twins = await Promise.all(['studio-z1', 'studio-z2', 'studio-z3', 'studio-z4'].map((s) => w.send('/preflights', preflightBody(w, s, q))));
  assertEquals([twins.filter((r) => r.body.payment_release === 'allowed').length, twins.filter((r) => r.body.reason === 'CUSTOMER_LINKED_TO_OTHER_STUDIO').length, await w.count('customers'),
    await w.count('customers', `email = '${q.invoice_email}'`), await w.count('integration_logs', `${SS} and event = 'review' and status = 'open'`)], [1, 3, 2, 1, 3]);
});

for (const tariff of TARIFF_CODES) {
  const e = EXPECTED[tariff];
  T(`Direktstart ${e.sku}: Vorabprüfung → Vertrag → bezahlte Rechnung mit genau einem Buchungssatz; Folgemonat Rechnung zuerst, eine Zahlungsanforderung, ein Zahlungseingang; Wiederholungen ohne Wirkung`, async (w) => {
    const order = `d-${tariff}`, start = '2027-01-15';
    const { res, number, party: bp } = await onboard(w, order, tariff, 'direct', start);
    assertEquals([res.status, res.body.invoice, res.body.customer_match], [201, { status: 'issued', number: 'RE-MMTEST-2027-01-0001', period_start: start, payment: 'paid', delivery: 'sent' }, { status: 'matched', alixwork_customer_number: number }]);
    const first = await invoice(w, order, start);
    assertEquals([first.total, first.balance, first.status, first.payment_status, first.handed_over_to, first.due, first.paid, first.customer_id], [e.discounted[2] / 100, 0, 'paid', 'paid', null, start, start, number]);
    const line = first.raw_data.line_items[0];
    assertEquals([first.raw_data.line_items.length, line.sku, line.unit, line.quantity, line.rate, line.discount, line.amount, first.raw_data.subtotal, first.raw_data.tax_amount, first.raw_data.payment_channel],
      [1, e.sku, 'Monat', 1, e.regular[0] / 100, (e.regular[0] - e.discounted[0]) / 100, e.discounted[0] / 100, e.discounted[0] / 100, e.discounted[1] / 100, 'stripe_selfservice']);
    const ledger = () => w.sql`select amount::float8 as amount, reference, transaction_type, to_char(booking_date, 'YYYY-MM-DD') as day, customer_id::text as cid from finance_transactions order by created_at`;
    assertEquals((await ledger()).map((l) => [l.amount, l.reference, l.transaction_type, l.day]), [[e.discounted[2] / 100, `ea-ss:pi_test_${order.replace(/-/g, '_')}_0`, 'Zahlung', start]]);
    assertEquals([w.sent.collections.length, w.sent.mails.length, w.sent.mails[0].to], [0, 1, bp.invoice_email]);
    const pdf1 = await pdfText(w.sent.mails[0].attachments![0].content);
    assert(pdf1.includes('BEZAHLT per Karte am 15.01.2027') && pdf1.includes(`Art.-Nr. ${e.sku}`) && pdf1.includes('Selfservice-Rabatt 5 % (Rate 1 von 12)') && !/IBAN|Bankverbindung|überweisen Sie/.test(pdf1));
    // Wiederholte Vertragsmeldung: gespeicherte Antwort, nichts doppelt.
    const replay = await w.send('/contracts', { ...(await onboardEvent(order, tariff, start, bp)) } as never);
    assertEquals([replay.status, replay.body.replayed, await w.count('zoho_invoices'), await w.count('finance_transactions')], [200, true, 1, 1]);

    // Am Tag vor dem Stichtag entsteht nichts; am Stichtag: Rechnung zuerst (offen, mit Kartensperre), dann genau eine Zahlungsanforderung.
    await run(w, '2027-02-14');
    assertEquals([await w.count('zoho_invoices'), w.sent.collections.length], [1, 0]);
    const r = await run(w, '2027-02-15');
    assertEquals([r.created, r.items[0].number, r.items[0].collection, r.items[0].delivery], [1, 'RE-MMTEST-2027-02-0001', 'accepted', 'sent']);
    const second = await invoice(w, order, '2027-02-15');
    assertEquals([second.total, second.balance, second.status, second.handed_over_to, second.due], [e.discounted[2] / 100, e.discounted[2] / 100, 'sent', 'karteneinzug', '2027-02-15']);
    assertEquals([w.sent.collections.length, w.sent.badSignatures, w.sent.collections[0].collection_id, w.sent.collections[0].invoice_id, w.sent.collections[0].invoice_number, w.sent.collections[0].installment_no,
      [w.sent.collections[0].net_minor, w.sent.collections[0].tax_minor, w.sent.collections[0].gross_minor]], [1, 0, `col:${order}:2027-02-15`, second.id, 'RE-MMTEST-2027-02-0001', 2, [...e.discounted]]);
    const pdf2 = await pdfText(w.sent.mails[1].attachments![0].content);
    assert(pdf2.includes('ZAHLUNG AUSSTEHEND') && pdf2.includes('Rate 2 von 12') && !/BEZAHLT|IBAN|Bankverbindung|überweisen Sie/.test(pdf2));
    for (let i = 0; i < 3; i++) await run(w, '2027-02-15');
    assertEquals([await w.count('zoho_invoices'), w.sent.collections.length, w.sent.mails.length], [2, 1, 2]);
    // Zahlungsergebnis: genau ein Zahlungseingang auf genau diese Rechnung; Wiederholung desselben Ereignisses bucht nichts.
    const ok = paymentEvent(order, tariff, 'direct', start, 1, 'succeeded', { collection_id: `col:${order}:2027-02-15`, invoice_id: second.id });
    const booked = await w.send('/payments', ok as never);
    assertEquals([booked.status, booked.body.outcome, booked.body.invoice], [200, 'booked', { number: 'RE-MMTEST-2027-02-0001' }]);
    assertEquals([(await w.send('/payments', ok as never)).body.replayed, (await ledger()).length], [true, 2]);
    const paid = await invoice(w, order, '2027-02-15');
    assertEquals([paid.balance, paid.status, paid.payment_status, paid.handed_over_to, paid.paid, (await ledger())[1].reference], [0, 'paid', 'paid', null, '2027-02-15', `ea-ss:pi_test_${order.replace(/-/g, '_')}_1`]);
    assertEquals(await w.sql`select status, template from email_send_log order by created_at`.then((rows) => rows.map((x) => [x.status, x.template])), [['sent', 'eanamnese-selfservice-invoice'], ['sent', 'eanamnese-selfservice-invoice']]);
    assertEquals([await w.count('customers'), await w.count('invoice_number_audit')], [1, 2]);
  });

  T(`Gratisstart ${e.sku}: drei Vertragsmonate ohne Rechnung und ohne Zahlung; am ersten Zahltag reguläre Rate, Rechnung zuerst, dann ein Einzug`, async (w) => {
    const order = `f-${tariff}`, start = '2026-11-30';
    const { res } = await onboard(w, order, tariff, 'free_start', start);
    assertEquals([res.status, res.body.invoice, res.body.contract.first_paid_day], [201, { status: 'not_due', first_paid_day: '2027-02-28' }, '2027-02-28']);
    for (const day of [start, '2026-12-30', '2027-01-30', '2027-02-27']) await run(w, day);
    assertEquals([await w.count('zoho_invoices'), await w.count('finance_transactions'), w.sent.collections.length, w.sent.mails.length, await w.count('integration_logs', `${SS} and event = 'period'`)], [0, 0, 0, 0, 0]);
    const r = await run(w, '2027-02-28');
    const inv = await invoice(w, order, '2027-02-28');
    assertEquals([r.created, inv.total, inv.status, inv.handed_over_to, inv.raw_data.line_items[0].discount, inv.raw_data.period_end_exclusive, w.sent.collections[0].gross_minor], [1, e.regular[2] / 100, 'sent', 'karteneinzug', 0, '2027-03-30', e.regular[2]]);
    assertEquals((await pay(w, order, tariff, 'free_start', start, 0, 'succeeded')).body.outcome, 'booked');
    assertEquals([(await invoice(w, order, '2027-02-28')).balance, await w.count('finance_transactions')], [0, 1]);
    // Nächster Stichtag vom ursprünglichen Vertragsbeginn: 30.03., nicht 28.03.
    await run(w, '2027-03-29');
    assertEquals(await w.count('zoho_invoices'), 1);
    await run(w, '2027-03-30');
    assertEquals([await w.count('zoho_invoices'), (await invoice(w, order, '2027-03-30')).total], [2, e.regular[2] / 100]);
  });
}
async function onboardEvent(order: string, tariff: string, start: string, bp: BillingParty) { const ev = contractEvent(order, tariff, 'direct', start); ev.billing_party = bp; return ev; }

T('Direktstart PRO über 14 Vertragsmonate: 12 rabattierte Raten (33,86), ab der 13. regulär (35,64); je Monat genau eine Rechnung, eine Anforderung, ein Buchungssatz', async (w) => {
  const order = 'lang', start = '2027-01-31', tariff = 'booking-anamnesis';
  await onboard(w, order, tariff, 'direct', start);
  for (let k = 1; k <= 13; k++) {
    const span = paidPeriod('direct', start, k);
    await run(w, addDays(span.period_start, -1));
    assertEquals(await w.count('zoho_invoices'), k, `vor Stichtag ${k}`);
    await run(w, span.period_start);
    assertEquals((await pay(w, order, tariff, 'direct', start, k, 'succeeded')).body.outcome, 'booked', span.period_start);
  }
  const rows = await w.sql`select total::float8 as total, balance::float8 as balance, to_char(invoice_date, 'YYYY-MM-DD') as day, invoice_number, raw_data->'line_items'->0->>'discount' as discount from zoho_invoices order by invoice_date`;
  assertEquals(rows.map((r) => r.total), [...Array(12).fill(33.86), 35.64, 35.64]);
  assertEquals(rows.map((r) => r.day).slice(0, 4), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assertEquals([rows.every((r) => r.balance === 0), new Set(rows.map((r) => r.invoice_number)).size, rows.slice(0, 12).every((r) => Number(r.discount) === 1.5), Number(rows[12].discount),
    await w.count('finance_transactions'), w.sent.collections.length, new Set(w.sent.collections.map((c) => c.collection_id)).size, w.sent.mails.length], [true, 14, true, 0, 14, 13, 13, 14]);
});

T('Zahlungsbuchung prüft Betrag, Währung, Rechnung, Zahlungsanforderung und Zahlungskennung; Abweichungen gehen ohne Buchung in die Prüfung', async (w) => {
  const order = 'pruef', start = '2027-01-15', tariff = 'booking';
  await onboard(w, order, tariff, 'direct', start);
  await run(w, '2027-02-15');
  const inv = await invoice(w, order, '2027-02-15');
  const bad = async (tag: string, over: Record<string, unknown>, reason: string) => {
    const res = await pay(w, order, tariff, 'direct', start, 1, 'succeeded', { event_id: `evt-${tag}`, ...over });
    assertEquals([res.status, res.body.outcome, res.body.reason], [200, 'review', reason], tag);
  };
  await bad('betrag', { amount_minor: 2254 }, 'AMOUNT_MISMATCH');
  await bad('anforderung', { collection_id: 'col:pruef:2027-03-15' }, 'COLLECTION_MISMATCH');
  await bad('rechnung', { invoice_id: '00000000-0000-4000-8000-00000000dead' }, 'INVOICE_MISMATCH');
  await bad('kennung-wiederverwendet', { payment_intent_id: 'pi_test_pruef_0' }, 'PAYMENT_INTENT_REUSED');
  // Währung: die Eingabeprüfung lässt nur EUR zu; die Datenbankfunktion prüft zusätzlich selbst.
  assertEquals((await w.send('/payments', { ...paymentEvent(order, tariff, 'direct', start, 1, 'succeeded'), currency: 'USD', event_id: 'evt-usd' } as never)).status, 400);
  const usd = await w.rpc('ea_ss_record_payment', { p_event_id: 'evt-usd-db', p_event_hash: 'a'.repeat(64), p_order_id: order, p_period_start: '2027-02-15', p_period_end: '2027-03-15', p_payment_intent_id: 'pi_test_pruef_1',
    p_result: 'succeeded', p_amount_minor: 2255, p_currency: 'USD', p_occurred_at: noon('2027-02-15'), p_failure_code: null, p_collection_id: null, p_invoice_id: null, p_action: null, p_sandbox: false }) as any;
  assertEquals([usd.outcome, usd.reason], ['review', 'CURRENCY_MISMATCH']);
  assertEquals([await w.count('finance_transactions'), (await invoice(w, order, '2027-02-15')).balance, (await w.period(order, '2027-02-15'))!.payment], [1, 22.55, 'open']);
  const review = await w.one(`select status, payload from integration_logs where ${SS} and event = 'review' and external_id = 'pay:pruef:2027-02-15'`);
  assertEquals([review.status, review.payload.kind], ['open', 'payment']);
  // Rechnung wurde inzwischen anders ausgeglichen (z. B. Überweisung durch die Buchhaltung): keine zweite Buchung.
  await w.sql`update zoho_invoices set balance = 0 where id = ${inv.id}`;
  await bad('schon-ausgeglichen', {}, 'INVOICE_BALANCE_MISMATCH');
  await w.sql`update zoho_invoices set balance = total where id = ${inv.id}`;
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded')).body.outcome, 'booked');
  // Zweite, andere Zahlung zum selben Vertragsmonat: keine Buchung, Prüffall (Erstattung klärt eAnamnese).
  await bad('doppelt', { payment_intent_id: 'pi_test_pruef_zweite' }, 'DUPLICATE_PAYMENT');
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded', { event_id: 'evt-nochmal' })).body.outcome, 'already');
  assertEquals([await w.count('finance_transactions'), await w.count('finance_transactions', `reference = 'ea-ss:pi_test_pruef_1'`)], [2, 1]);
  // Bezahlt vor Rechnung (Folgemonat noch nicht fällig): gehalten, mit der Rechnung gebucht.
  at(w, '2027-02-20');
  const early = await pay(w, order, tariff, 'direct', start, 2, 'succeeded');
  assertEquals([early.status, early.body.outcome, await w.count('finance_transactions')], [202, 'parked', 2]);
  await run(w, '2027-03-15');
  assertEquals([(await invoice(w, order, '2027-03-15')).status, await w.count('finance_transactions'), w.sent.collections.length], ['paid', 3, 1]);
  // Erstattung/Rückbelastung: nur Prüfvermerk, Rechnung und Buchung unverändert.
  assertEquals((await pay(w, order, tariff, 'direct', start, 2, 'refunded')).body.reason, 'refund_review');
  assertEquals([(await invoice(w, order, '2027-03-15')).balance, await w.count('finance_transactions')], [0, 3]);
});

T('Wettlauf Zahlung und Lauf: parallele gleiche und verschiedene Ereignisse zur selben Zahlung → ein Buchungssatz; parallele Läufe → eine Rechnung, eine Anforderung', async (w) => {
  const order = 'wett', start = '2027-01-15', tariff = 'anamnesis';
  await onboard(w, order, tariff, 'direct', start);
  at(w, '2027-02-15');
  const runs = await Promise.all(Array.from({ length: 8 }, () => selfserviceRun(w.prod, '2027-02-15', false)));
  assertEquals([runs.reduce((s, r) => s + r.created, 0), await w.count('zoho_invoices'), w.sent.collections.length, w.sent.mails.length, await w.count('invoice_number_audit')], [1, 2, 1, 2, 2]);
  const same = paymentEvent(order, tariff, 'direct', start, 1, 'succeeded');
  const a = await Promise.all(Array.from({ length: 8 }, () => w.send('/payments', same as never)));
  const b = await Promise.all(Array.from({ length: 8 }, (_, i) => w.send('/payments', { ...same, event_id: `evt-parallel-${i}` } as never)));
  assertEquals([a.filter((r) => r.body.outcome === 'booked' && !r.body.replayed).length, a.filter((r) => r.body.replayed).length, b.every((r) => r.body.outcome === 'already'), await w.count('finance_transactions'),
    (await invoice(w, order, '2027-02-15')).balance], [1, 7, true, 2, 0]);
  // Parallele Vertragsmeldungen derselben Bestellung: ein Vertrag, eine Rechnung.
  const p = studioParty('wett2');
  const pre = await w.send('/preflights', preflightBody(w, 'studio-wett2', p));
  at(w, '2027-02-15');
  const ev = contractEvent('wett2', tariff, 'direct', '2027-02-15'); ev.billing_party = { ...p, alixwork_customer_number: pre.body.alixwork_customer_number };
  const c = await Promise.all(Array.from({ length: 6 }, () => w.send('/contracts', ev as never)));
  assertEquals([c.filter((r) => r.status === 201).length, c.filter((r) => r.status === 200 && r.body.replayed).length, await w.count('zoho_invoices', `zoho_invoice_id like 'ea-ss-wett2-%'`), await w.count('finance_transactions')], [1, 5, 1, 3]);
});

T('Abbruch in der Datenbank: scheitert die Rechnung mitten im Schritt, bleibt nichts halb gespeichert; die bezahlte erste Rate bleibt gehalten und wird später genau einmal gebucht', async (w) => {
  // Fehler mitten im Schritt: die nächste Nummer des eigenen Kreises ist (künstlich) schon vergeben → die Vergabe scheitert nach dem Anlegen der Rechnung.
  await w.sql`insert into zoho_invoices (source_system, zoho_invoice_id, invoice_number, legal_invoice_number, invoice_date, currency, total, balance, status) values ('mm_internal', 'sperre-1', 'X-SPERRE', 'MMTEST-2027-01-0001', '2027-01-01', 'EUR', 1, 1, 'draft')`;
  const { res } = await onboard(w, 'abbruch', 'booking', 'direct', '2027-01-15');
  assertEquals([res.status, res.body.invoice.status], [201, 'pending']);
  assertEquals([await w.count('zoho_invoices', `zoho_invoice_id <> 'sperre-1'`), await w.count('finance_transactions'), await w.count('integration_logs', `${SS} and event = 'period'`), await w.count('integration_logs', `${SS} and event = 'parked_payment'`),
    await w.count('finance_audit_trail', `entity_table = 'zoho_invoices'`), w.sent.mails.length, Number((await w.one(`select last_value from invoice_number_ranges where period = 'MMTEST-2027-01'`)).last_value)], [0, 0, 0, 1, 0, 0, 0]);
  const failed = await run(w, '2027-01-16');
  assertEquals([failed.items[0].result, await w.count('zoho_invoices', `zoho_invoice_id <> 'sperre-1'`)], ['error', 0]);
  await w.sql`delete from zoho_invoices where zoho_invoice_id = 'sperre-1'`;
  for (let i = 0; i < 2; i++) await run(w, '2027-01-17');
  const inv = await invoice(w, 'abbruch', '2027-01-15');
  assertEquals([inv.status, inv.balance, inv.paid, await w.count('zoho_invoices'), await w.count('finance_transactions'), await w.count('integration_logs', `${SS} and event = 'parked_payment'`), w.sent.mails.length], ['paid', 0, '2027-01-15', 1, 1, 0, 1]);
  // Lückenlos: der gescheiterte Versuch hat keine Nummer verbraucht.
  assertEquals(inv.invoice_number, 'RE-MMTEST-2027-01-0001');
});

T('Kartenbestätigung (requires_action): sicherer, befristeter Link nur auf der eAnamnese-Origin; genau eine Mail an den bestätigten Kunden; kein neuer Einzug; Link wird nicht gespeichert', async (w) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()), start = addDays(today, -40), p2 = addMonths(start, 1), order = 'sca', tariff = 'booking';
  const { party: bp } = await onboard(w, order, tariff, 'direct', start);
  await run(w, p2);
  w.clock.today = today; w.clock.now = Date.now();
  const token = 'Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-testlink', url = `${EA_ORIGIN}/pay/confirm/${token}`;
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const ask = (tag: string, action: unknown, over: Record<string, unknown> = {}) => pay(w, order, tariff, 'direct', start, 1, 'requires_action', { event_id: `evt-sca-${tag}`, occurred_at: iso(w.clock.now - 60_000), action, ...over });
  for (const [tag, action] of [['fremd', { url: `https://example.invalid/pay/confirm/${token}`, expires_at: iso(w.clock.now + 3_600_000) }], ['kurz', { url: `${EA_ORIGIN}/pay/confirm/123`, expires_at: iso(w.clock.now + 3_600_000) }],
    ['abgelaufen', { url, expires_at: iso(w.clock.now - 1000) }], ['zu-lang', { url, expires_at: iso(w.clock.now + 8 * 86_400_000) }], ['zugangsdaten', { url: url.replace('https://', 'https://u:p@'), expires_at: iso(w.clock.now + 3_600_000) }]] as const) {
    const res = await ask(tag, action);
    assertEquals([res.status, res.body.error.code, res.body.error.fields], [400, 'INVALID_INPUT', ['action']], tag);
  }
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'failed', { event_id: 'evt-sca-falsch', action: { url, expires_at: iso(w.clock.now + 3_600_000) } })).status, 400);
  const mailsBefore = w.sent.mails.length;
  const res = await ask('ok', { url, expires_at: iso(w.clock.now + 24 * 3_600_000) });
  assertEquals([res.status, res.body.outcome, res.body.action], [200, 'recorded', { delivery: 'sent' }]);
  const m = w.sent.mails.at(-1)!;
  assertEquals([w.sent.mails.length, m.to, m.text.includes(url), m.attachments, /Überweisung ist nicht erforderlich/.test(m.text) && !/überweisen Sie/.test(m.text), (await w.period(order, p2))!.payment], [mailsBefore + 1, bp.invoice_email, true, undefined, true, 'requires_action']);
  // Wiederholung desselben Ereignisses und ein weiteres Ereignis mit demselben Link: keine zweite Mail.
  assertEquals((await ask('ok', { url, expires_at: iso(w.clock.now + 24 * 3_600_000) })).body.replayed, true);
  const second = await ask('ok2', { url, expires_at: iso(w.clock.now + 24 * 3_600_000) }, { occurred_at: iso(w.clock.now - 30_000) });
  assertEquals([second.body.action.delivery, w.sent.mails.length], ['already', mailsBefore + 1]);
  // Der Link selbst steht in keiner Tabelle; kein neuer Einzug, keine neue Zahlungsanforderung, keine Mahnung, keine Sperre.
  assertEquals([await w.count('integration_logs', `payload::text like '%${token}%'`), await w.count('email_send_log', `coalesce(metadata::text, '') || coalesce(subject, '') like '%${token}%'`),
    await w.count('email_send_log', `template = 'eanamnese-selfservice-action' and status = 'sent'`)], [0, 0, 1]);
  for (let i = 0; i < 3; i++) await selfserviceRun(w.prod, today, false);
  assertEquals([w.sent.collections.length, await w.count('finance_reminder_items'), (await w.one(`select payload->>'status' as s from integration_logs where ${SS} and event = 'contract'`)).s, (await invoice(w, order, p2)).handed_over_to], [1, 0, 'active', 'karteneinzug']);
  // Bestätigt der Kunde, bucht das spätere Zahlungsergebnis genau einmal.
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded', { occurred_at: iso(w.clock.now) })).body.outcome, 'booked');
  assertEquals([await w.count('finance_transactions'), (await invoice(w, order, p2)).balance], [2, 0]);
});

T('Unklarer Ausgang: gehalten und in der manuellen Prüfung – keine erneute Abbuchung, keine Mahnung, keine Kontosperre; erneute Anforderung nur nach Entscheidung (Super Admin) mit derselben Kennung', async (w) => {
  const start = '2027-01-15', tariff = 'booking';
  await onboard(w, 'unk', tariff, 'direct', start);
  await run(w, '2027-02-15');
  const res = await pay(w, 'unk', tariff, 'direct', start, 1, 'uncertain', { payment_intent_id: null });
  assertEquals([res.status, res.body.outcome, res.body.reason, (await w.period('unk', '2027-02-15'))!.payment], [200, 'recorded', 'hold', 'hold']);
  for (const d of ['2027-02-16', '2027-02-17', '2027-03-01']) await run(w, d);
  const review = await w.one(`select status, payload from integration_logs where ${SS} and event = 'review' and external_id = 'pay:unk:2027-02-15'`);
  assertEquals([w.sent.collections.length, review.status, review.payload.reason, await w.count('finance_transactions'), (await invoice(w, 'unk', '2027-02-15')).handed_over_to,
    (await w.one(`select payload->>'status' as s from integration_logs where ${SS} and event = 'contract'`)).s, await w.count('finance_reminder_items')], [1, 'open', 'PAYMENT_OUTCOME_UNCERTAIN', 1, 'karteneinzug', 'active', 0]);
  await w.user(SUPER).rpc('ea_ss_review_decide', { p_review_id: 'pay:unk:2027-02-15', p_decision: 'close', p_customer_id: null, p_note: 'Bei Stripe abgestimmt: Zahlung eingegangen' });
  assertEquals([(await pay(w, 'unk', tariff, 'direct', start, 1, 'succeeded')).body.outcome, await w.count('finance_transactions')], ['booked', 2]);

  // Zahlungsanforderung ohne Antwort; eAnamnese kennt sie beim lesenden Abgleich nicht → gehalten statt blind erneut gesendet.
  await onboard(w, 'anf', tariff, 'direct', start);
  w.behaviour.collection = 'timeout'; w.behaviour.status = 'error';
  await run(w, '2027-02-15');
  await run(w, '2027-02-16');
  assertEquals([(await w.period('anf', '2027-02-15'))!.collection, w.sent.collections.filter((c) => c.order_id === 'anf').length], ['uncertain', 1]);
  w.behaviour.status = 'unknown'; w.behaviour.collection = 'accepted';
  for (const d of ['2027-02-17', '2027-02-18']) await run(w, d);
  assertEquals([(await w.period('anf', '2027-02-15'))!.collection, w.sent.collections.filter((c) => c.order_id === 'anf').length,
    (await w.one(`select payload->>'reason' as r from integration_logs where ${SS} and event = 'review' and external_id = 'pay:anf:2027-02-15'`)).r], ['hold', 1, 'COLLECTION_OUTCOME_UNCERTAIN']);
  await assertRejects(() => w.user(ADMIN).rpc('ea_ss_review_decide', { p_review_id: 'pay:anf:2027-02-15', p_decision: 'retry_collection', p_customer_id: null, p_note: 'Bei Stripe kein Einzug vorhanden' }), Error, 'Super Admin');
  await w.user(SUPER).rpc('ea_ss_review_decide', { p_review_id: 'pay:anf:2027-02-15', p_decision: 'retry_collection', p_customer_id: null, p_note: 'Bei Stripe geprüft: kein Einzug vorhanden' });
  await run(w, '2027-02-19');
  const mine = w.sent.collections.filter((c) => c.order_id === 'anf');
  assertEquals([mine.length, new Set(mine.map((c) => c.collection_id)).size, (await w.period('anf', '2027-02-15'))!.collection], [2, 1, 'accepted']);
});

T('B2 Ausschluss: offene Kartenrechnung erscheint weder in überfälligen Posten noch in ALIX COLLECT; Mahn-, Mahnprotokoll- und SEPA-Einträge werden abgewiesen; Freigabe nur Super Admin; andere Rechnungen unberührt', async (w) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()), start = addDays(today, -75), p2 = addMonths(start, 1), tariff = 'booking';
  const { number } = await onboard(w, 'b2', tariff, 'direct', start);
  await run(w, p2);
  assertEquals((await pay(w, 'b2', tariff, 'direct', start, 1, 'failed')).body.outcome, 'recorded');
  const inv = await invoice(w, 'b2', p2);
  assertEquals([inv.balance, inv.status, inv.handed_over_to, inv.due < today], [22.55, 'sent', 'karteneinzug', true]);
  // Vergleichsrechnung desselben Kunden ohne Kartensperre: wird ganz normal als überfällig geführt.
  await w.sql`insert into zoho_invoices (source_system, zoho_invoice_id, invoice_number, customer_id, customer_name, invoice_date, due_date, currency, total, balance, status)
    values ('internal', 'ctl-1', 'RE-CTL-1', ${number}, 'Studio b2 (Test) GmbH', current_date - 30, current_date - 10, 'EUR', 50, 50, 'sent')`;
  const overdue = async () => (await w.sql`select invoice_number from finance_overdue_items() order by 1`).map((r) => r.invoice_number);
  const collect = async () => { await w.sql`select collect_sync_customer(${number})`; return await w.sql`select open_amount::float8 as open, (select count(*)::int from collect_case_items i where i.case_id = c.id) as items from collect_cases c where customer_key = ${number}`; };
  assertEquals([await overdue(), (await collect()).map((c) => [c.open, c.items])], [['RE-CTL-1'], [[50, 1]]]);
  for (const day of [addDays(p2, 1), today]) await run(w, day);
  // Auch die inzwischen fällige Folgerechnung trägt die Kartensperre; zum gescheiterten Vertragsmonat gibt es keine zweite Zahlungsanforderung.
  assertEquals([w.sent.collections.filter((c) => c.period_start === p2).length, await w.count('zoho_invoices', `handed_over_to = 'karteneinzug'`) >= 1, await overdue()], [1, true, ['RE-CTL-1']]);
  // Zweite Sicherung auf Tabellenebene.
  const rid = crypto.randomUUID();
  await assertRejects(() => w.sql`insert into finance_reminder_items (reminder_id, invoice_number, amount) values (${rid}, ${inv.invoice_number}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  await assertRejects(() => w.sql`insert into op_light_dunning_log (invoice_id, invoice_number, recipient_email, level) values (${inv.id}, ${inv.invoice_number}, 'x@x.example', 1)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  await assertRejects(() => w.sql`insert into finance_sepa_run_items (run_id, mandate_id, customer_id, reference, amount) values (${rid}, ${rid}, ${rid}, ${inv.invoice_number}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  // Der tägliche Finanzabgleich führt jede Rechnung als Buchung „Rechnung“ (zoho:invoice:<quelle>:<kennung>); auch darüber gelangt die Kartenrechnung in keinen SEPA-Lauf und keine Mahnung.
  const ref = `zoho:invoice:mm_internal:ea-ss-b2-${p2}`;
  const tx = (await w.one(`insert into finance_transactions (amount, reference, transaction_type) values (22.55, $1, 'Rechnung') returning id`, [ref])).id;
  await assertRejects(() => w.sql`insert into finance_sepa_run_items (run_id, mandate_id, customer_id, reference, amount) values (${rid}, ${rid}, ${rid}, ${ref}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  await assertRejects(() => w.sql`insert into finance_sepa_run_items (run_id, mandate_id, customer_id, transaction_id, amount) values (${rid}, ${rid}, ${rid}, ${tx}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  await assertRejects(() => w.sql`insert into finance_reminder_items (reminder_id, transaction_id, amount) values (${rid}, ${tx}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  await w.sql`insert into finance_reminder_items (reminder_id, invoice_number, amount) values (${rid}, 'RE-CTL-1', 50)`;
  await w.sql`insert into finance_sepa_run_items (run_id, mandate_id, customer_id, reference, amount) values (${rid}, ${rid}, ${rid}, 'RE-CTL-1', 50)`;
  // Die Sperre lässt sich nicht nebenbei lösen oder auf fremde Rechnungen setzen.
  await assertRejects(() => w.sql`update zoho_invoices set handed_over_to = null, handed_over_at = null where id = ${inv.id}`, Error, 'Kartensperre');
  await assertRejects(() => w.sql`update zoho_invoices set handed_over_to = 'inkasso' where id = ${inv.id}`, Error, 'Kartensperre');
  await assertRejects(() => w.sql`update zoho_invoices set handed_over_to = 'karteneinzug', handed_over_at = current_date where zoho_invoice_id = 'ctl-1'`, Error, 'Kartensperre');
  await assertRejects(() => w.user(ADMIN).rpc('ea_ss_release_hold', { p_invoice_id: inv.id, p_note: 'Bitte ins Mahnwesen' }), Error, 'Super Admin');
  // Ausdrückliche Freigabe: erst danach gilt die Rechnung im regulären Mahnwesen.
  // Medi Metropole GmbH: kein eigener Mahnweg eingerichtet → auch Super Admin kann die Rechnung nicht in das bestehende (Alix-)Mahnwesen geben.
  await assertRejects(() => w.user(SUPER).rpc('ea_ss_release_hold', { p_invoice_id: inv.id, p_note: 'Kartenzahlung endgültig gescheitert, Freigabe ins Mahnwesen' }), Error, 'kein Mahnweg');
  assertEquals([await overdue(), (await collect()).map((c) => [c.open, c.items]), await w.count('finance_audit_trail', `action = 'release_hold'`), (await invoice(w, 'b2', p2)).handed_over_to], [['RE-CTL-1'], [[50, 1]], 0, 'karteneinzug']);
  await assertRejects(() => w.sql`insert into finance_sepa_run_items (run_id, mandate_id, customer_id, transaction_id, reference, amount) values (${rid}, ${rid}, ${rid}, ${tx}, ${ref}, 22.55)`, Error, 'EA_SS_CARD_COLLECTION_HOLD');
  // Die bestehende Abgabe an Inkasso funktioniert für andere Rechnungen unverändert.
  await w.sql`update zoho_invoices set handed_over_to = 'inkasso', handed_over_at = current_date where zoho_invoice_id = 'ctl-1'`;
  assertEquals(await overdue(), []);
});

T('B2/B5 Kanaltrennung zum bestehenden Kalendermonatslauf in beide Richtungen; bestehende Bindungen bleiben unverändert', async (w) => {
  await w.seedCustomer({ number: 'KD-LEG', company: 'Bestandslauf (Test) GmbH', email: 'rechnung@leg.example', zip: '40001', street: 'Legweg 1' });
  await w.sql`insert into integration_logs (source, event, external_id, payload) values ('eanamnese:production', 'binding', 'studio-leg', '{"customer_number":"KD-LEG"}')`;
  const legacy = () => w.one(`select md5(string_agg(l::text, '|' order by l.id)) as h from integration_logs l where source = 'eanamnese:production'`).then((r) => r.h);
  const before = await legacy();
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-leg', studioParty('leg-neu')))).body.reason, 'LEGACY_CONTRACT_EXISTS');
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-anders', party({ company_name: 'Bestandslauf (Test) GmbH', invoice_email: 'rechnung@leg.example', postal_code: '40001', street: 'Legweg 1', alixwork_customer_number: 'KD-LEG' })))).body.reason, null);
  // (Kundennummern der Medi Metropole GmbH sind ein eigener Namensraum: zwischen den Gesellschaften zählt nur die Studio-Kennung.)
  const ev = contractEvent('leg', 'booking', 'direct', '2027-01-15'); ev.studio_id = 'studio-leg';
  const res = await w.send('/contracts', ev as never);
  assertEquals([res.status, res.body.error.code, await w.count('integration_logs', `${SS} and event in ('contract', 'parked_payment', 'payment_intent')`), await legacy()], [409, 'LEGACY_CONTRACT_EXISTS', 0, before]);
  // Gegenrichtung: ein Studio bzw. Kunde mit laufendem Selfservice-Vertrag kann im Bestand nicht gebunden werden.
  const { number } = await onboard(w, 'neu', 'booking', 'direct', '2027-01-15');
  const bind = (studio: string, customer: string) => w.sql`insert into integration_logs (source, event, external_id, payload) values ('eanamnese:production', 'binding', ${studio}, ${w.sql.json({ customer_number: customer })})`;
  await assertRejects(() => bind('studio-neu', 'KD-X'), Error, 'EA_SELFSERVICE_CONTRACT_EXISTS');
  await bind('studio-ganz-anders', number);
  await bind('studio-frei', 'KD-FREI');
  // Bindet der Bestand trotzdem (vor Einführung des Schutzes entstandene Bindung), stoppt die Rechnungserstellung des Selfservice-Kanals.
  await w.sql`alter table integration_logs disable trigger trg_ea_ss_legacy_binding_guard`;
  await bind('studio-neu', 'KD-X');
  const r = await run(w, '2027-02-15');
  assertEquals([r.items.find((i) => i.order_id === 'neu')!.reason, await w.count('zoho_invoices')], ['LEGACY_CONTRACT_EXISTS', 1]);
});

T('Zeilenschutz und Rechte: Selfservice-Zustand ist für Mitarbeiter ohne Adminrolle unsichtbar, für niemanden schreibbar; Dienstfunktionen sind für angemeldete und anonyme Aufrufer gesperrt', async (w) => {
  await onboard(w, 'rls', 'booking', 'direct', '2027-01-15');
  const q = `select count(*)::int as n from integration_logs where source like 'eanamnese:selfservice%'`;
  assertEquals([(await w.user(STAFF).query<{ n: number }>(q))[0].n, (await w.anon<{ n: number }>(q))[0].n, (await w.user(ADMIN).query<{ n: number }>(q))[0].n > 5], [0, 0, true]);
  const changed = (uid: string, stmt: string) => w.user(uid).query<{ n: number }>(`with x as (${stmt} returning 1) select count(*)::int as n from x`).then((r) => r[0].n);
  for (const uid of [STAFF, ADMIN, SUPER]) {
    assertEquals([await changed(uid, `delete from integration_logs where source like 'eanamnese:selfservice%'`), await changed(uid, `update integration_logs set payload = '{}' where source like 'eanamnese:selfservice%'`)], [0, 0], uid);
    await assertRejects(() => w.user(uid).query(`insert into integration_logs (source, event, external_id, payload) values ('eanamnese:selfservice', 'customer_link', 'studio-x', '{}')`), Error, 'row-level security');
  }
  assertEquals(await w.count('integration_logs', `${SS} and event = 'contract' and payload->>'order_id' = 'rls'`), 1);
  // Der Schalter des Kanals: kein angemeldeter Benutzer kann ihn anlegen, ändern oder löschen; andere Einstellungen bleiben für Admins schreibbar.
  const before = (await w.one(`select value from app_settings where key = 'eanamnese_selfservice'`)).value;
  for (const uid of [STAFF, ADMIN, SUPER]) {
    assertEquals([await changed(uid, `update app_settings set value = '{"enabled":false}' where key = 'eanamnese_selfservice'`), await changed(uid, `delete from app_settings where key = 'eanamnese_selfservice'`),
      await changed(uid, `update app_settings set key = 'eanamnese_selfservice' where key = 'anderes'`).catch(() => 0)], [0, 0, 0], uid);
  }
  await w.sql`delete from app_settings where key = 'eanamnese_selfservice'`;
  for (const uid of [ADMIN, SUPER]) await assertRejects(() => w.user(uid).query(`insert into app_settings (key, value) values ('eanamnese_selfservice', '{"enabled":true,"collection_enabled":true}')`), Error, 'row-level security');
  await w.sql`insert into app_settings (key, value) values ('eanamnese_selfservice', ${before})`;
  assertEquals([(await w.user(STAFF).query<{ n: number }>(`select count(*)::int as n from app_settings where key = 'eanamnese_selfservice'`))[0].n, await changed(ADMIN, `insert into app_settings (key, value) values ('anderes', '1')`), await changed(ADMIN, `update app_settings set value = '2' where key = 'anderes'`)], [0, 1, 1]);
  const serviceOnly = ['ea_ss_settings()', `ea_ss_state('rls', false)`, `ea_ss_issue('rls', '2027-02-15', '2027-02-15', 2255, false)`, `ea_ss_contract_ids(0, 10, false)`, `ea_ss_document('x', false)`,
    `ea_ss_resolve_customer('e', 's', '{}', '{}', false, 'MM')`, `ea_ss_collection('rls', '2027-01-15', 'reserve', null, false)`, `ea_ss_nonce('k', 'n', false)`,
    `ea_ss_create_customer('{}', 's', false, 'x', 'MM')`, `ea_ss_mm_invoice_number(gen_random_uuid(), 'MMTEST-2027-01')`, `ea_ss_issuer('MM', false)`, `ea_ss_candidates(false, 'MM')`, `ea_ss_book(gen_random_uuid(), 'pi_x', 1, now(), 'rls')`, `ea_ss_review_open('eanamnese:selfservice', 'x', 'customer', 'X', '{}')`, `ea_ss_marker_set('eanamnese:selfservice', 'x', '{}')`,
    `ea_ss_record_payment('e', 'h', 'rls', '2027-02-15', '2027-03-15', 'pi_abcdefgh', 'succeeded', 2255, 'EUR', now(), null, null, null, null, false)`];
  for (const call of serviceOnly) {
    await assertRejects(() => w.user(SUPER).query(`select public.${call}`), Error, 'permission denied', call);
    await assertRejects(() => w.anon(`select public.${call}`), Error, 'permission denied', call);
  }
  // Selbst mit Ausführungsrecht (z. B. versehentliche Rechtevergabe) verweigert die Funktion jeden Aufruf außerhalb des Dienstkontos.
  await w.sql`grant execute on function ea_ss_state(text, boolean) to authenticated`;
  await assertRejects(() => w.user(SUPER).query(`select public.ea_ss_state('rls', false)`), Error, 'service only');
  await assertRejects(() => w.anon(`select public.ea_ss_review_decide('x', 'reject', null, 'Begründung')`), Error, 'permission denied');
});

T('Sandbox-Schlüssel: vollständiger Ablauf als Simulation – kein Kunde, keine Rechnung, keine Buchung, keine Mail, kein Nummernkreis; echte Umgebung sieht nichts davon', async (w) => {
  const p = studioParty('sbx');
  at(w, '2027-01-15');
  const pre = await w.send('/preflights', preflightBody(w, 'studio-sbx', p), { key: 'ss-in-sandbox-v1' });
  assertEquals([pre.body.payment_release, pre.body.customer_created], ['allowed', true]);
  assertMatch(pre.body.alixwork_customer_number, /^SBX-MM-KD-\d{5}$/);
  const ev = contractEvent('sbx', 'booking-anamnesis', 'direct', '2027-01-15'); ev.billing_party = { ...p, alixwork_customer_number: pre.body.alixwork_customer_number };
  const res = await w.send('/contracts', ev as never, { key: 'ss-in-sandbox-v1' });
  assertEquals([res.status, res.body.invoice.status, res.body.invoice.payment], [201, 'issued', 'paid']);
  assertMatch(res.body.invoice.number, /^SBX-MM-RE-\d{5}$/);
  at(w, '2027-02-15');
  await selfserviceRun(w.sandbox, '2027-02-15', false);
  assertEquals((await w.send('/payments', paymentEvent('sbx', 'booking-anamnesis', 'direct', '2027-01-15', 1, 'succeeded') as never, { key: 'ss-in-sandbox-v1' })).body.outcome, 'booked');
  const status = await w.send('/contracts/sbx', null, { key: 'ss-in-sandbox-v1' });
  assertEquals([status.status, status.body.periods.map((x: any) => [x.payment, x.gross_minor])], [200, [['paid', 3386], ['paid', 3386]]]);
  assertEquals([await w.count('customers'), await w.count('zoho_invoices'), await w.count('finance_transactions'), await w.count('email_send_log'), await w.count('invoice_number_ranges', 'last_value > 0'), await w.count('invoice_number_audit'),
    Number((await w.one(`select current_value from number_ranges where code = 'case'`)).current_value), await w.count('integration_logs', SS), w.sent.mails.length, w.sent.collections.length], [0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assertEquals((await w.send('/contracts/sbx', null)).status, 404);
});

T('HTTP-Schicht: Signatur, Wiederholungsschutz, Laufzeitpfad, verbotene Felder, Stand, Kündigung', async (w) => {
  const p = studioParty('http');
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-http', p), { tamper: true })).status, 401);
  const nonce = crypto.randomUUID(), body = preflightBody(w, 'studio-http', p);
  assertEquals([(await w.send('/preflights', body, { nonce, runtimePath: true })).status, (await w.send('/preflights', body, { nonce })).body.error.code], [200, 'REPLAY_REJECTED']);
  assertEquals((await w.send('/preflights', { ...preflightBody(w, 'studio-http', p), key: 'ss-out-production-v1' } as never, { key: 'ss-out-production-v1' })).status, 401);
  assertEquals((await w.send('/preflights', { ...preflightBody(w, 'studio-http', p), patient_name: 'x' } as never)).body.error.code, 'FORBIDDEN_DATA');
  assertEquals((await w.send('/preflights', { ...preflightBody(w, 'studio-http', p), unbekannt: 1 } as never)).body.error.code, 'INVALID_INPUT');
  const { number } = await onboard(w, 'http', 'booking', 'direct', '2027-01-15', p);
  const status = await w.send('/contracts/http', null);
  assertEquals([status.body.contract.customer_match, status.body.contract.alixwork_customer_number, status.body.periods.length, status.body.periods[0].invoice_number, status.body.periods[0].payment], ['matched', number, 1, 'RE-MMTEST-2027-01-0001', 'paid']);
  const cancel = { version: VERSION, event_type: 'contract.cancelled', event_id: 'evt-cancel-http', order_id: 'http', end_date: '2028-01-15', received_on: '2027-10-14' };
  assertEquals([(await w.send('/cancellations', cancel)).body.contract, (await w.send('/cancellations', cancel)).body.replayed, (await w.send('/cancellations', { ...cancel, event_id: 'evt-cancel-2', received_on: '2027-10-15' })).status], [{ status: 'cancelled', end_date: '2028-01-15' }, true, 422]);
  await run(w, '2028-01-15');
  assertEquals((await w.one(`select max(invoice_date)::text as d from zoho_invoices`)).d < '2028-01-15', true);
});
