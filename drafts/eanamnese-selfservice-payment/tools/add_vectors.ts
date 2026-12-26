// Ergänzt reference/vectors.json um die additiven Beispiele des Nachtrags 2 (Nachweise, Zahlungslink, unklarer Ausgang) und um Antwortbeispiele.
// Deterministisch: feste Kennungen, Zeitstempel und künstliche Schlüssel aus der Datei selbst. Aufruf: deno run --allow-read --allow-write tools/add_vectors.ts
import * as wire from '../src/wire.ts';
const file = new URL('../reference/vectors.json', import.meta.url);
const ref = JSON.parse(await Deno.readTextFile(file));
const AW = ref.origins.alixwork, TS = '1800000000';
const partyNew = { company_name: 'Neustudio (Test) GmbH', street: 'Beispielweg 7', postal_code: '00007', city: 'Teststadt', country: 'DE', vat_id: null,
  invoice_email: 'rechnung@neustudio.example.invalid', alixwork_customer_number: null, company_verified: true };
const verification = { email: { method: 'otp', address: 'rechnung@neustudio.example.invalid', verified_at: '2027-01-15T07:00:00Z' },
  company: { method: 'commercial_register', reference: 'HRB 00000 B (Test)', verified_at: '2027-01-15T07:00:00Z' } };
const pay = { version: 'ea-selfservice-v1', event_type: 'payment.result', order_id: 'ord-ref-direct-0001', period_start: '2027-02-28', period_end: '2027-03-31',
  collection_id: 'col:ord-ref-direct-0001:2027-02-28', invoice_id: '00000000-0000-4000-8000-00000000f001', amount_minor: 3386, currency: 'EUR' };
const add = [
  { name: 'preflight_with_verification', note: 'Additiv (Nachtrag 2): Vorabprüfung mit Nachweisen. Ohne das Feld verification lautet die Antwort immer blocked/EMAIL_NOT_VERIFIED.',
    path: wire.PATHS.preflights, nonce: '00000000-0000-4000-8000-000000000011', parser: 'parsePreflightRequest',
    body: { version: 'ea-selfservice-v1', event_type: 'customer.preflight', event_id: '00000000-0000-4000-8000-000000000110', studio_id: 'studio-ref-0007', tariff_code: 'booking', checkout_mode: 'direct', billing_party: partyNew, verification },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: '00000000-0000-4000-8000-000000000110', studio_id: 'studio-ref-0007', payment_release: 'allowed', reason: null,
      customer_id: '<uuid des AlixWork-Kunden>', alixwork_customer_number: '<bestätigte Kundennummer, z. B. KD-2027-00042>', customer_created: true, review_id: null } } },
  { name: 'payment_requires_action_with_link', note: 'Additiv (Nachtrag 2): Kartenbestätigung nötig; action.url zeigt auf die feste eAnamnese-Origin, ist unerratbar (mind. 32 Zeichen Token) und befristet (höchstens 168 h).',
    path: wire.PATHS.payments, nonce: '00000000-0000-4000-8000-000000000012', parser: 'parsePaymentEvent',
    body: { ...pay, event_id: 'evt-ref-requires-action-0001', payment_intent_id: 'pi_test_ref_direct_0001_m2', result: 'requires_action', occurred_at: '2027-02-28T09:00:00Z', failure_code: null,
      action: { url: 'https://eanamnese.example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-ref', expires_at: '2027-03-02T09:00:00Z' } },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-requires-action-0001', replayed: false, order_id: 'ord-ref-direct-0001', period_start: '2027-02-28',
      outcome: 'recorded', reason: null, invoice: null, action: { delivery: 'sent' } } } },
  { name: 'payment_uncertain', note: 'Additiv (Nachtrag 2): unklarer Ausgang. AlixWork hält den Vertragsmonat (payment=hold) und legt einen Prüffall an; kein neuer Einzug, keine Mahnung, keine Kontosperre.',
    path: wire.PATHS.payments, nonce: '00000000-0000-4000-8000-000000000013', parser: 'parsePaymentEvent',
    body: { ...pay, event_id: 'evt-ref-uncertain-0001', payment_intent_id: null, result: 'uncertain', occurred_at: '2027-02-28T09:05:00Z', failure_code: null },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-uncertain-0001', replayed: false, order_id: 'ord-ref-direct-0001', period_start: '2027-02-28',
      outcome: 'recorded', reason: 'hold', invoice: null, action: null } } },
];
ref.vectors = ref.vectors.filter((v: { name: string }) => !add.some((a) => a.name === v.name));
for (const a of add) {
  const keyId = 'ss-in-sandbox-v1', body = JSON.stringify(a.body), bytes = new TextEncoder().encode(body), eventId = a.body.event_id;
  const hash = await wire.sha256Hex(bytes);
  ref.vectors.push({
    name: a.name, note: a.note, direction: 'eAnamnese → AlixWork', method: 'POST', origin: AW, path: a.path,
    headers: { 'X-EA-SS-Version': wire.VERSION, 'X-EA-SS-Key-Id': keyId, 'X-EA-SS-Timestamp': TS, 'X-EA-SS-Nonce': a.nonce, 'Idempotency-Key': eventId,
      'X-EA-SS-Signature': await wire.sign(ref.fake_secrets[keyId], { keyId, method: 'POST', origin: AW, path: a.path, timestamp: TS, nonce: a.nonce, eventId, body: bytes }) },
    body, body_sha256: hash, signing_lines: [wire.VERSION, keyId, 'POST', AW, a.path, TS, a.nonce, eventId, hash], expect: { parser: a.parser, ok: true }, example_response: a.response,
  });
}
ref.preflight_blocked_example = { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: '<event_id>', studio_id: '<studio_id>', payment_release: 'blocked', reason: 'DUPLICATE_SUSPECTED',
  customer_id: null, alixwork_customer_number: null, customer_created: false, review_id: 'cust:<studio_id>' } };
ref.preflight_reasons = ['EMAIL_NOT_VERIFIED', 'COMPANY_NOT_VERIFIED', 'TAX_REVIEW_REQUIRED', 'LEGACY_CONTRACT_EXISTS', 'CUSTOMER_NONE', 'CUSTOMER_AMBIGUOUS', 'DUPLICATE_SUSPECTED', 'EMAIL_CONFLICT', 'VAT_CONFLICT',
  'CUSTOMER_DATA_CONFLICT', 'CUSTOMER_LINKED_TO_OTHER_STUDIO', 'CUSTOMER_TENANT_BLOCKED', 'NO_RECIPIENT', 'NUMBER_RANGE_CONFLICT', 'REVIEW_REJECTED'];
ref.invalid_actions = [
  { name: 'fremde_origin', url: 'https://example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS', expect: '400 INVALID_INPUT [action]' },
  { name: 'kein_unerratbarer_anteil', url: 'https://eanamnese.example.invalid/pay/confirm/123', expect: '400 INVALID_INPUT [action]' },
  { name: 'action_ohne_requires_action', note: 'action bei jedem anderen result', expect: '400 INVALID_INPUT [action]' },
];
await Deno.writeTextFile(file, JSON.stringify(ref, null, 2) + '\n');
console.log(ref.vectors.map((v: { name: string }) => v.name).join(', '));
