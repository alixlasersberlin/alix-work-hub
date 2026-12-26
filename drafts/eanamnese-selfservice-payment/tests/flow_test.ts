// GEMOCKT: Diese Tests führen die Entwurfslogik (src/) gegen einen Arbeitsspeicher und Attrappen aus.
// Keine Datenbank, kein Stripe, kein Mailanbieter, keine echte Rechnungsnummer (RE-MOCK-…), keine echten Kunden.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { preflight, processContract, receiveCancellation, receiveContract, receivePayment, receiveRevocation, selfserviceRun } from '../src/core.ts';
import { paidPeriod } from '../src/schedule.ts';
import { ApiError, collectionId, DOCUMENTS, LEGACY_DOCUMENTS, VERSION } from '../src/wire.ts';
import { world, type World } from './memory_store.ts';
import { contractEvent, CUSTOMERS, EXPECTED, noon, paymentEvent, pi, TARIFF_CODES } from './helpers.ts';

const ON = { enabled: true, collection_enabled: true };
const code = async (p: Promise<unknown>) => { const e = await assertRejects(() => p, ApiError); return (e as ApiError).code; };
const amounts = (w: World, order: string, start: string) => { const p = w.period(order, start)!; return [p.price.net_minor, p.price.tax_minor, p.price.gross_minor]; };
const numbersUnique = (w: World) => new Set(w.invoices().map((i) => i.number)).size === w.invoices().length;

for (const tariff of TARIFF_CODES) {
  const e = EXPECTED[tariff];
  Deno.test(`Direktstart ${e.sku}: erste Rate sofort bezahlt, 12 rabattierte Raten, 13. regulär, je Vertragsmonat genau eine Rechnung und ein Zahlungseingang`, async () => {
    const w = world(ON, CUSTOMERS), order = `d-${tariff}`, start = '2027-01-31';
    const first = await receiveContract(w.deps, contractEvent(order, tariff, 'direct', start), 'production', start);
    assertEquals([first.status, (first.body as any).invoice.status, (first.body as any).invoice.payment, (first.body as any).invoice.delivery], [201, 'issued', 'paid', 'sent']);
    assertEquals(amounts(w, order, start), [...e.discounted]);
    // Erste Rate: bezahlt vor der Rechnung, also keine Zahlungsanforderung.
    assertEquals([w.sent.collections.length, w.state.ledger.length, w.sent.mails.length], [0, 1, 1]);

    for (let k = 1; k <= 13; k++) {
      const span = paidPeriod('direct', start, k);
      // Am Tag vor dem Stichtag entsteht nichts.
      const before = w.invoices().length;
      await selfserviceRun(w.deps, new Date(Date.parse(`${span.period_start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), false);
      assertEquals(w.invoices().length, before);
      const run = await selfserviceRun(w.deps, span.period_start, false);
      assertEquals([run.created, run.items[0].result, run.items[0].collection, run.items[0].payment], [1, 'created', 'accepted', 'open']);
      const req = w.sent.collections.at(-1)!;
      assertEquals([req.collection_id, req.period_start, req.period_end, req.installment_no, req.gross_minor, req.invoice_number],
        [collectionId(order, span.period_start), span.period_start, span.period_end, k + 1, k < 12 ? e.discounted[2] : e.regular[2], w.period(order, span.period_start)!.number]);
      const paid = await receivePayment(w.deps, paymentEvent(order, tariff, 'direct', start, k, 'succeeded'), span.period_start);
      assertEquals([paid.status, (paid.body as any).outcome], [200, 'booked']);
      assertEquals(amounts(w, order, span.period_start), k < 12 ? [...e.discounted] : [...e.regular]);
      assertEquals(w.period(order, span.period_start)!.price.discounted, k < 12);
    }
    const all = w.invoices();
    assertEquals([all.length, all.filter((p) => p.price.discounted).length, all.filter((p) => p.payment === 'paid').length, w.state.ledger.length, w.sent.collections.length, w.sent.mails.length], [14, 12, 14, 14, 13, 14]);
    assertEquals(all.filter((p) => p.price.discounted).reduce((s, p) => s + p.price.gross_minor, 0), 12 * e.discounted[2]);
    assertEquals(new Set(w.state.ledger.map((l) => l.invoice_id)).size, 14);
    assert(numbersUnique(w));
    assertEquals(w.period(order, '2027-02-28')!.period_end, '2027-03-31'); // Monatsende: 28.02. → 31.03.
  });

  Deno.test(`Gratisstart ${e.sku}: 0 Rechnungen in drei Gratismonaten, danach 12 reguläre Raten ab first_paid_day`, async () => {
    const w = world(ON, CUSTOMERS), order = `f-${tariff}`, start = '2027-11-30';
    const res = await receiveContract(w.deps, contractEvent(order, tariff, 'free_start', start), 'production', start);
    assertEquals([res.status, (res.body as any).invoice, (res.body as any).contract.min_term_end], [201, { status: 'not_due', first_paid_day: '2028-02-29' }, '2029-02-28']);
    // Jeder einzelne Tag der Gratiszeit: keine Rechnung, keine Mail, keine Zahlungsanforderung.
    for (let d = start; d < '2028-02-29'; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      const run = await selfserviceRun(w.deps, d, false);
      assertEquals([run.created, run.items[0].result, run.items[0].reason], [0, 'not_due', 'FREE_PERIOD']);
    }
    assertEquals([w.invoices().length, w.sent.mails.length, w.sent.collections.length, w.state.ledger.length], [0, 0, 0, 0]);
    for (let k = 0; k < 12; k++) {
      const span = paidPeriod('free_start', start, k);
      const run = await selfserviceRun(w.deps, span.period_start, false);
      assertEquals([run.created, run.items[0].collection], [1, 'accepted']);
      assertEquals(amounts(w, order, span.period_start), [...e.regular]);
      assertEquals((await receivePayment(w.deps, paymentEvent(order, tariff, 'free_start', start, k, 'succeeded'), span.period_start)).body.outcome, 'booked');
    }
    assertEquals([w.invoices().length, w.invoices().filter((p) => p.price.discounted).length, w.state.ledger.length, w.period(order, '2028-02-29')!.installment_no], [12, 0, 12, 1]);
    assert(numbersUnique(w));
  });
}

Deno.test('Meldung wird nachgerechnet: falsche Beträge, Laufzeiten, Rabattzahl oder Zahlung werden ohne Speicherung abgelehnt', async () => {
  const w = world(ON, CUSTOMERS);
  const base = contractEvent('t1', 'booking', 'direct', '2027-01-15');
  const cases: [Partial<typeof base>, string[]][] = [
    [{ first_paid_period: { ...base.first_paid_period, gross_minor: 2374 } }, ['first_paid_period']],
    [{ first_paid_period: { ...base.first_paid_period, net_minor: 1000, tax_minor: 190, gross_minor: 1190 }, payment: { ...base.payment!, amount_minor: 1190 } }, ['first_paid_period', 'payment']],
    [{ min_term_end: '2027-07-15' }, ['min_term_end']],
    [{ cancel_by: '2027-12-31' }, ['cancel_by']],
    [{ discounted_paid_periods: 0 }, ['discounted_paid_periods']],
    [{ list_net_minor: 1895 }, ['list_net_minor']],
    [{ payment: null }, ['payment']],
    [{ payment: { ...base.payment!, amount_minor: 1 } }, ['payment']],
    [{ tariff_code: 'demo-standard' }, ['tariff_code']],
  ];
  for (const [over, fields] of cases) {
    const e = await assertRejects(() => receiveContract(w.deps, { ...base, ...over }, 'production', '2027-01-15'), ApiError) as ApiError;
    assertEquals([e.code, e.fields], ['CONTRACT_TERMS_MISMATCH', fields]);
  }
  // Gratisstart darf keine Zahlung tragen; Vertragsbeginn in der Zukunft wird abgelehnt.
  const free = contractEvent('t2', 'booking', 'free_start', '2027-01-15');
  assertEquals(await code(receiveContract(w.deps, { ...free, payment: base.payment }, 'production', '2027-01-15')), 'CONTRACT_TERMS_MISMATCH');
  assertEquals(await code(receiveContract(w.deps, contractEvent('t3', 'booking', 'free_start', '2027-02-01'), 'production', '2027-01-15')), 'CONTRACT_TERMS_MISMATCH');
  assertEquals([w.state.contracts.size, w.state.events.size, w.invoices().length], [0, 0, 0]);
});

Deno.test('Zahlungsausfall und 3DS: Rechnung bleibt einmalig offen, kein zweiter Einzug, keine Mahnung; spätere Zahlung bucht genau einmal', async () => {
  const w = world(ON, CUSTOMERS), order = 'pf', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking-anamnesis', 'direct', start), 'production', start);
  await selfserviceRun(w.deps, '2027-02-15', false);
  const failed = await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, 1, 'failed'), '2027-02-15');
  assertEquals([failed.body.outcome, w.period(order, '2027-02-15')!.payment], ['recorded', 'failed']);
  // Mehrere Folgeläufe: weder neue Rechnung noch neue Zahlungsanforderung noch neue Mail.
  for (const day of ['2027-02-15', '2027-02-16', '2027-02-20', '2027-03-01']) await selfserviceRun(w.deps, day, false);
  assertEquals([w.invoices().length, w.sent.collections.length, w.sent.mails.length, w.state.ledger.length], [2, 1, 2, 1]);
  // 3DS: Kunde muss auf der sicheren eAnamnese-Seite bestätigen; AlixWork wartet.
  const sca = await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, 1, 'requires_action', { occurred_at: '2027-02-17T09:00:00Z', payment_intent_id: pi('pf_1_b') }), '2027-02-17');
  assertEquals([sca.body.outcome, w.period(order, '2027-02-15')!.payment], ['recorded', 'requires_action']);
  // Verspätet eintreffendes älteres Fehlereignis überschreibt den neueren Stand nicht.
  const stale = await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, 1, 'failed', { event_id: 'evt-late', occurred_at: '2027-02-16T09:00:00Z' }), '2027-02-17');
  assertEquals([stale.body.outcome, stale.body.reason, w.period(order, '2027-02-15')!.payment], ['ignored', 'STALE', 'requires_action']);
  const ok = await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, 1, 'succeeded', { occurred_at: '2027-02-18T09:00:00Z', payment_intent_id: pi('pf_1_b') }), '2027-02-18');
  assertEquals([ok.body.outcome, w.period(order, '2027-02-15')!.payment, w.state.ledger.length, w.invoices().length], ['booked', 'paid', 2, 2]);
  // Fehlermeldung nach erfolgreicher Zahlung ändert nichts mehr.
  const after = await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, 1, 'failed', { event_id: 'evt-after', occurred_at: '2027-02-19T09:00:00Z' }), '2027-02-19');
  assertEquals([after.body.outcome, w.period(order, '2027-02-15')!.payment], ['ignored', 'paid']);
  // Offene (nicht bezahlte) Rate blockiert die nächste Rechnung nicht, erzeugt aber auch keine zweite Forderung für denselben Monat.
  await selfserviceRun(w.deps, '2027-03-15', false);
  assertEquals(w.invoices().map((p) => p.period_start).sort(), ['2027-01-15', '2027-02-15', '2027-03-15']);
});

Deno.test('Doppelte Ereignisse: gleiche event_id = Wiederholung, anderer Inhalt = Konflikt, gleiche Zahlung nie zweimal, zweite Zahlung nur als Prüffall', async () => {
  const w = world(ON, CUSTOMERS), order = 'dup', start = '2027-01-15';
  const ev = contractEvent(order, 'anamnesis', 'direct', start);
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => receiveContract(w.deps, ev, 'production', start)));
  assertEquals([a, b, c].map((r) => r.status).sort(), [200, 200, 201]);
  assertEquals([a, b, c].filter((r) => (r.body as any).replayed === true).length, 2);
  assertEquals((await receiveContract(w.deps, ev, 'production', start)).status, 200);
  assertEquals(await code(receiveContract(w.deps, { ...ev, studio_id: 'anderes-studio' }, 'production', start)), 'IDEMPOTENCY_CONFLICT');
  assertEquals(await code(receiveContract(w.deps, { ...ev, event_id: 'evt-2' }, 'production', start)), 'ORDER_CONFLICT');
  // Zweiter laufender Selfservice-Vertrag desselben Studios und Wiederverwendung einer Zahlung werden abgewiesen.
  assertEquals(await code(receiveContract(w.deps, { ...contractEvent('dup-b', 'booking', 'direct', start), studio_id: ev.studio_id }, 'production', start)), 'STUDIO_CONTRACT_CONFLICT');
  assertEquals(await code(receiveContract(w.deps, { ...contractEvent('dup-c', 'anamnesis', 'direct', start), payment: ev.payment }, 'production', start)), 'ORDER_CONFLICT');
  assertEquals([w.state.contracts.size, w.invoices().length, w.state.ledger.length, w.sent.mails.length], [1, 1, 1, 1]);

  await selfserviceRun(w.deps, '2027-02-15', false);
  const pay = paymentEvent(order, 'anamnesis', 'direct', start, 1, 'succeeded');
  const results = await Promise.all([1, 2, 3].map(() => receivePayment(w.deps, pay, '2027-02-15')));
  assertEquals(results.map((r) => (r.body as any).replayed).filter(Boolean).length, 2);
  assertEquals(await code(receivePayment(w.deps, { ...pay, amount_minor: 1 }, '2027-02-15')), 'IDEMPOTENCY_CONFLICT');
  // Dieselbe Stripe-Zahlung unter neuer event_id: bereits gebucht.
  assertEquals((await receivePayment(w.deps, { ...pay, event_id: 'evt-same-pi' }, '2027-02-15')).body.outcome, 'already');
  // Zweite, andere Zahlung zur bezahlten Rechnung: kein zweiter Zahlungseingang, sondern Prüffall (Erstattung klären).
  const second = await receivePayment(w.deps, { ...pay, event_id: 'evt-second-pi', payment_intent_id: pi('dup_other') }, '2027-02-15');
  assertEquals([second.body.outcome, second.body.reason], ['review', 'DUPLICATE_PAYMENT']);
  // Zahlung eines anderen Vertragsmonats wiederverwendet; falscher Betrag: beides Prüffall ohne Buchung.
  await selfserviceRun(w.deps, '2027-03-15', false);
  assertEquals((await receivePayment(w.deps, paymentEvent(order, 'anamnesis', 'direct', start, 2, 'succeeded', { payment_intent_id: pay.payment_intent_id }), '2027-03-15')).body.reason, 'PAYMENT_INTENT_REUSED');
  assertEquals((await receivePayment(w.deps, paymentEvent(order, 'anamnesis', 'direct', start, 2, 'succeeded', { event_id: 'evt-wrong', amount_minor: 2374 }), '2027-03-15')).body.reason, 'AMOUNT_MISMATCH');
  assertEquals([w.state.ledger.length, w.period(order, '2027-03-15')!.payment, w.state.reviews.length], [2, 'open', 3]);
  // Unbekannter Vertrag bzw. Zeitraum, der kein Vertragsmonat ist.
  assertEquals(await code(receivePayment(w.deps, paymentEvent('gibt-es-nicht', 'anamnesis', 'direct', start, 1, 'succeeded'), '2027-02-15')), 'CONTRACT_NOT_FOUND');
  assertEquals(await code(receivePayment(w.deps, { ...pay, event_id: 'evt-period', period_start: '2027-02-14' }, '2027-02-15')), 'PERIOD_INVALID');
});

Deno.test('Doppelter Monatslauf: nacheinander und parallel entsteht je Vertragsmonat genau eine Rechnung, eine Mail, eine Zahlungsanforderung', async () => {
  const w = world(ON, CUSTOMERS), start = '2027-01-15';
  for (const [i, t] of TARIFF_CODES.entries()) await receiveContract(w.deps, contractEvent(`run-${t}`, t, 'direct', start, {}, CUSTOMERS[i].number, CUSTOMERS[i].postal_code), 'production', start);
  const runs = await Promise.all([1, 2, 3, 4].map(() => selfserviceRun(w.deps, '2027-02-15', false)));
  assertEquals(runs.reduce((s, r) => s + r.created, 0), 3);
  for (let i = 0; i < 3; i++) await selfserviceRun(w.deps, '2027-02-15', false);
  await selfserviceRun(w.deps, '2027-02-16', false);
  assertEquals([w.invoices().length, w.sent.mails.length, w.sent.collections.length, new Set(w.sent.collections.map((c) => c.collection_id)).size], [6, 6, 3, 3]);
  assert(numbersUnique(w));
  // Solange der Februar nicht bezahlt ist, entsteht im März nichts Neues (Vorschau und echter Lauf).
  const blockedDry = await selfserviceRun(w.deps, '2027-03-15', true);
  assertEquals(blockedDry.items.map((i) => [i.result, i.reason]), [['blocked', 'PREDECESSOR_UNRESOLVED'], ['blocked', 'PREDECESSOR_UNRESOLVED'], ['blocked', 'PREDECESSOR_UNRESOLVED']]);
  for (const t of TARIFF_CODES) await receivePayment(w.deps, paymentEvent(`run-${t}`, t, 'direct', start, 1, 'succeeded'), '2027-02-15');
  const dry = await selfserviceRun(w.deps, '2027-03-15', true);
  assertEquals([dry.created, dry.items.map((i) => i.result), w.invoices().length], [0, ['would_create', 'would_create', 'would_create'], 6]);
});

Deno.test('DB-Abbruch: vor dem Abschluss bleibt nichts zurück, nach dem Abschluss keine zweite Rechnung oder Nummer', async () => {
  const w = world(ON, CUSTOMERS), order = 'abort', start = '2027-01-15';
  // Abbruch bei der Vertragsübernahme: nichts gespeichert, Wiederholung mit derselben event_id gelingt.
  w.faults.accept = 'before_commit';
  await assertRejects(() => receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start));
  assertEquals([w.state.contracts.size, w.state.events.size, w.state.parked.size], [0, 0, 0]);
  // Abbruch der Rechnungserstellung: Vertrag und bezahlte Rate bleiben dauerhaft gespeichert (bezahlt vor Rechnung).
  w.faults.issue = 'before_commit';
  const res = await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  assertEquals([res.status, (res.body as any).invoice.status, w.invoices().length, w.state.parked.size, w.state.seq], [201, 'pending', 0, 1, 0]);
  const run = await selfserviceRun(w.deps, '2027-01-16', false);
  assertEquals([run.created, w.invoices().length, w.period(order, start)!.payment, w.state.parked.size, w.state.ledger.length, w.sent.collections.length], [1, 1, 'paid', 0, 1, 0]);
  // Antwort geht nach dem Abschluss verloren: Stand vollständig, der nächste Lauf findet die Rechnung und vergibt keine zweite Nummer.
  w.faults.issue = 'after_commit';
  const lost = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([lost.items[0].result, w.invoices().length, w.state.seq], ['error', 2, 2]);
  const again = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([again.created, again.items[0].result, w.invoices().length, w.state.seq, w.sent.mails.length, w.sent.collections.length], [0, 'existing', 2, 2, 2, 1]);
  // Abbruch beim Buchen des Zahlungseingangs: nichts gebucht; Wiederholung derselben Meldung bucht genau einmal.
  const pay = paymentEvent(order, 'booking', 'direct', start, 1, 'succeeded');
  w.faults.payment = 'before_commit';
  await assertRejects(() => receivePayment(w.deps, pay, '2027-02-15'));
  assertEquals([w.state.ledger.length, w.period(order, '2027-02-15')!.payment], [1, 'open']);
  w.faults.payment = 'after_commit';
  await assertRejects(() => receivePayment(w.deps, pay, '2027-02-15'));
  const replay = await receivePayment(w.deps, pay, '2027-02-15');
  assertEquals([(replay.body as any).replayed, w.state.ledger.length, w.period(order, '2027-02-15')!.payment], [true, 2, 'paid']);
});

Deno.test('Bezahlt vor Rechnung in einem Folgemonat: Zahlung wird dauerhaft gehalten und mit der Rechnung genau einmal gebucht', async () => {
  const w = world(ON, CUSTOMERS), order = 'early', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  // Zahlungsergebnis trifft ein, bevor AlixWork die Rechnung des Vertragsmonats erstellt hat.
  w.faults.issue = 'before_commit';
  const parked = await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 1, 'succeeded'), '2027-02-15');
  assertEquals([parked.status, parked.body.outcome, w.invoices().length, w.state.parked.size], [202, 'parked', 1, 1]);
  const run = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([run.created, w.period(order, '2027-02-15')!.payment, w.state.ledger.length, w.sent.collections.length, w.state.parked.size], [1, 'paid', 2, 0, 0]);
});

Deno.test('Zahlungsanforderung unklar: nie ein blinder zweiter Auftrag, nur lesender Abgleich', async () => {
  const w = world(ON, CUSTOMERS), order = 'unc', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  w.behaviour.collection = 'throw'; w.behaviour.status = 'unreachable';
  await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([w.period(order, '2027-02-15')!.collection, w.sent.collections.length], ['uncertain', 1]);
  for (const d of ['2027-02-15', '2027-02-16', '2027-02-17']) await selfserviceRun(w.deps, d, false);
  assertEquals([w.sent.collections.length, w.sent.statusChecks.length, w.period(order, '2027-02-15')!.collection], [1, 3, 'uncertain']);
  // eAnamnese kennt den Auftrag: bestätigt, kein neuer Auftrag.
  w.behaviour.status = 'accepted';
  await selfserviceRun(w.deps, '2027-02-18', false);
  assertEquals([w.sent.collections.length, w.period(order, '2027-02-15')!.collection], [1, 'accepted']);
  // Zweiter Vertrag: eAnamnese kennt den Auftrag nicht. Das beweist nicht, dass bei Stripe nichts entstanden ist:
  // gehalten und in der manuellen Prüfung – keine automatische zweite Anforderung.
  const w2 = world(ON, CUSTOMERS);
  await receiveContract(w2.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  w2.behaviour.collection = 'uncertain'; w2.behaviour.status = 'unknown';
  await selfserviceRun(w2.deps, '2027-02-15', false);
  await selfserviceRun(w2.deps, '2027-02-16', false);
  assertEquals([w2.sent.collections.length, w2.period(order, '2027-02-15')!.collection, w2.state.reviews.map((r) => r.reason)], [1, 'hold', ['COLLECTION_OUTCOME_UNCERTAIN']]);
  w2.behaviour.collection = 'accepted';
  for (const d of ['2027-02-17', '2027-02-18']) await selfserviceRun(w2.deps, d, false);
  assertEquals([w2.sent.collections.length, w2.period(order, '2027-02-15')!.collection, w2.state.ledger.length], [1, 'hold', 1]);
  // Abgelehnte Anforderung (Vertrag bei eAnamnese weicht ab): kein weiterer Versuch ohne Klärung.
  const w3 = world(ON, CUSTOMERS);
  await receiveContract(w3.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  w3.behaviour.collection = 'rejected';
  for (const d of ['2027-02-15', '2027-02-16']) await selfserviceRun(w3.deps, d, false);
  assertEquals([w3.sent.collections.length, w3.period(order, '2027-02-15')!.collection], [1, 'rejected']);
});

Deno.test('Rechnungsversand: unklarer Versand wird nie wiederholt, endgültige Ablehnung genau einmal erneut versucht', async () => {
  const w = world(ON, CUSTOMERS), order = 'mail', start = '2027-01-15';
  w.behaviour.mail = 'uncertain';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  for (const d of ['2027-01-15', '2027-01-16']) await selfserviceRun(w.deps, d, false);
  assertEquals([w.sent.mails.length, w.period(order, start)!.delivery], [1, 'uncertain']);
  w.behaviour.mail = 'failed';
  await selfserviceRun(w.deps, '2027-02-15', false);
  w.behaviour.mail = 'sent';
  await selfserviceRun(w.deps, '2027-02-16', false);
  await selfserviceRun(w.deps, '2027-02-17', false);
  assertEquals([w.sent.mails.length, w.period(order, '2027-02-15')!.delivery, w.invoices().length], [3, 'sent', 2]);
});

Deno.test('Kundenzuordnung: unklar = gesperrt, kein Kunde wird angelegt; Zahlung bleibt erhalten und wird nach Freigabe gebucht', async () => {
  const w = world(ON, CUSTOMERS), start = '2027-01-15', before = w.customers.length;
  const cases: [string, Partial<ReturnType<typeof contractEvent>['billing_party']>, string][] = [
    ['k-none', { alixwork_customer_number: null }, 'CUSTOMER_NONE'],
    ['k-unknown', { alixwork_customer_number: 'KD-TEST-9999' }, 'CUSTOMER_NONE'],
    ['k-dup', { alixwork_customer_number: 'KD-TEST-DOPPELT', postal_code: '00005' }, 'CUSTOMER_AMBIGUOUS'],
    ['k-plz', { postal_code: '99999' }, 'CUSTOMER_AMBIGUOUS'],
    ['k-at', { alixwork_customer_number: 'KD-TEST-AT', postal_code: '1010' }, 'CUSTOMER_TENANT_BLOCKED'],
    ['k-mail', { alixwork_customer_number: 'KD-TEST-OHNE-MAIL', postal_code: '00004' }, 'NO_RECIPIENT'],
    ['k-ch', { country: 'CH' }, 'TAX_REVIEW_REQUIRED'],
    ['k-unverified', { company_verified: false }, 'COMPANY_NOT_VERIFIED'],
  ];
  for (const [order, party, reason] of cases) {
    const ev = contractEvent(order, 'booking', 'direct', start);
    const res = await receiveContract(w.deps, { ...ev, billing_party: { ...ev.billing_party, ...party } }, 'production', start);
    assertEquals([res.status, (res.body as any).customer_match, (res.body as any).invoice.status], [201, { status: 'review_required', reason }, 'blocked']);
  }
  const run = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([run.created, run.items.every((i) => i.result === 'blocked'), w.invoices().length, w.sent.mails.length, w.customers.length, w.state.parked.size], [0, true, 0, 0, before, cases.length]);
  // Freigabe durch einen Menschen: gesperrter Mandant bleibt gesperrt; eindeutiger Kunde wird verknüpft.
  assertEquals(w.link('k-none', 'c-at', 'super-admin'), 'blocked');
  assertEquals(w.link('k-none', 'c-2', ''), 'blocked');
  assertEquals(w.link('k-none', 'c-2', 'super-admin'), 'linked');
  // Mehr als ein Vertragsmonat im Rückstand wird nicht automatisch nachberechnet.
  assertEquals((await processContract(w.deps, 'k-none', '2027-02-15', false)).reason, 'BACKLOG_REVIEW');
  const first = await processContract(w.deps, 'k-none', '2027-01-20', false);
  assertEquals([first.result, first.payment, w.state.ledger.length, w.invoices().length], ['created', 'paid', 1, 1]);
});

Deno.test('Erstattung und Rückbelastung: nur Prüffall an der einen Rechnung, keine zweite Forderung, keine automatische Gutschrift oder Mahnung', async () => {
  const w = world(ON, CUSTOMERS), order = 'rf', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  const ev = (result: 'refunded' | 'disputed' | 'dispute_won' | 'dispute_lost', n: string, at: string) => paymentEvent(order, 'booking', 'direct', start, 0, result, { event_id: `evt-${n}`, occurred_at: at });
  assertEquals((await receivePayment(w.deps, ev('disputed', 'd1', '2027-01-20T10:00:00Z'), '2027-01-20')).body.reason, 'dispute_open');
  assertEquals((await receivePayment(w.deps, ev('dispute_won', 'd2', '2027-02-01T10:00:00Z'), '2027-02-01')).body.reason, 'paid');
  assertEquals((await receivePayment(w.deps, ev('refunded', 'r1', '2027-02-02T10:00:00Z'), '2027-02-02')).body.reason, 'refund_review');
  assertEquals((await receivePayment(w.deps, ev('dispute_won', 'd3', '2027-02-03T10:00:00Z'), '2027-02-03')).body.reason, 'UNEXPECTED_DISPUTE_RESULT');
  const unknown = await receivePayment(w.deps, { ...ev('refunded', 'r2', '2027-02-03T10:00:00Z'), payment_intent_id: pi('fremd') }, '2027-02-03');
  assertEquals([unknown.body.outcome, unknown.body.reason], ['review', 'UNKNOWN_PAYMENT']);
  assertEquals([w.invoices().length, w.state.ledger.length, w.period(order, start)!.payment, w.period(order, start)!.review, w.sent.collections.length, w.sent.mails.length],
    [1, 1, 'refund_review', ['DISPUTED', 'REFUNDED', 'UNEXPECTED_DISPUTE_RESULT', 'UNKNOWN_PAYMENT'], 0, 1]);
});

Deno.test('Schalter: Selfservice AUS = Lauf übersprungen; Zahlungsanforderung AUS = keine neue Forderung; Go-Live-Datum sperrt frühere Verträge', async () => {
  const off = world({}, CUSTOMERS);
  assertEquals([off.settings.enabled, off.settings.collection_enabled], [false, false]);
  assertEquals(await code(receiveContract(off.deps, contractEvent('o1', 'booking', 'direct', '2027-01-15'), 'production', '2027-01-15')), 'ENVIRONMENT_DISABLED');
  assertEquals((await selfserviceRun(off.deps, '2027-01-15', false)).skipped, 'SELFSERVICE_SWITCH_OFF');
  assertEquals(await code(receivePayment(off.deps, paymentEvent('o1', 'booking', 'direct', '2027-01-15', 0, 'succeeded'), '2027-01-15')), 'ENVIRONMENT_DISABLED');
  const w = world({ enabled: true, collection_enabled: false, earliest_contract_start: '2027-01-01' }, CUSTOMERS);
  assertEquals(await code(receiveContract(w.deps, contractEvent('o2', 'booking', 'direct', '2026-12-28'), 'production', '2026-12-28')), 'BEFORE_GO_LIVE');
  await receiveContract(w.deps, contractEvent('o3', 'booking', 'direct', '2027-01-15'), 'production', '2027-01-15');
  const run = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([run.items[0].result, run.items[0].reason, w.invoices().length, w.sent.collections.length], ['blocked', 'COLLECTION_SWITCH_OFF', 1, 0]);
  // Wird der Hauptschalter später ausgeschaltet, entsteht nichts mehr – auch nicht über einen direkten Aufruf der Rechnungserstellung.
  w.settings.collection_enabled = true; w.settings.enabled = false;
  assertEquals((await w.deps.store.issue({ order_id: 'o3', period_start: '2027-02-15', today: '2027-02-15', expected_gross_minor: 2255 })).reason, 'SELFSERVICE_SWITCH_OFF');
});

Deno.test('Rechnungserstellung prüft selbst: fremder Betrag, zukünftiger Monat, Lücke und Nicht-Vertragsmonat werden gesperrt', async () => {
  const w = world(ON, CUSTOMERS), order = 'guard', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  const issue = (period_start: string, today: string, gross = 2255) => w.deps.store.issue({ order_id: order, period_start, today, expected_gross_minor: gross });
  assertEquals((await issue('2027-02-15', '2027-02-15', 2374)).reason, 'AMOUNT_INVALID');
  assertEquals((await issue('2027-02-15', '2027-02-14')).reason, 'NOT_DUE');
  assertEquals((await issue('2027-03-15', '2027-03-15')).reason, 'EARLIER_PERIOD_MISSING');
  assertEquals((await issue('2027-02-01', '2027-02-15')).reason, 'PERIOD_INVALID');
  assertEquals((await issue(start, '2027-02-15')).outcome, 'existing');
  assertEquals(w.invoices().length, 1);
});

Deno.test('Kündigung: nur zur Laufzeitgrenze und fristgerecht; danach keine weitere Rechnung', async () => {
  const w = world(ON, CUSTOMERS), order = 'cancel', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'free_start', start), 'production', start);
  const ev = (end_date: string, received_on: string, id = 'evt-c') => ({ version: VERSION as typeof VERSION, event_type: 'contract.cancelled' as const, event_id: id, order_id: order, end_date, received_on });
  assertEquals(await code(receiveCancellation(w.deps, ev('2027-12-15', '2027-06-01'))), 'CHANGE_REQUIRES_REVIEW'); // vor Ende der 15 Monate
  assertEquals(await code(receiveCancellation(w.deps, ev('2028-04-15', '2028-01-15'))), 'CHANGE_REQUIRES_REVIEW'); // einen Tag zu spät
  assertEquals((await receiveCancellation(w.deps, ev('2028-04-15', '2028-01-14'))).status, 200);
  assertEquals(((await receiveCancellation(w.deps, ev('2028-04-15', '2028-01-14'))).body as any).replayed, true);
  for (let k = 0; k < 12; k++) {
    await selfserviceRun(w.deps, paidPeriod('free_start', start, k).period_start, false);
    await receivePayment(w.deps, paymentEvent(order, 'booking', 'free_start', start, k, 'succeeded'), paidPeriod('free_start', start, k).period_start);
  }
  const after = await selfserviceRun(w.deps, '2028-04-15', false);
  await selfserviceRun(w.deps, '2028-05-15', false);
  assertEquals([after.created, w.invoices().length, w.invoices().map((p) => p.period_start).sort().at(-1)], [0, 12, '2028-03-15']);
});

Deno.test('Kündigung am Monatsende: der spätere, kundenfreundlichere Tag gilt für Meldung, Stand, Erstlaufzeit und Verlängerung', async () => {
  const w = world(ON, CUSTOMERS), order = 'cancel-eom', start = '2026-12-31';
  const good = contractEvent(order, 'booking', 'direct', start);
  assertEquals(good.cancel_by, '2027-09-30');
  // Die alte, einen Tag frühere Frist wird in der Vertragsmeldung nicht mehr angenommen.
  assertEquals(await code(receiveContract(w.deps, { ...good, event_id: 'evt-old-rule', cancel_by: '2027-09-29' }, 'production', start)), 'CONTRACT_TERMS_MISMATCH');
  assertEquals((await receiveContract(w.deps, good, 'production', start)).status, 201);
  const ev = (end_date: string, received_on: string, id: string) => ({ version: VERSION as typeof VERSION, event_type: 'contract.cancelled' as const, event_id: id, order_id: order, end_date, received_on });
  assertEquals(await code(receiveCancellation(w.deps, ev('2027-12-31', '2027-10-01', 'c1'))), 'CHANGE_REQUIRES_REVIEW'); // einen Tag zu spät für die Erstlaufzeit
  assertEquals(await code(receiveCancellation(w.deps, ev('2028-12-31', '2028-10-01', 'c2'))), 'CHANGE_REQUIRES_REVIEW'); // einen Tag zu spät für die Verlängerung
  assertEquals((await receiveCancellation(w.deps, ev('2028-12-31', '2028-09-30', 'c3'))).status, 200); // Verlängerung: 30.09. reicht
  const w2 = world(ON, CUSTOMERS);
  await receiveContract(w2.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  assertEquals((await receiveCancellation(w2.deps, ev('2027-12-31', '2027-09-30', 'c4'))).status, 200); // Erstlaufzeit: 30.09. reicht (bisher 29.09.)
});

Deno.test('Verlängerung: ohne Kündigung läuft der Vertrag nach der Erstlaufzeit zum regulären Preis weiter', async () => {
  const w = world(ON, CUSTOMERS), order = 'renew', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking-anamnesis', 'direct', start), 'production', start);
  for (let k = 1; k <= 14; k++) {
    await selfserviceRun(w.deps, paidPeriod('direct', start, k).period_start, false);
    await receivePayment(w.deps, paymentEvent(order, 'booking-anamnesis', 'direct', start, k, 'succeeded'), paidPeriod('direct', start, k).period_start);
  }
  assertEquals([w.invoices().length, w.period(order, '2028-01-15')!.price.gross_minor, w.period(order, '2028-03-15')!.price.gross_minor, w.period(order, '2027-12-15')!.price.gross_minor], [15, 3564, 3564, 3386]);
});

Deno.test('Kanaltrennung: ein Studio aus dem bestehenden Kalendermonatslauf erhält keinen Selfservice-Vertrag (keine Doppelabrechnung)', async () => {
  const w = world(ON, CUSTOMERS, ['studio-legacy']);
  assertEquals(await code(receiveContract(w.deps, contractEvent('legacy', 'booking', 'direct', '2027-01-15'), 'production', '2027-01-15')), 'LEGACY_CONTRACT_EXISTS');
  assertEquals([w.state.contracts.size, w.state.parked.size, w.invoices().length], [0, 0, 0]);
});

Deno.test('Kein Folgeeinzug bei ungeklärtem Vormonat: offen, fehlgeschlagen, Kartenbestätigung, unklar, Erstattung und Rückbelastung sperren jede neue Rechnung und Anforderung', async () => {
  for (const [result, over] of [[null, {}], ['failed', {}], ['requires_action', {}], ['uncertain', { payment_intent_id: null }]] as const) {
    const w = world(ON, CUSTOMERS), order = `pre-${result}`, start = '2027-01-15';
    await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
    await selfserviceRun(w.deps, '2027-02-15', false);
    if (result) await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 1, result, over), '2027-02-15');
    for (let i = 0; i < 3; i++) {
      const run = await selfserviceRun(w.deps, '2027-03-15', false);
      assertEquals([run.created, run.items[0].result, run.items[0].reason], [0, 'blocked', 'PREDECESSOR_UNRESOLVED']);
    }
    assertEquals([w.invoices().length, w.sent.collections.length, w.state.ledger.length], [2, 1, 1]);
    assert(w.state.reviews.some((r) => r.reason === 'PREDECESSOR_UNRESOLVED'));
    // Nach der (verspäteten) Zahlung des Vormonats läuft der Vertrag ohne Rückstau weiter: genau eine neue Rechnung.
    assertEquals((await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 1, 'succeeded', { event_id: `late-${result}` }), '2027-03-15')).body.outcome, 'booked');
    const next = await selfserviceRun(w.deps, '2027-03-15', false);
    assertEquals([next.created, w.invoices().length, w.sent.collections.length], [1, 3, 2]);
  }
  // Erstattung bzw. Rückbelastung einer bezahlten Rate: keine weitere Rechnung, keine weitere Anforderung, nichts wird storniert oder erstattet.
  for (const result of ['refunded', 'disputed'] as const) {
    const w = world(ON, CUSTOMERS), order = `ref-${result}`, start = '2027-01-15';
    await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
    await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 0, result), '2027-02-01');
    const run = await selfserviceRun(w.deps, '2027-02-15', false);
    assertEquals([run.created, run.items[0].reason, w.invoices().length, w.sent.collections.length, w.state.ledger.length], [0, 'PREDECESSOR_UNRESOLVED', 1, 0, 1]);
  }
});

Deno.test('Manuelle Einzugssperre und Rückstau: gesperrter Vertrag erhält keine neue Rechnung; mehrere fehlende Monate werden nie nachberechnet, sondern Prüffall', async () => {
  const w = world(ON, CUSTOMERS), order = 'hold', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  w.hold(order, true);
  const held = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([held.created, held.items[0].result, held.items[0].reason, w.invoices().length, w.sent.collections.length], [0, 'blocked', 'CONTRACT_HOLD', 1, 0]);
  w.hold(order, false);
  // Zwei Monate später: Rückstau → nichts wird nachberechnet.
  const late = await selfserviceRun(w.deps, '2027-04-15', false);
  assertEquals([late.created, late.items[0].reason, w.invoices().length, w.sent.collections.length], [0, 'BACKLOG_REVIEW', 1, 0]);
  assert(w.state.reviews.some((r) => r.order_id === order && r.reason === 'BACKLOG_REVIEW'));
});

Deno.test('Fassungen und Aussteller neuer Verträge: nur Medi Metropole GmbH mit genau ihren Fassungen; fehlende oder falsche Kombination abgelehnt; Vertragsdaten und Aussteller am Vertrag (19,95/29,95 regulär, 18,95/28,45 für 12 Monate, Gratisstart 3 + 12)', async () => {
  const start = '2027-01-15', docs = { ...DOCUMENTS, accepted_at: noon(start) };
  assertEquals([DOCUMENTS, LEGACY_DOCUMENTS], [{ terms_version: 'EA-MM-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-MM-KARTE-2026-12-26-V1.0' }, { terms_version: 'EA-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-KARTE-2026-12-26-V1.0' }]);
  const strict = world(ON, CUSTOMERS);
  const rejected = async (over: Record<string, unknown>) => { const e = await assertRejects(() => receiveContract(strict.deps, contractEvent('doc-0', 'booking', 'direct', start, over as never), 'production', start), ApiError); return [(e as ApiError).status, (e as ApiError).code, (e as ApiError).fields]; };
  // Ohne Fassungen, ohne Aussteller, mit anderem Aussteller oder mit den Fassungen der Alix Lasers GmbH entsteht kein Vertrag.
  assertEquals(await rejected({ documents: undefined }), [422, 'ISSUER_MISMATCH', ['documents']]);
  assertEquals(await rejected({ issuer_code: undefined }), [422, 'ISSUER_MISMATCH', ['issuer_code']]);
  assertEquals(await rejected({ issuer_code: 'ALIX' }), [422, 'ISSUER_MISMATCH', ['issuer_code']]);
  assertEquals(await rejected({ issuer_code: 'ALIX', documents: { ...LEGACY_DOCUMENTS, accepted_at: noon(start) } }), [422, 'ISSUER_MISMATCH', ['issuer_code', 'documents']]);
  assertEquals(await rejected({ documents: { ...LEGACY_DOCUMENTS, accepted_at: noon(start) } }), [422, 'ISSUER_MISMATCH', ['documents']]);
  for (const bad of [{ ...docs, terms_version: 'EA-MM-B2B-2026-01-01-V0.9' }, { ...docs, payment_authorization_version: 'EA-KARTE-2026-12-26-V1.0' }]) assertEquals(await rejected({ documents: bad }), [422, 'ISSUER_MISMATCH', ['documents']]);
  assertEquals(await rejected({ documents: { ...docs, accepted_at: '2027-01-15T11:00:01Z' } }), [422, 'CONTRACT_TERMS_MISMATCH', ['documents']]);
  assertEquals([strict.invoices().length, await strict.deps.store.getContract('doc-0'), strict.state.events.size], [0, null, 0]);
  const made = await receiveContract(strict.deps, contractEvent('doc-1', 'booking', 'direct', start), 'production', start);
  assertEquals((made.body as any).issuer_code, 'MM');
  const c1 = (await strict.deps.store.getContract('doc-1'))!;
  assertEquals([c1.issuer_code, c1.documents], ['MM', { terms_version: 'EA-MM-B2B-2026-12-26-V1.0', payment_authorization_version: 'EA-MM-KARTE-2026-12-26-V1.0', accepted_at: noon(start) }]);
  assertEquals(c1.terms, { issuer_code: 'MM', contracting_party: 'Medi Metropole GmbH', invoice_issuer: 'Medi Metropole GmbH', currency: 'EUR', vat_basis_points: 1900, list_net_minor: 1995, regular_net_minor: 1995, regular_gross_minor: 2374,
    discounted_net_minor: 1895, discounted_gross_minor: 2255, discounted_paid_periods: 12, free_months: 0, initial_term_end: '2028-01-15', renewal_months: 12, notice_months: 3, card_data_stored: false });
  assert(!JSON.stringify(c1).includes('Alix'));
  const w2 = world(ON, CUSTOMERS);
  await receiveContract(w2.deps, contractEvent('doc-2', 'booking-anamnesis', 'direct', start), 'production', start);
  const t2 = (await w2.deps.store.getContract('doc-2'))!;
  assertEquals([t2.documents!.terms_version, t2.terms!.regular_net_minor, t2.terms!.discounted_net_minor, t2.terms!.discounted_paid_periods], [DOCUMENTS.terms_version, 2995, 2845, 12]);
  const w3 = world(ON, CUSTOMERS);
  await receiveContract(w3.deps, contractEvent('doc-3', 'booking-anamnesis', 'free_start', start), 'production', start);
  const t3 = (await w3.deps.store.getContract('doc-3'))!.terms!;
  assertEquals([t3.regular_net_minor, t3.regular_gross_minor, t3.discounted_net_minor, t3.discounted_paid_periods, t3.free_months, t3.initial_term_end], [2995, 3564, null, 0, 3, '2028-04-15']);
  // Keine Kartendaten: der gespeicherte Vertrag enthält nur die Zahlungskennung des Zahlungsdienstes, nie Kartenfelder.
  assert(!/card_number|"pan"|cvc|cvv|iban|exp_month|exp_year|last4|fingerprint/i.test(JSON.stringify(c1)));
});

Deno.test('Widerruf der Zahlungsermächtigung: stoppt künftige Einzüge, Vertrag bleibt aktiv und Zahlung offen, Prüffall; Wiederholung ändert nichts', async () => {
  const w = world(ON, CUSTOMERS), order = 'rev', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([w.invoices().length, w.sent.collections.length, w.state.ledger.length], [2, 1, 1]);
  const ev = { version: VERSION as typeof VERSION, event_type: 'payment_authorization.revoked' as const, event_id: 'evt-rev', order_id: order, revoked_at: noon('2027-02-20') };
  assertEquals(await code(receiveRevocation(w.deps, { ...ev, event_id: 'evt-rev-x', order_id: 'unbekannt' })), 'CONTRACT_NOT_FOUND');
  const r = await receiveRevocation(w.deps, ev);
  assertEquals([r.status, (r.body as any).payment_authorization, (r.body as any).collection_hold, (r.body as any).review_id], [200, 'revoked', true, 'ctr:rev']);
  assertEquals(((await receiveRevocation(w.deps, ev)).body as any).replayed, true);
  assertEquals(await code(receiveRevocation(w.deps, { ...ev, revoked_at: noon('2027-02-21') })), 'IDEMPOTENCY_CONFLICT');
  const c = (await w.deps.store.getContract(order))!;
  assertEquals([c.status, c.end_date, c.collection_hold, c.authorization_revoked, w.state.reviews.filter((x) => x.reason === 'AUTHORIZATION_REVOKED').length], ['active', null, true, true, 1]);
  // Offene Februar-Rate bleibt offen (vertragliche Zahlung); eine noch eingehende Zahlung wird genau einmal gebucht.
  assertEquals(w.period(order, '2027-02-15')!.payment, 'open');
  await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 1, 'succeeded'), '2027-02-22');
  assertEquals([w.period(order, '2027-02-15')!.payment, w.state.ledger.length], ['paid', 2]);
  // Folgemonate: keine neue Rechnung, keine neue Zahlungsanforderung.
  const mar = await selfserviceRun(w.deps, '2027-03-15', false);
  assertEquals([mar.created, mar.items[0].reason, w.invoices().length, w.sent.collections.length], [0, 'CONTRACT_HOLD', 2, 1]);
  // Auch nach gelöster Sperre (Attrappe) gibt es zu einer widerrufenen Ermächtigung nie wieder eine automatische Zahlungsanforderung.
  w.hold(order, false);
  await selfserviceRun(w.deps, '2027-03-15', false);
  assertEquals([w.invoices().length, w.sent.collections.length, w.period(order, '2027-03-15')!.payment], [3, 1, 'open']);
});

// ---- Aussteller je Vertrag (Betreiberentscheidung 26.12.2026): neu ausschließlich Medi Metropole GmbH, Bestand unverändert Alix Lasers GmbH ----
Deno.test('Bestandsvertrag der Alix Lasers GmbH (ohne Ausstellerfeld) läuft nach bisheriger Zuordnung weiter: Rechnung, Zahlung, Widerruf, Kündigung – ohne neue Fassungen, ohne Wechsel des Ausstellers', async () => {
  const legacyCustomer = { id: 'c-alix', number: 'KD-ALIX-1', postal_code: '00001', email: 'rechnung@musterstudio.example', country: 'DE', issuer: 'ALIX' as const };
  const w = world(ON, [...CUSTOMERS, legacyCustomer]), order = 'alt-1', start = '2027-01-15';
  const ev = contractEvent(order, 'booking', 'direct', start);
  const oldDocs = { ...LEGACY_DOCUMENTS, accepted_at: noon(start) };
  w.seedLegacy({ order_id: order, studio_id: ev.studio_id, tariff_code: 'booking', checkout_mode: 'direct', contract_start: start, first_paid_day: ev.first_paid_day, min_term_end: ev.min_term_end,
    cancel_by: ev.cancel_by, billing_party: { ...ev.billing_party, alixwork_customer_number: 'KD-ALIX-1' }, documents: oldDocs, customer: { state: 'matched', customer_id: 'c-alix', customer_number: 'KD-ALIX-1' } });
  // Folgemonat: Rechnung im Bestandskreis (nicht im Kreis der Medi Metropole GmbH), Zahlungsanforderung, Zahlung.
  w.state.periods.set(`ea-ss-${order}-${start}`, { order_id: order, period_start: start, period_end: '2027-02-15', installment_no: 1, price: (await import('../src/pricing.ts')).periodPrice('booking', 'direct', 0)!,
    invoice_id: 'inv-alt-0', number: 'RE-MOCK-ALT-0', invoice_date: start, payment: 'paid', payment_intent_id: pi('alt_0'), collection: 'not_requested', delivery: 'sent', review: [] });
  const run = await selfserviceRun(w.deps, '2027-02-15', false);
  assertEquals([run.created, run.items[0].number?.startsWith('RE-MOCK-'), run.items[0].number?.startsWith('RE-MM-'), run.items[0].collection], [1, true, false, 'accepted']);
  const paid = await receivePayment(w.deps, paymentEvent(order, 'booking', 'direct', start, 1, 'succeeded'), '2027-02-15');
  assertEquals(paid.body.outcome, 'booked');
  // Widerruf und Kündigung wirken wie bisher; Aussteller und gespeicherte Fassungen bleiben unverändert.
  const rev = await receiveRevocation(w.deps, { version: VERSION, event_type: 'payment_authorization.revoked', event_id: 'evt-alt-rev', order_id: order, revoked_at: '2027-02-20T10:00:00Z' });
  assertEquals([rev.status, (rev.body as any).collection_hold], [200, true]);
  const c = (await w.deps.store.getContract(order))!;
  assertEquals([c.issuer_code ?? 'ALIX', c.documents, c.authorization_revoked], ['ALIX', oldDocs, true]);
  // Ein NEUER Vertrag desselben Studios kann nicht daneben entstehen (ein laufender Vertrag je Studio) – und nie unter dem alten Aussteller.
  assertEquals(await code(receiveContract(w.deps, contractEvent('alt-neu', 'booking', 'direct', start, { studio_id: ev.studio_id }), 'production', start)), 'STUDIO_CONTRACT_CONFLICT');
  assertEquals(await code(receiveContract(w.deps, contractEvent('alt-neu-2', 'booking', 'direct', start, { issuer_code: 'ALIX', documents: oldDocs }), 'production', start)), 'ISSUER_MISMATCH');
});

Deno.test('Mandantentrennung in der Vorabprüfung: Kunden der Alix Lasers GmbH sind für Medi Metropole nicht vorhanden – kein Treffer, kein Dublettenverdacht, keine Kundennummer; ohne Aussteller oder ohne eingerichteten Mandanten keine Prüfung', async () => {
  const alix = { id: 'c-alix-9', number: 'KD-ALIX-9', postal_code: '00009', email: 'rechnung@neun.example', country: 'DE', issuer: 'ALIX' as const };
  const w = world(ON, [alix]);
  const party = { company_name: 'Studio Neun (Test) GmbH', street: 'Teststraße 9', postal_code: '00009', city: 'Teststadt', country: 'DE', vat_id: null, invoice_email: 'rechnung@neun.example', alixwork_customer_number: null, company_verified: true };
  const proof = { email: { method: 'otp' as const, address: party.invoice_email, verified_at: '2027-01-15T10:00:00Z' }, company: { method: 'commercial_register' as const, reference: 'HRB 00000 B (Test)', verified_at: '2027-01-15T10:00:00Z' } };
  const req = (over: Record<string, unknown> = {}) => ({ version: VERSION, event_type: 'customer.preflight' as const, event_id: crypto.randomUUID(), studio_id: 'studio-neun', tariff_code: 'booking', checkout_mode: 'direct' as const, billing_party: party, verification: proof, issuer_code: 'MM', ...over });
  // Ohne oder mit anderem Aussteller: abgelehnt, nichts angelegt.
  for (const bad of [{ issuer_code: undefined }, { issuer_code: 'ALIX' }, { issuer_code: 'XX' }]) assertEquals(await code(preflight(w.deps, req(bad) as never)), 'ISSUER_MISMATCH');
  assertEquals(w.customers.length, 1);
  // Die Kundennummer der anderen Gesellschaft ist unbekannt (kein Hinweis, dass es sie dort gibt).
  const foreign = await preflight(w.deps, req({ billing_party: { ...party, alixwork_customer_number: 'KD-ALIX-9' } }) as never);
  assertEquals([foreign.body.payment_release, foreign.body.reason, foreign.body.alixwork_customer_number, foreign.body.customer_id], ['blocked', 'CUSTOMER_NONE', null, null]);
  // Gleiche E-Mail wie ein Alix-Kunde: eigener neuer Kunde der Medi Metropole GmbH, der Alix-Kunde bleibt unberührt.
  const fresh = await preflight(w.deps, req() as never);
  assertEquals([fresh.body.payment_release, fresh.body.customer_created, fresh.body.issuer_code, String(fresh.body.alixwork_customer_number).startsWith('MM-')], ['allowed', true, 'MM', true]);
  assertEquals([w.customers.length, w.customers[0]], [2, alix]);
  // Mandant/Nummernkreise nicht eingerichtet (Stand des echten Projekts): weder Vorabprüfung noch Vertrag.
  w.issuerOff.value = true;
  assertEquals(await code(preflight(w.deps, req() as never)), 'ISSUER_NOT_CONFIGURED');
  assertEquals(await code(receiveContract(w.deps, contractEvent('neun-1', 'booking', 'direct', '2027-01-15'), 'production', '2027-01-15')), 'ISSUER_NOT_CONFIGURED');
  assertEquals([w.state.contracts.size, w.invoices().length], [0, 0]);
});

Deno.test('Zahlungslink Produktion: nur öffentliche Zahlungsseite, Kennung im Fragment, nie die API-Origin', async () => {
  const { actionLinkProblem } = await import('../src/core.ts');
  const now = new Date('2026-12-26T22:00:00Z'), exp = '2026-12-27T10:00:00Z';
  const deps = { eaOrigin: 'https://miimguxbfmzbayledlrm.supabase.co', actionLink: { origin: 'https://www.eanamnese.de', path: '/studio-zahlung' }, now: () => now } as never;
  const frag = '#z=3f2b8a1c-9d4e-4f6a-8b7c-1a2b3c4d5e6f.' + 'A'.repeat(43);
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de/studio-zahlung' + frag, exp), null);
  assertEquals(actionLinkProblem(deps, 'https://miimguxbfmzbayledlrm.supabase.co/studio-zahlung' + frag, exp), 'origin');
  assertEquals(actionLinkProblem(deps, 'https://eanamnese.de/studio-zahlung' + frag, exp), 'origin');
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de.evil.example/studio-zahlung' + frag, exp), 'origin');
  assertEquals(actionLinkProblem(deps, 'https://user@www.eanamnese.de/studio-zahlung' + frag, exp), 'origin');
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de/andere-seite' + frag, exp), 'path');
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de/studio-zahlung?next=https://x.example' + frag, exp), 'path');
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de/studio-zahlung#z=kurz', exp), 'token');
  assertEquals(actionLinkProblem(deps, 'https://www.eanamnese.de/studio-zahlung', exp), 'token');
  assertEquals(actionLinkProblem({ ...(deps as object), actionLink: { origin: 'https://miimguxbfmzbayledlrm.supabase.co', path: '/studio-zahlung' } } as never, 'https://miimguxbfmzbayledlrm.supabase.co/studio-zahlung' + frag, exp), 'origin');
});
