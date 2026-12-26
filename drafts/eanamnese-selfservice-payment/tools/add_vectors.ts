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
  { name: 'preflight_with_verification', note: 'Nachtrag 5: issuer_code "MM" ist Pflicht (ohne oder mit anderem Wert 422 ISSUER_MISMATCH). Additiv (Nachtrag 2): Vorabprüfung mit Nachweisen. Ohne das Feld verification lautet die Antwort immer blocked/EMAIL_NOT_VERIFIED.',
    path: wire.PATHS.preflights, nonce: '00000000-0000-4000-8000-000000000011', parser: 'parsePreflightRequest',
    body: { version: 'ea-selfservice-v1', event_type: 'customer.preflight', event_id: '00000000-0000-4000-8000-000000000110', studio_id: 'studio-ref-0007', tariff_code: 'booking', checkout_mode: 'direct', billing_party: partyNew, verification, issuer_code: 'MM' },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: '00000000-0000-4000-8000-000000000110', preflight_id: '00000000-0000-4000-8000-000000000110', studio_id: 'studio-ref-0007', issuer_code: 'MM',
      verification: { email: 'verified', company: 'verified' }, payment_release: 'allowed', reason: null,
      customer_id: '<uuid des Kunden im Kundenbestand der Medi Metropole GmbH>', alixwork_customer_number: '<bestätigte Kundennummer der Medi Metropole GmbH, im Test z. B. MMTEST-KD-2027-00042>', customer_created: true, review_id: null } } },
  { name: 'preflight_status', note: 'Additiv (Nachtrag 3): gespeicherter Stand einer Vorabprüfung. GET ohne Rumpf; die Idempotenz-Zeile der Signatur ist leer (Kopfzeile Idempotency-Key leer oder weggelassen). Rein lesend: legt nie einen Kunden oder Prüffall an; älter als 24 h → blocked/PREFLIGHT_EXPIRED.',
    method: 'GET', path: wire.preflightStatusPath('00000000-0000-4000-8000-000000000110'), nonce: '00000000-0000-4000-8000-000000000014', parser: null, body: null,
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: '00000000-0000-4000-8000-000000000110', preflight_id: '00000000-0000-4000-8000-000000000110', studio_id: 'studio-ref-0007', issuer_code: 'MM',
      verification: { email: 'verified', company: 'verified' }, evaluated_at: '<Zeitpunkt der letzten Auswertung>', payment_release: 'allowed', reason: null,
      customer_id: '<uuid des AlixWork-Kunden>', alixwork_customer_number: '<bestätigte Kundennummer>', customer_created: true, review_id: null } } },
  { name: 'payment_requires_action_customer_action', note: 'Additiv (Nachtrag 3): Feldname customer_action wird wie action behandelt (gleiche Regeln). Beide Felder zugleich nur mit identischem Inhalt. Die Antwort trägt action und customer_action mit gleichem Inhalt.',
    path: wire.PATHS.payments, nonce: '00000000-0000-4000-8000-000000000015', parser: 'parsePaymentEvent',
    body: { ...pay, event_id: 'evt-ref-requires-action-0002', payment_intent_id: 'pi_test_ref_direct_0001_m2', result: 'requires_action', occurred_at: '2027-02-28T09:00:00Z', failure_code: null,
      customer_action: { url: 'https://eanamnese.example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-ref', expires_at: '2027-03-02T09:00:00Z' } },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-requires-action-0002', replayed: false, order_id: 'ord-ref-direct-0001', period_start: '2027-02-28',
      outcome: 'recorded', reason: null, invoice: null, action: { delivery: 'sent' }, customer_action: { delivery: 'sent' } } } },
  { name: 'payment_requires_action_with_link', note: 'Additiv (Nachtrag 2): Kartenbestätigung nötig; action.url zeigt auf die feste eAnamnese-Origin, ist unerratbar (mind. 32 Zeichen Token) und befristet (höchstens 168 h).',
    path: wire.PATHS.payments, nonce: '00000000-0000-4000-8000-000000000012', parser: 'parsePaymentEvent',
    body: { ...pay, event_id: 'evt-ref-requires-action-0001', payment_intent_id: 'pi_test_ref_direct_0001_m2', result: 'requires_action', occurred_at: '2027-02-28T09:00:00Z', failure_code: null,
      action: { url: 'https://eanamnese.example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS-ref', expires_at: '2027-03-02T09:00:00Z' } },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-requires-action-0001', replayed: false, order_id: 'ord-ref-direct-0001', period_start: '2027-02-28',
      outcome: 'recorded', reason: null, invoice: null, action: { delivery: 'sent' }, customer_action: { delivery: 'sent' } } } },
  { name: 'payment_uncertain', note: 'Additiv (Nachtrag 2): unklarer Ausgang. AlixWork hält den Vertragsmonat (payment=hold) und legt einen Prüffall an; kein neuer Einzug, keine Mahnung, keine Kontosperre.',
    path: wire.PATHS.payments, nonce: '00000000-0000-4000-8000-000000000013', parser: 'parsePaymentEvent',
    body: { ...pay, event_id: 'evt-ref-uncertain-0001', payment_intent_id: null, result: 'uncertain', occurred_at: '2027-02-28T09:05:00Z', failure_code: null },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-uncertain-0001', replayed: false, order_id: 'ord-ref-direct-0001', period_start: '2027-02-28',
      outcome: 'recorded', reason: 'hold', invoice: null, action: null, customer_action: null } } },
  { name: 'contract_direct_with_documents', legacy: 'ISSUER_MISMATCH', note: 'BESTAND (Alix Lasers GmbH) – seit Nachtrag 5 für neue Verträge mit 422 ISSUER_MISMATCH abgelehnt; bleibt nur als Beispiel der Fassungen gespeicherter Bestandsverträge. Additiv (Nachtrag 4): contract.accepted mit den angenommenen Fassungen. Nur die freigegebenen Kennungen werden angenommen; accepted_at der Fassungen nicht nach accepted_at des Vertrags. Keine Texte, keine Kartendaten.',
    path: wire.PATHS.contracts, nonce: '00000000-0000-4000-8000-000000000016', parser: 'parseContractEvent',
    body: (() => { const b = JSON.parse(ref.vectors.find((v: { name: string }) => v.name === 'contract_direct_month_end').body);
      return { ...b, event_id: `${b.event_id}-doc`, order_id: 'ord-ref-direct-0002', studio_id: 'studio-ref-0008', documents: { ...wire.LEGACY_DOCUMENTS, accepted_at: b.accepted_at } }; })(),
    response: { status: 201, note: 'übrige Felder wie bei contract_direct_month_end; GET /contracts/{order_id} trägt danach contract.documents und contract.terms', body: { ok: true, version: 'ea-selfservice-v1', replayed: false, order_id: 'ord-ref-direct-0002', service_channel: 'selfservice' } } },
  ...[['contract_direct_mm', 'contract_direct_month_end', 'ord-ref-mm-direct-0001', 'studio-ref-mm-0001', '00000000-0000-4000-8000-000000000018'], ['contract_free_start_mm', 'contract_free_start_clamped', 'ord-ref-mm-free-0001', 'studio-ref-mm-0002', '00000000-0000-4000-8000-000000000019']].map(([name, from, order, studio, nonce]) => ({
    name, issuer: 'MM', terms_ok: true, note: 'Nachtrag 5: contract.accepted für einen NEUEN Vertrag – Aussteller Medi Metropole GmbH (issuer_code "MM") zusammen mit genau ihren Fassungen (EA-MM-B2B-…, EA-MM-KARTE-…). Preise, Stichtage und Kündigungsfrist unverändert wie im Beispiel ' + from + '.',
    path: wire.PATHS.contracts, nonce, parser: 'parseContractEvent',
    body: (() => { const b = JSON.parse(ref.vectors.find((v: { name: string }) => v.name === from).body);
      return { ...b, event_id: `${b.event_id}-mm`, order_id: order, studio_id: studio, issuer_code: 'MM', documents: { ...wire.DOCUMENTS, accepted_at: b.accepted_at } }; })(),
    response: { status: 201, note: 'übrige Felder wie bei ' + from + '; die Antwort und GET /contracts/{order_id} tragen issuer_code "MM"', body: { ok: true, version: 'ea-selfservice-v1', replayed: false, order_id: order, service_channel: 'selfservice', issuer_code: 'MM' } },
  })),
  { name: 'payment_authorization_revoked', note: 'Additiv (Nachtrag 4): Widerruf der Zahlungsermächtigung. AlixWork sperrt künftige automatische Einzüge dieses Vertrags und legt einen Prüffall an; Vertrag bleibt aktiv, offene Rechnungen bleiben offen, keine Erstattung, Mahnung oder Kontosperre.',
    path: wire.PATHS.authorizations, nonce: '00000000-0000-4000-8000-000000000017', parser: 'parseRevocationEvent',
    body: { version: 'ea-selfservice-v1', event_type: 'payment_authorization.revoked', event_id: 'evt-ref-revoked-0001', order_id: 'ord-ref-direct-0001', revoked_at: '2027-03-05T10:00:00Z' },
    response: { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: 'evt-ref-revoked-0001', replayed: false, order_id: 'ord-ref-direct-0001', payment_authorization: 'revoked', collection_hold: true, review_id: 'ctr:ord-ref-direct-0001' } } },
];
ref.vectors = ref.vectors.filter((v: { name: string }) => !add.some((a) => a.name === v.name));
for (const a of add as { name: string; note: string; terms_ok?: boolean; issuer?: string; legacy?: string; method?: string; path: string; nonce: string; parser: string | null; body: Record<string, unknown> | null; response: unknown }[]) {
  const keyId = 'ss-in-sandbox-v1', method = a.method ?? 'POST', body = a.body ? JSON.stringify(a.body) : '', bytes = new TextEncoder().encode(body), eventId = a.body ? String(a.body.event_id) : '';
  const hash = await wire.sha256Hex(bytes);
  ref.vectors.push({
    name: a.name, note: a.note, direction: 'eAnamnese → AlixWork', method, origin: AW, path: a.path,
    headers: { 'X-EA-SS-Version': wire.VERSION, 'X-EA-SS-Key-Id': keyId, 'X-EA-SS-Timestamp': TS, 'X-EA-SS-Nonce': a.nonce, 'Idempotency-Key': eventId,
      'X-EA-SS-Signature': await wire.sign(ref.fake_secrets[keyId], { keyId, method, origin: AW, path: a.path, timestamp: TS, nonce: a.nonce, eventId, body: bytes }) },
    body, body_sha256: hash, signing_lines: [wire.VERSION, keyId, method, AW, a.path, TS, a.nonce, eventId, hash], expect: a.parser ? { parser: a.parser, ok: true, ...(a.terms_ok ? { terms_ok: true } : {}), ...(a.issuer ? { issuer: a.issuer } : {}), ...(a.legacy ? { legacy_rejected_with: a.legacy } : {}) } : {}, example_response: a.response,
  });
}
ref.preflight_blocked_example = { status: 200, body: { ok: true, version: 'ea-selfservice-v1', event_id: '<event_id>', preflight_id: '<event_id>', studio_id: '<studio_id>', issuer_code: 'MM', verification: { email: 'verified', company: 'verified' }, payment_release: 'blocked', reason: 'DUPLICATE_SUSPECTED',
  customer_id: null, alixwork_customer_number: null, customer_created: false, review_id: 'cust:MM|<studio_id>' } };
ref.preflight_reasons = ['EMAIL_NOT_VERIFIED', 'COMPANY_NOT_VERIFIED', 'TAX_REVIEW_REQUIRED', 'LEGACY_CONTRACT_EXISTS', 'CUSTOMER_NONE', 'CUSTOMER_AMBIGUOUS', 'DUPLICATE_SUSPECTED', 'EMAIL_CONFLICT', 'VAT_CONFLICT',
  'CUSTOMER_DATA_CONFLICT', 'CUSTOMER_LINKED_TO_OTHER_STUDIO', 'CUSTOMER_TENANT_BLOCKED', 'NO_RECIPIENT', 'NUMBER_RANGE_CONFLICT', 'REVIEW_REJECTED', 'PREFLIGHT_EXPIRED', 'CUSTOMER_NOT_CONFIRMED', 'ISSUER_MISMATCH', 'ISSUER_NOT_CONFIGURED', 'STUDIO_CONTRACT_EXISTS'];
ref.verification_values = { email: ['verified', 'missing', 'mismatch', 'stale'], company: ['verified', 'missing', 'stale', 'unconfirmed', 'invalid', 'unavailable'] };
ref.documents = { ...wire.DOCUMENTS, issuer_code: 'MM', approval: 'Betreiberentscheidung 26.12.2026 (20:46 UTC): Fassungen der Medi Metropole GmbH für neue Verträge – nicht rechtlich geprüft' };
ref.legacy_documents = { ...wire.LEGACY_DOCUMENTS, issuer_code: 'ALIX', note: 'Bestand (Alix Lasers GmbH): bleiben an gespeicherten Verträgen; für neue Verträge abgelehnt (422 ISSUER_MISMATCH)' };
ref.issuer_rule = {
  decided: 'Betreiberentscheidung 26.12.2026, 20:46 UTC: für ausschließlich NEUE Selfservice-Verträge ist Medi Metropole GmbH alleinige Vertragspartnerin und Rechnungsausstellerin; Bestandsverträge bleiben unverändert bei der Alix Lasers GmbH',
  new_contract_issuer_code: 'MM', fields: { 'customer.preflight': 'issuer_code (Pflicht, "MM")', 'contract.accepted': 'issuer_code (Pflicht, "MM") + documents (Pflicht, Fassungen der Medi Metropole GmbH)' },
  errors: { ISSUER_MISMATCH: '422 – Aussteller fehlt/ist ein anderer oder die Fassungen gehören nicht zu ihm; fields nennt issuer_code und/oder documents', ISSUER_NOT_CONFIGURED: '403 – Mandant, Freigabe oder Nummernkreise des Ausstellers fehlen in dieser Umgebung; nichts wird geprüft oder angelegt' },
  responses: 'issuer_code steht in den Antworten von preflights (POST/GET), contracts (POST) und im Vertragsstand (GET); Bestandsverträge melden "ALIX"',
  unchanged: 'Preise, Rabatt, Gratismonate, Laufzeit, Verlängerung, Stichtage und Kündigungsfrist (schedule, cancel_by_rule) sind unverändert',
  superseded_vectors: ['preflight', 'contract_direct_month_end', 'contract_free_start_clamped', 'contract_direct_with_documents'],
};
ref.run_block_reasons = [...new Set([...(ref.run_block_reasons ?? []), 'ISSUER_NOT_CONFIGURED', 'ISSUER_TENANT_CHANGED', 'NUMBER_RANGE_NOT_RELEASED', 'CUSTOMER_TENANT_MISMATCH'])];
for (const v of ref.vectors) if (['preflight', 'contract_direct_month_end', 'contract_free_start_clamped'].includes(v.name)) {
  v.expect = { ...v.expect, legacy_rejected_with: 'ISSUER_MISMATCH' };
  if (!String(v.note ?? '').startsWith('BESTAND')) v.note = `BESTAND (ohne issuer_code) – seit Nachtrag 5 mit 422 ISSUER_MISMATCH abgelehnt; Signatur, Preise und Stichtage bleiben gültige Rechenbeispiele. ${v.note ?? ''}`.trim();
}
// Stichtagsbeispiele zur Kündigungsfrist (Betreiberentscheidung 26.12.2026): an Monatsenden gilt der spätere Tag.
const scheduleAdd = [
  { checkout_mode: 'direct', contract_start: '2026-12-31', first_paid_day: '2026-12-31', paid_period_starts: ['2026-12-31', '2027-01-31', '2027-02-28'], min_term_end_exclusive: '2027-12-31', cancel_by_last_day: '2027-09-30' },
  { checkout_mode: 'free_start', contract_start: '2026-01-31', first_paid_day: '2026-04-30', paid_period_starts: ['2026-04-30', '2026-05-31', '2026-06-30'], min_term_end_exclusive: '2027-04-30', cancel_by_last_day: '2027-01-30' },
  { checkout_mode: 'direct', contract_start: '2026-12-26', first_paid_day: '2026-12-26', paid_period_starts: ['2026-12-26', '2027-01-26', '2027-02-26'], min_term_end_exclusive: '2027-12-26', cancel_by_last_day: '2027-09-25' },
  { checkout_mode: 'direct', contract_start: '2028-02-29', first_paid_day: '2028-02-29', paid_period_starts: ['2028-02-29', '2028-03-29', '2028-04-29'], min_term_end_exclusive: '2029-02-28', cancel_by_last_day: '2028-11-28' },
];
ref.schedule = [...ref.schedule.filter((s: { checkout_mode: string; contract_start: string }) => !scheduleAdd.some((a) => a.checkout_mode === s.checkout_mode && a.contract_start === s.contract_start)), ...scheduleAdd];
ref.cancel_by_rule = {
  decided: 'Betreiberentscheidung 26.12.2026: an Monatsenden gilt der spätere, kundenfreundlichere Tag',
  formula: 'E = addMonths(contract_start, n) (exklusiv); L = E − 1 Tag; cancel_by = max(addDays(addMonths(contract_start, n − 3), −1), addMonths(L, −3))',
  n: 'Erstlaufzeit 12 (direct) bzw. 15 (free_start) Vertragsmonate, jede Verlängerung + 12; immer vom ursprünglichen contract_start',
  renewal_examples: [
    { checkout_mode: 'direct', contract_start: '2026-12-31', end_date_exclusive: '2028-12-31', cancel_by_last_day: '2028-09-30' },
    { checkout_mode: 'free_start', contract_start: '2026-01-31', end_date_exclusive: '2028-04-30', cancel_by_last_day: '2028-01-30' },
  ],
};
ref.run_block_reasons = ['PREDECESSOR_UNRESOLVED', 'CONTRACT_HOLD', 'BACKLOG_REVIEW'];
ref.invalid_actions = [
  { name: 'fremde_origin', url: 'https://example.invalid/pay/confirm/Zk3vQ9xT2mN8pL5rW1yB7cD4fH6jK0aS', expect: '400 INVALID_INPUT [action]' },
  { name: 'kein_unerratbarer_anteil', url: 'https://eanamnese.example.invalid/pay/confirm/123', expect: '400 INVALID_INPUT [action]' },
  { name: 'action_ohne_requires_action', note: 'action bei jedem anderen result', expect: '400 INVALID_INPUT [action]' },
];
await Deno.writeTextFile(file, JSON.stringify(ref, null, 2) + '\n');
console.log(ref.vectors.map((v: { name: string }) => v.name).join(', '));
