// ECHTE DATENBANK (lokal, Wegwerf) – Nachtrag gemeinsame QA: gespeicherter Stand der Vorabprüfung (GET), Vormonatsregel, manuelle Einzugssperre,
// Rückstau als Prüffall, ein Zahlungslink je Zahlung, Feldname customer_action. Attrappen nur für Außenwirkungen; keine Live-Daten, kein Stripe, keine echte Mail.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { selfserviceRun } from '../../src/core.ts';
import { addDays, addMonths, type Mode } from '../../src/schedule.ts';
import { VERSION, type BillingParty } from '../../src/wire.ts';
import { contractEvent, noon, paymentEvent } from '../helpers.ts';
import { ADMIN, EA_ORIGIN, party, pgWorld, preflightBody, proof, STAFF, SUPER, type PgWorld } from './pg_world.ts';

const SS = `source = 'eanamnese:selfservice'`;
const at = (w: PgWorld, day: string) => { w.clock.today = day; w.clock.now = Date.parse(noon(day)); };
let n = 500;
const studioParty = (tag: string, over: Partial<BillingParty> = {}) => party({ company_name: `QA ${tag} (Test) GmbH`, street: `QA-Weg ${++n}`, postal_code: String(20000 + n), invoice_email: `rechnung@qa-${tag}.example`, ...over });
const run = (w: PgWorld, day: string) => { at(w, day); return selfserviceRun(w.prod, day, false); };
async function onboard(w: PgWorld, order: string, tariff: string, mode: Mode, start: string, p = studioParty(order)) {
  at(w, start);
  const pre = await w.send('/preflights', preflightBody(w, `studio-${order}`, p, undefined, tariff, mode));
  assertEquals(pre.body.payment_release, 'allowed', JSON.stringify(pre.body));
  const ev = contractEvent(order, tariff, mode, start);
  ev.billing_party = { ...p, alixwork_customer_number: pre.body.alixwork_customer_number };
  const res = await w.send('/contracts', ev as never);
  assertEquals(res.status, 201, JSON.stringify(res.body));
  return { pre, res, party: ev.billing_party };
}
const pay = (w: PgWorld, order: string, tariff: string, mode: Mode, start: string, k: number, result: Parameters<typeof paymentEvent>[5], over: Record<string, unknown> = {}) =>
  w.send('/payments', paymentEvent(order, tariff, mode, start, k, result, over as never) as never);
const counts = async (w: PgWorld) => [await w.count('customers'), await w.count('zoho_invoices'), await w.count('finance_transactions'), await w.count('email_send_log'),
  await w.count('integration_logs', `${SS} and event in ('customer_link', 'review', 'contract', 'period', 'preflight')`), Number((await w.one(`select coalesce(sum(last_value), 0)::int as v from invoice_number_ranges`)).v)];
const each = async <T>(make: () => Promise<T>, body: (w: T & { close(): Promise<void> }) => Promise<void>) => { const w = await make() as T & { close(): Promise<void> }; try { await body(w); } finally { await w.close(); } };
const T = (name: string, body: (w: PgWorld) => Promise<void>) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: () => each(() => pgWorld(), body) });
const decide = (w: PgWorld, uid: string, id: string, decision: string, customer: string | null, note: string | null) => w.user(uid).rpc('ea_ss_review_decide', { p_review_id: id, p_decision: decision, p_customer_id: customer, p_note: note });

T('Vorabprüfung Antwortfelder und gespeicherter Stand (GET): preflight_id = event_id, verification serverseitig, rein lesend, leere oder fehlende Idempotenz-Zeile, unbekannt = 404', async (w) => {
  const p = studioParty('pf'), body = preflightBody(w, 'studio-pf', p);
  const post = await w.send('/preflights', body);
  assertEquals([post.status, post.body.payment_release, post.body.preflight_id, post.body.event_id, post.body.studio_id, post.body.verification, post.body.customer_created, post.body.review_id],
    [200, 'allowed', body.event_id, body.event_id, 'studio-pf', { email: 'verified', company: 'verified' }, true, null]);
  const before = await counts(w);
  for (const opt of [{}, { noIdempotencyHeader: true }, { runtimePath: true }]) {
    const get = await w.send(`/preflights/${body.event_id}`, null, opt);
    assertEquals([get.status, get.body.payment_release, get.body.preflight_id, get.body.event_id, get.body.studio_id, get.body.customer_id, get.body.alixwork_customer_number, get.body.customer_created, get.body.review_id, get.body.verification, get.body.reason],
      [200, 'allowed', body.event_id, body.event_id, 'studio-pf', post.body.customer_id, post.body.alixwork_customer_number, true, null, { email: 'verified', company: 'verified' }, null], JSON.stringify(opt));
  }
  // Unbekannte Kennung, Kennung der Sandbox, manipulierte Signatur: nie eine Freigabe.
  assertEquals([(await w.send(`/preflights/${crypto.randomUUID()}`, null)).status, (await w.send(`/preflights/${body.event_id}`, null, { key: 'ss-in-sandbox-v1' })).status, (await w.send(`/preflights/${body.event_id}`, null, { tamper: true })).status], [404, 404, 401]);
  // Dieselbe Kennung für ein anderes Studio: Konflikt, nichts wird angelegt.
  const other = await w.send('/preflights', { ...preflightBody(w, 'studio-pf-fremd', studioParty('pf-fremd')), event_id: body.event_id });
  assertEquals([other.status, other.body.error.code], [409, 'IDEMPOTENCY_CONFLICT']);
  assertEquals(await counts(w), before);
  // Älter als 24 h: der gespeicherte Stand gibt keine Zahlung mehr frei (neue Vorabprüfung nötig).
  await w.sql`update integration_logs set payload = payload || jsonb_build_object('evaluated_at', now() - interval '25 hours') where source = 'eanamnese:selfservice' and event = 'preflight' and external_id = ${body.event_id}`;
  const old = await w.send(`/preflights/${body.event_id}`, null);
  assertEquals([old.body.payment_release, old.body.reason, old.body.customer_id, old.body.alixwork_customer_number], ['blocked', 'PREFLIGHT_EXPIRED', null, null]);
  assertEquals(await counts(w), before);
});

T('Gespeicherter Stand bei Prüffall: blocked bis zur Entscheidung (Super Admin), danach allowed ohne zweite Anlage; abgelehnt bleibt blocked; fehlender Firmennachweis nur über die Prüfliste', async (w) => {
  const idA = await w.seedCustomer({ number: 'KD-QA-A', company: 'Omega Kosmetik (Test) GmbH', email: 'kontakt@omega.example', zip: '31001', street: 'Omegaweg 1' });
  // 1) ähnliche Firma → Prüffall; GET bleibt blocked und legt nichts an.
  const p1 = studioParty('dup', { company_name: 'Omega Kosmetik (Test)' }), b1 = preflightBody(w, 'studio-dup', p1);
  const post = await w.send('/preflights', b1);
  assertEquals([post.body.payment_release, post.body.reason, post.body.review_id, post.body.customer_id, post.body.preflight_id], ['blocked', 'DUPLICATE_SUSPECTED', 'cust:MM|studio-dup', null, b1.event_id]);
  const before = await counts(w);
  const g1 = await w.send(`/preflights/${b1.event_id}`, null);
  assertEquals([g1.body.payment_release, g1.body.reason, g1.body.review_id, g1.body.customer_id, g1.body.alixwork_customer_number], ['blocked', 'DUPLICATE_SUSPECTED', 'cust:MM|studio-dup', null, null]);
  assertEquals(await counts(w), before);
  await decide(w, SUPER, 'cust:MM|studio-dup', 'link_existing', idA, 'Geprüft: derselbe Kunde (QA)');
  const g2 = await w.send(`/preflights/${b1.event_id}`, null);
  assertEquals([g2.body.payment_release, g2.body.customer_id, g2.body.alixwork_customer_number, g2.body.customer_created, g2.body.review_id, await w.count('customers')], ['allowed', idA, 'KD-QA-A', false, null, 1]);
  // Zuordnung besteht, aber eine neue Vorabprüfung nennt eine fremde Kundennummer bzw. Ausland: POST blocked – und der GET dieser Kennung ebenso.
  for (const [over, reason] of [[{ alixwork_customer_number: 'KD-FREMD-1' }, 'CUSTOMER_DATA_CONFLICT'], [{ country: 'AT' }, 'TAX_REVIEW_REQUIRED']] as const) {
    const b = preflightBody(w, 'studio-dup', { ...p1, ...over });
    assertEquals((await w.send('/preflights', b)).body.reason, reason);
    const g = await w.send(`/preflights/${b.event_id}`, null);
    assertEquals([g.body.payment_release, g.body.reason, g.body.customer_id], ['blocked', reason, null]);
  }
  // 2) Firmennachweis nicht belegt (USt-IdNr.-Dienst nicht erreichbar) → Prüffall; weder POST noch GET geben frei, bis Super Admin entscheidet.
  w.behaviour.vat = 'unavailable';
  const p2 = studioParty('vat', { vat_id: 'DE999999999' }), b2 = preflightBody(w, 'studio-vat', p2);
  const blocked = await w.send('/preflights', b2);
  assertEquals([blocked.body.payment_release, blocked.body.reason, blocked.body.verification, await w.count('customers')], ['blocked', 'COMPANY_NOT_VERIFIED', { email: 'verified', company: 'unavailable' }, 1]);
  assertEquals((await w.send(`/preflights/${b2.event_id}`, null)).body.payment_release, 'blocked');
  await assertRejects(() => decide(w, ADMIN, 'cust:MM|studio-vat', 'create_new', null, 'Handelsregister geprüft (QA)'), Error, 'Super Admin vorbehalten');
  await decide(w, SUPER, 'cust:MM|studio-vat', 'create_new', null, 'Handelsregister geprüft (QA)');
  const g3 = await w.send(`/preflights/${b2.event_id}`, null);
  assertEquals([g3.body.payment_release, typeof g3.body.alixwork_customer_number, await w.count('customers')], ['allowed', 'string', 2]);
  const again = await w.send('/preflights', preflightBody(w, 'studio-vat', p2));
  assertEquals([again.body.payment_release, again.body.alixwork_customer_number, again.body.customer_created, await w.count('customers')], ['allowed', g3.body.alixwork_customer_number, false, 2]);
  // Geänderte Firmendaten nach der Entscheidung: wieder blocked.
  assertEquals((await w.send('/preflights', preflightBody(w, 'studio-vat', { ...p2, company_name: 'Ganz andere Firma (Test) GmbH' }))).body.reason, 'CUSTOMER_DATA_CONFLICT');
  // 3) abgelehnter Prüffall bleibt blocked.
  const p3 = studioParty('nein', { company_name: 'Omega Kosmetik (Test) GmbH Süd' }), b3 = preflightBody(w, 'studio-nein', p3);
  await w.send('/preflights', b3);
  await decide(w, SUPER, 'cust:MM|studio-nein', 'reject', null, 'Keine Geschäftsbeziehung (QA)');
  const g4 = await w.send(`/preflights/${b3.event_id}`, null);
  assertEquals([g4.body.payment_release, g4.body.reason, g4.body.customer_id], ['blocked', 'REVIEW_REJECTED', null]);
  // 4) ohne Nachweise: Selbstauskunft genügt nie, auch nicht im gespeicherten Stand.
  const b4 = preflightBody(w, 'studio-ohne', studioParty('ohne'), null);
  assertEquals((await w.send('/preflights', b4)).body.reason, 'EMAIL_NOT_VERIFIED');
  const g5 = await w.send(`/preflights/${b4.event_id}`, null);
  assertEquals([g5.body.payment_release, g5.body.reason, g5.body.verification.email], ['blocked', 'EMAIL_NOT_VERIFIED', 'missing']);
});

T('Kein Folgeeinzug bei ungeklärtem Vormonat (echte Rechnungen): keine neue Rechnung, keine Nummer, keine Anforderung; Prüffall; nach Zahlung genau eine neue Rechnung', async (w) => {
  const order = 'vm', tariff = 'booking', start = '2027-01-15';
  await onboard(w, order, tariff, 'direct', start);
  const feb = await run(w, '2027-02-15');
  assertEquals([feb.created, feb.items[0].collection, w.sent.collections.length], [1, 'accepted', 1]);
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'failed')).body.outcome, 'recorded');
  const before = await counts(w);
  for (let i = 0; i < 3; i++) {
    const mar = await run(w, '2027-03-15');
    assertEquals([mar.created, mar.items[0].result, mar.items[0].reason], [0, 'blocked', 'PREDECESSOR_UNRESOLVED']);
  }
  const after = await counts(w);
  // Einzige Änderung: genau ein Prüffall zum Vertrag.
  assertEquals([after[0], after[1], after[2], after[3], after[4] - before[4], after[5], w.sent.collections.length], [before[0], before[1], before[2], before[3], 1, before[5], 1]);
  const list = await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' });
  assert(list.some((r: any) => r.id === `ctr:${order}` && r.kind === 'contract' && r.reason === 'PREDECESSOR_UNRESOLVED'));
  // Direkter Aufruf der Datenbankfunktion (am Ablauf vorbei) ist ebenso gesperrt.
  assertEquals((await w.rpc('ea_ss_issue', { p_order_id: order, p_period_start: '2027-03-15', p_today: '2027-03-15', p_expected_gross_minor: 2255, p_sandbox: false }) as any).reason, 'PREDECESSOR_UNRESOLVED');
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded', { event_id: 'evt-vm-spaet' })).body.outcome, 'booked');
  const next = await run(w, '2027-03-15');
  assertEquals([next.created, await w.count('zoho_invoices'), await w.count('finance_transactions'), w.sent.collections.length], [1, 3, 2, 2]);
  // Erstattung der bezahlten März-Rate (nach deren Zahlung): April entsteht nicht; nichts wird erstattet, storniert oder gemahnt.
  await pay(w, order, tariff, 'direct', start, 2, 'succeeded');
  assertEquals((await pay(w, order, tariff, 'direct', start, 2, 'refunded')).body.reason, 'refund_review');
  const apr = await run(w, '2027-04-15');
  assertEquals([apr.created, apr.items[0].reason, await w.count('zoho_invoices'), await w.count('finance_transactions'), await w.count('zoho_invoices', `status in ('void', 'cancelled')`), w.sent.collections.length],
    [0, 'PREDECESSOR_UNRESOLVED', 3, 3, 0, 2]);
});

T('Manuelle Einzugssperre: nur Super Admin mit Begründung und Protokoll; sperrt neue Rechnungen und Anforderungen, ändert weder Rechnungen noch Buchungen noch Kunden; Freigabe ebenso', async (w) => {
  const order = 'sp', tariff = 'booking-anamnesis', start = '2027-01-15';
  await onboard(w, order, tariff, 'direct', start);
  const hold = (uid: string, action: string, note: string | null) => w.user(uid).rpc('ea_ss_hold', { p_order_id: order, p_action: action, p_note: note });
  await assertRejects(() => hold(ADMIN, 'set', 'Rückbelastung angekündigt (QA)'), Error, 'Super Admin vorbehalten');
  await assertRejects(() => hold(STAFF, 'set', 'Rückbelastung angekündigt (QA)'), Error, 'Super Admin vorbehalten');
  await assertRejects(() => w.anon(`select public.ea_ss_hold('sp', 'set', 'anonym versucht')`), Error, 'permission denied');
  await assertRejects(() => hold(SUPER, 'set', 'x'), Error, 'Begründung');
  await assertRejects(() => hold(SUPER, 'release', 'Sperre lösen (QA)'), Error, 'nicht gesperrt');
  const inv = await w.one(`select md5(string_agg(i::text, '|' order by i.id)) as h from zoho_invoices i`), tx = await w.one(`select md5(string_agg(t::text, '|' order by t.id)) as h from finance_transactions t`), cu = await w.one(`select md5(string_agg(c::text, '|' order by c.id)) as h from customers c`);
  assertEquals((await hold(SUPER, 'set', 'Rückbelastung angekündigt (QA)')).collection_hold, true);
  await assertRejects(() => hold(SUPER, 'set', 'noch einmal sperren'), Error, 'bereits gesperrt');
  const feb = await run(w, '2027-02-15');
  assertEquals([feb.created, feb.items[0].result, feb.items[0].reason, w.sent.collections.length, await w.count('zoho_invoices')], [0, 'blocked', 'CONTRACT_HOLD', 0, 1]);
  assertEquals((await w.rpc('ea_ss_issue', { p_order_id: order, p_period_start: '2027-02-15', p_today: '2027-02-15', p_expected_gross_minor: 3386, p_sandbox: false }) as any).reason, 'CONTRACT_HOLD');
  const status = await w.send(`/contracts/${order}`, null);
  assertEquals(status.body.contract.collection_hold, true);
  assertEquals([(await w.one(`select md5(string_agg(i::text, '|' order by i.id)) as h from zoho_invoices i`)).h, (await w.one(`select md5(string_agg(t::text, '|' order by t.id)) as h from finance_transactions t`)).h, (await w.one(`select md5(string_agg(c::text, '|' order by c.id)) as h from customers c`)).h], [inv.h, tx.h, cu.h]);
  assertEquals(await w.count('finance_audit_trail', `module = 'eanamnese_selfservice' and action = 'collection_hold_set' and user_id = '${SUPER}'`), 1);
  await hold(SUPER, 'release', 'Geklärt, Einzug wieder zulässig (QA)');
  const again = await run(w, '2027-02-15');
  assertEquals([again.created, w.sent.collections.length, await w.count('finance_audit_trail', `action = 'collection_hold_release'`), (await w.send(`/contracts/${order}`, null)).body.contract.collection_hold], [1, 1, 1, false]);
  // Sperre während eine Anforderung noch nicht gesendet ist: auch die Anforderung einer vorhandenen offenen Rechnung unterbleibt.
  await pay(w, order, tariff, 'direct', start, 1, 'succeeded');
  await w.sql`update app_settings set value = '{"enabled": true, "collection_enabled": true}' where key = 'eanamnese_selfservice'`;
  await hold(SUPER, 'set', 'Kündigungsklärung (QA)');
  assertEquals(await w.rpc('ea_ss_collection', { p_order_id: order, p_period_start: '2027-02-15', p_action: 'reserve', p_state: null, p_sandbox: false }), 'blocked');
});

T('Rückstau: mehrere fehlende Vertragsmonate werden nie nachberechnet, sondern Prüffall zum Vertrag; kein Einzug', async (w) => {
  const order = 'rs', start = '2027-01-15';
  await onboard(w, order, 'anamnesis', 'direct', start);
  const before = await counts(w);
  const late = await run(w, '2027-04-15');
  const after = await counts(w);
  assertEquals([late.created, late.items[0].reason, after[1], after[2], after[5], after[4] - before[4], w.sent.collections.length], [0, 'BACKLOG_REVIEW', before[1], before[2], before[5], 1, 0]);
  const list = await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' });
  assert(list.some((r: any) => r.id === `ctr:${order}` && r.reason === 'BACKLOG_REVIEW'));
  await run(w, '2027-04-16');
  assertEquals((await counts(w))[4], after[4]);
  await decide(w, SUPER, `ctr:${order}`, 'close', null, 'Mit eAnamnese abgestimmt (QA)');
  await assertRejects(() => w.rpc('ea_ss_flag', { p_order_id: order, p_reason: 'IRGENDWAS', p_sandbox: false }));
});

T('Ein Zahlungslink je Zahlung: zweiter, anderer Link zur selben Zahlung → keine zweite Mail, Prüffall; Feldname customer_action wird wie action behandelt; widersprüchliche Felder abgewiesen', async (w) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()), start = addDays(today, -40), p2 = addMonths(start, 1), order = 'lk', tariff = 'booking';
  const { party: bp } = await onboard(w, order, tariff, 'direct', start);
  await run(w, p2);
  w.clock.today = today; w.clock.now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const link = (t: string) => ({ url: `${EA_ORIGIN}/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-${t}`, expires_at: iso(w.clock.now + 24 * 3_600_000) });
  const ask = (tag: string, fields: Record<string, unknown>, sec: number) => pay(w, order, tariff, 'direct', start, 1, 'requires_action', { event_id: `evt-lk-${tag}`, occurred_at: iso(w.clock.now - sec * 1000), ...fields });
  const both = await ask('widerspruch', { action: link('a'), customer_action: link('b') }, 90);
  assertEquals([both.status, both.body.error.fields], [400, ['action']]);
  const mails = w.sent.mails.length;
  const first = await ask('eins', { customer_action: link('eins') }, 60);
  assertEquals([first.status, first.body.outcome, first.body.action, first.body.customer_action, w.sent.mails.length, w.sent.mails.at(-1)!.to], [200, 'recorded', { delivery: 'sent' }, { delivery: 'sent' }, mails + 1, bp.invoice_email]);
  const second = await ask('zwei', { action: link('zwei') }, 30);
  assertEquals([second.status, second.body.outcome, second.body.reason, second.body.action.delivery, w.sent.mails.length], [200, 'recorded', 'ACTION_LINK_REPEATED', 'already', mails + 1]);
  const third = await ask('drei', { action: link('eins'), customer_action: link('eins') }, 10);
  assertEquals([third.body.action.delivery, w.sent.mails.length], ['already', mails + 1]);
  assertEquals([await w.count('email_send_log', `template = 'eanamnese-selfservice-action'`), await w.count('integration_logs', `${SS} and event = 'review' and status = 'open' and payload->>'reason' = 'ACTION_LINK_REPEATED'`),
    await w.count('integration_logs', `payload::text like '%Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS%'`), w.sent.collections.length], [1, 1, 0, 1]);
  // Zahlung nach Bestätigung: genau ein Buchungssatz.
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded', { occurred_at: iso(w.clock.now) })).body.outcome, 'booked');
  assertEquals(await w.count('finance_transactions'), 2);
});

T('Widerruf der Zahlungsermächtigung (über die signierte Schnittstelle): Einzugssperre, Prüffall und Protokoll; Vertrag aktiv, Rechnungen/Buchungen/Kunden unverändert; kein weiterer Einzug – auch nach gelöster Sperre', async (w) => {
  const order = 'wr', tariff = 'booking', start = '2027-01-15';
  await onboard(w, order, tariff, 'direct', start);
  // Am Vertrag liegen die von AlixWork berechneten Vertragsdaten; ohne gemeldete Fassungen bleibt documents leer (null).
  const stored = await w.one(`select payload->'terms' as t, payload->'documents' as d from integration_logs where ${SS} and event = 'contract' and external_id = 'wr'`);
  assertEquals([stored.t.invoice_issuer, stored.t.contracting_party, stored.t.regular_net_minor, stored.t.discounted_net_minor, stored.t.discounted_paid_periods, stored.t.card_data_stored, stored.d], ['Medi Metropole GmbH', 'Medi Metropole GmbH', 1995, 1895, 12, false, { terms_version: 'EA-MM-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-MM-KARTE-2026-12-26-V1.0', accepted_at: '2027-01-15T11:00:00Z' }]);
  assertEquals((await w.rpc('ea_ss_settings', {}) as any).documents_required, false);
  await run(w, '2027-02-15');
  assertEquals([await w.count('zoho_invoices'), w.sent.collections.length], [2, 1]);
  const snap = async () => [(await w.one(`select md5(string_agg(i::text, '|' order by i.id)) as h from zoho_invoices i`)).h, (await w.one(`select md5(string_agg(t::text, '|' order by t.id)) as h from finance_transactions t`)).h, (await w.one(`select md5(string_agg(c::text, '|' order by c.id)) as h from customers c`)).h];
  const before = await snap();
  const ev = { version: VERSION, event_type: 'payment_authorization.revoked', event_id: 'evt-wr-1', order_id: order, revoked_at: '2027-02-20T10:00:00Z' };
  assertEquals((await w.send('/payment-authorizations', { ...ev, event_id: 'evt-wr-0', order_id: 'gibt-es-nicht' })).body.error.code, 'CONTRACT_NOT_FOUND');
  assertEquals((await w.send('/payment-authorizations', { ...ev, card_number: '4242' } as never)).status, 400);
  const r = await w.send('/payment-authorizations', ev);
  assertEquals([r.status, r.body.payment_authorization, r.body.collection_hold, r.body.review_id], [200, 'revoked', true, 'ctr:wr']);
  assertEquals([(await w.send('/payment-authorizations', ev)).body.replayed, (await w.send('/payment-authorizations', { ...ev, revoked_at: '2027-02-21T10:00:00Z' })).body.error.code], [true, 'IDEMPOTENCY_CONFLICT']);
  const st = (await w.send(`/contracts/${order}`, null)).body;
  assertEquals([st.contract.status, st.contract.end_date, st.contract.collection_hold, st.contract.payment_authorization, st.contract.terms.invoice_issuer, st.periods[1].payment], ['active', null, true, 'revoked', 'Medi Metropole GmbH', 'open']);
  assertEquals(await snap(), before);
  assertEquals([await w.count('finance_audit_trail', `module = 'eanamnese_selfservice' and action = 'payment_authorization_revoked'`), await w.count('zoho_invoices', `status in ('void', 'cancelled')`)], [1, 0]);
  const list = await w.user(SUPER).rpc('ea_ss_review_list', { p_status: 'open' });
  assert(list.some((x: any) => x.id === `ctr:${order}` && x.kind === 'contract' && x.reason === 'AUTHORIZATION_REVOKED'));
  // Eine noch eingehende Zahlung der offenen Februar-Rate wird genau einmal gebucht (kein doppelter Einzug).
  assertEquals((await pay(w, order, tariff, 'direct', start, 1, 'succeeded')).body.outcome, 'booked');
  assertEquals(await w.count('finance_transactions'), 2);
  const mar = await run(w, '2027-03-15');
  assertEquals([mar.created, mar.items[0].reason, await w.count('zoho_invoices'), w.sent.collections.length], [0, 'CONTRACT_HOLD', 2, 1]);
  await w.user(SUPER).rpc('ea_ss_hold', { p_order_id: order, p_action: 'release', p_note: 'Zahlung manuell geklärt (QA)' });
  const again = await run(w, '2027-03-15');
  assertEquals([again.created, await w.count('zoho_invoices'), w.sent.collections.length, await w.rpc('ea_ss_collection', { p_order_id: order, p_period_start: '2027-03-15', p_action: 'reserve', p_state: null, p_sandbox: false }),
    (await w.send(`/contracts/${order}`, null)).body.contract.payment_authorization], [1, 3, 1, 'blocked', 'revoked']);
});
