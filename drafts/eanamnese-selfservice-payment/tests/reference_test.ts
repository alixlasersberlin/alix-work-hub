// Referenzbeispiele für die gemeinsame Integration (reference/vectors.json): feste, künstliche Werte, die beide Projekte nachrechnen können.
// GEMOCKT wie alle Entwurfstests: kein Netz, keine Datenbank, keine echten Schlüssel.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { contractProblems, issuerProblems, preflight, receiveContract, receivePayment, selfserviceRun } from '../src/core.ts';
import { contractTerms, noticeDeadline, paidPeriod } from '../src/schedule.ts';
import * as wire from '../src/wire.ts';
import { world } from './memory_store.ts';
import { contractEvent, CUSTOMERS, paymentEvent } from './helpers.ts';

const ref = JSON.parse(await Deno.readTextFile(new URL('../reference/vectors.json', import.meta.url)));
const ON = { enabled: true, collection_enabled: true };
const SCHEDULE_FINGERPRINT = 'a49c81100a28846971a2f26bb6f9fc75c74483a0a475f97ac8426bb1652b5240';

Deno.test('Referenz: neun Signaturzeilen, vier Schlüssel und beide realen Basispfade ergeben genau die festgehaltenen Signaturen', async () => {
  assertEquals(Object.keys(ref.fake_secrets).sort(), Object.keys(wire.KEYS).sort());
  assertEquals([wire.BASE, wire.EA_BASE], ['/functions/v1/eanamnese-api/v1/selfservice', '/functions/v1/selfservice-alixwork-collect']);
  assertEquals(ref.vectors.length, 16);
  for (const v of ref.vectors) {
    const h = v.headers, body = new TextEncoder().encode(v.body);
    assertEquals(v.signing_lines.length, 9, v.name);
    assertEquals(v.signing_lines, [wire.VERSION, h['X-EA-SS-Key-Id'], v.method, v.origin, v.path, h['X-EA-SS-Timestamp'], h['X-EA-SS-Nonce'], h['Idempotency-Key'], await wire.sha256Hex(body)], v.name);
    const signature = await wire.sign(ref.fake_secrets[h['X-EA-SS-Key-Id']], { keyId: h['X-EA-SS-Key-Id'], method: v.method, origin: v.origin, path: v.path, timestamp: h['X-EA-SS-Timestamp'], nonce: h['X-EA-SS-Nonce'], eventId: h['Idempotency-Key'], body });
    assertEquals(signature, h['X-EA-SS-Signature'], v.name);
    assertEquals(new URL(v.origin).hostname.endsWith('.example.invalid'), true, v.name);
    assertEquals(v.path.startsWith(wire.KEYS[h['X-EA-SS-Key-Id']].direction === 'inbound' ? wire.BASE : wire.EA_BASE), true, v.name);
    if (v.expect.parser) {
      const parsed = (wire as unknown as Record<string, (raw: unknown) => { ok: boolean; data?: unknown }>)[v.expect.parser](JSON.parse(v.body));
      assertEquals(parsed.ok, true, v.name);
      if (v.expect.terms_ok) assertEquals(contractProblems(parsed.data as wire.ContractEvent), [], v.name);
      // Aussteller: neue Beispiele (MM) erfüllen die Regel, Bestandsbeispiele werden mit ISSUER_MISMATCH abgelehnt.
      if (v.expect.issuer === 'MM') assertEquals(issuerProblems(parsed.data as wire.ContractEvent), [], v.name);
      if (v.expect.legacy_rejected_with && v.expect.parser === 'parseContractEvent') assert(issuerProblems(parsed.data as wire.ContractEvent).length > 0, v.name);
      if (v.expect.legacy_rejected_with && v.expect.parser === 'parsePreflightRequest') assertEquals((parsed.data as wire.PreflightRequest).issuer_code, undefined, v.name);
    }
  }
  const status = ref.vectors.find((v: { name: string }) => v.name === 'collection_status');
  assertEquals([status.method, status.body, status.path], ['GET', '', '/functions/v1/selfservice-alixwork-collect/payment-collections/col%3Aord-ref-direct-0001%3A2027-02-28']);
  // Nachtrag 3: gespeicherter Stand der Vorabprüfung – GET ohne Rumpf, leere Idempotenz-Zeile; customer_action gleichbedeutend mit action.
  const pre = ref.vectors.find((v: { name: string }) => v.name === 'preflight_status');
  assertEquals([pre.method, pre.body, pre.headers['Idempotency-Key'], pre.signing_lines[7], pre.path], ['GET', '', '', '', '/functions/v1/eanamnese-api/v1/selfservice/preflights/00000000-0000-4000-8000-000000000110']);
  const alias = wire.parsePaymentEvent(JSON.parse(ref.vectors.find((v: { name: string }) => v.name === 'payment_requires_action_customer_action').body));
  assertEquals(alias.ok && alias.data.action, { url: 'https://eanamnese.example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-ref', expires_at: '2027-03-02T09:00:00Z' });
});

Deno.test('payment.result ohne Zahlungskennung: nur bei failed + not_created, sonst abgelehnt; kein zweiter Einzug, keine Buchung', async () => {
  for (const bad of ref.invalid_payment_results) assertEquals(wire.parsePaymentEvent(bad.payload), { ok: false, code: 'INVALID_INPUT', fields: bad.expect_fields }, bad.name);
  const w = world(ON, CUSTOMERS), order = 'nc', start = '2027-01-15';
  await receiveContract(w.deps, contractEvent(order, 'booking', 'direct', start), 'production', start);
  await selfserviceRun(w.deps, '2027-02-15', false);
  const event = paymentEvent(order, 'booking', 'direct', start, 1, 'failed', { payment_intent_id: null, failure_code: 'not_created' });
  assertEquals(wire.parsePaymentEvent(event).ok, true);
  const res = await receivePayment(w.deps, event, '2027-02-15');
  assertEquals([res.body.outcome, w.period(order, '2027-02-15')!.payment, w.period(order, '2027-02-15')!.payment_intent_id], ['recorded', 'failed', null]);
  for (const day of ['2027-02-16', '2027-02-20']) await selfserviceRun(w.deps, day, false);
  assertEquals([w.invoices().length, w.sent.collections.length, w.state.ledger.length], [2, 1, 1]);
});

Deno.test('Stichtag immer vom ursprünglichen contract_start: 30.11. → 28.02. → 30.03.; min_term_end exklusiv, cancel_by letzter Zugangstag', () => {
  for (const s of ref.schedule) {
    const t = contractTerms(s.checkout_mode, s.contract_start);
    assertEquals([t.first_paid_day, t.min_term_end, t.cancel_by], [s.first_paid_day, s.min_term_end_exclusive, s.cancel_by_last_day]);
    assertEquals([0, 1, 2].map((k) => paidPeriod(s.checkout_mode, s.contract_start, k).period_start), s.paid_period_starts);
    assertEquals(noticeDeadline(s.checkout_mode, s.contract_start, s.min_term_end_exclusive), s.cancel_by_last_day);
    // Dienstperioden: Beginn inklusiv, Ende exklusiv = Beginn der nächsten Periode.
    assertEquals(paidPeriod(s.checkout_mode, s.contract_start, 0).period_end, s.paid_period_starts[1]);
  }
  assertEquals(ref.schedule.length, 6);
  for (const r of ref.cancel_by_rule.renewal_examples) assertEquals(noticeDeadline(r.checkout_mode, r.contract_start, r.end_date_exclusive), r.cancel_by_last_day);
});

Deno.test('Vorabprüfung (Attrappe): ohne Nachweise immer blocked; mit Nachweisen und eindeutiger Zuordnung allowed samt bestätigter Kundennummer', async () => {
  const w = world(ON, CUSTOMERS);
  const base = JSON.parse(ref.vectors.find((v: { name: string }) => v.name === 'preflight').body) as wire.PreflightRequest;
  const proof: wire.Verification = { email: { method: 'otp', address: base.billing_party.invoice_email, verified_at: '2027-01-15T10:00:00Z' }, company: { method: 'commercial_register', reference: 'HRB 00000 B (Test)', verified_at: '2027-01-15T10:00:00Z' } };
  const ask = async (party: Partial<wire.BillingParty>, verification: wire.Verification | null = proof) => (await preflight(w.deps, { ...base, issuer_code: 'MM', billing_party: { ...base.billing_party, ...party }, verification })).body;
  // v1-Beispiel ohne das additive Feld verification: nie eine Freigabe.
  assertEquals(await ask({}, null).then((b) => [b.payment_release, b.reason, b.alixwork_customer_number]), ['blocked', 'EMAIL_NOT_VERIFIED', null]);
  assertEquals(await ask({}).then((b) => [b.payment_release, b.reason, b.alixwork_customer_number, b.customer_created]), ['allowed', null, 'KD-TEST-2001', false]);
  assertEquals(await ask({ alixwork_customer_number: 'KD-UNBEKANNT' }).then((b) => [b.payment_release, b.reason]), ['blocked', 'CUSTOMER_NONE']);
  assertEquals(await ask({ postal_code: '99999' }).then((b) => [b.payment_release, b.reason]), ['blocked', 'CUSTOMER_AMBIGUOUS']);
  // Das Kennzeichen des Absenders allein genügt nie – und ohne es hilft auch ein Nachweis nicht.
  assertEquals(await ask({ company_verified: false }).then((b) => [b.payment_release, b.reason]), ['blocked', 'COMPANY_NOT_VERIFIED']);
  assertEquals(await ask({}, { ...proof, email: { ...proof.email, address: 'anders@x.example' } }).then((b) => b.reason), 'EMAIL_NOT_VERIFIED');
  assertEquals(await ask({}, { ...proof, email: { ...proof.email, verified_at: '2026-11-01T10:00:00Z' } }).then((b) => b.reason), 'EMAIL_NOT_VERIFIED');
  assertEquals(await ask({ country: 'AT' }).then((b) => [b.payment_release, b.reason]), ['blocked', 'TAX_REVIEW_REQUIRED']);
  assertEquals(await ask({ alixwork_customer_number: 'KD-TEST-OHNE-MAIL', postal_code: '00004' }).then((b) => [b.payment_release, b.reason]), ['blocked', 'NO_RECIPIENT']);
  assertEquals([w.state.contracts.size, w.state.events.size, w.invoices().length], [0, 0, 0]);
  assertEquals(wire.parsePreflightRequest({ ...base, patient_id: 'x' }), { ok: false, code: 'FORBIDDEN_DATA', fields: [] });
  for (const v of ref.vectors.filter((x: { example_response?: unknown }) => x.example_response)) assertEquals(typeof v.example_response.body.ok, 'boolean', v.name);
});

Deno.test('Gemeinsamer Preis- und Stichtagsvektor unverändert: Stichtage, Kündigungsfrist und Preise der Referenz sind byteweise dieselben wie vor dem Ausstellerwechsel; neue Verträge (MM) rechnen identisch', async () => {
  const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v);
  // Fingerabdruck der Blöcke schedule + cancel_by_rule im Stand ceae0dad (vor Nachtrag 5).
  assertEquals(await wire.sha256Hex(canon({ cancel_by_rule: ref.cancel_by_rule, schedule: ref.schedule })), SCHEDULE_FINGERPRINT);
  const mm = ref.vectors.filter((v: { expect: { issuer?: string } }) => v.expect.issuer === 'MM');
  assertEquals(mm.length, 2);
  for (const v of mm) {
    const b = JSON.parse(v.body) as wire.ContractEvent, old = JSON.parse(ref.vectors.find((x: { name: string }) => x.name === (b.checkout_mode === 'direct' ? 'contract_direct_month_end' : 'contract_free_start_clamped')).body) as wire.ContractEvent;
    // Bis auf Kennungen, Aussteller und Fassungen ist die Meldung identisch: gleiche Preise, Stichtage, Fristen.
    const strip = ({ event_id: _e, order_id: _o, studio_id: _s, issuer_code: _i, documents: _d, ...rest }: wire.ContractEvent) => rest;
    assertEquals(strip(b), strip(old), v.name);
    assertEquals([b.issuer_code, b.documents?.terms_version, b.documents?.payment_authorization_version], ['MM', 'EA-MM-B2B-2026-12-26-V1.0', 'EA-MM-KARTE-2026-12-26-V1.0']);
  }
  assertEquals([ref.documents.terms_version, ref.legacy_documents.terms_version, ref.issuer_rule.new_contract_issuer_code], ['EA-MM-B2B-2026-12-26-V1.0', 'EA-B2B-2026-12-26-V1.0', 'MM']);
});
