// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/core.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT (gesperrter Entwurfsordner). Selfservice-Verträge: eigener Servicekanal neben dem bestehenden Kalendermonatslauf.
// Der bestehende Lauf (prod.ts/billingRun, ea_prod_issue_at) wird weder aufgerufen noch verändert.
import { dueIndex, noticeDeadline, paidIndexOf, paidPeriod, contractTerms, berlinDate, type Mode } from './schedule.ts';
import { periodPrice, tariffOf, VAT_BASIS_POINTS, type PeriodPrice } from './pricing.ts';
import { ISSUERS, issuerOf, LEGACY_ISSUER, NEW_CONTRACT_ISSUER, type IssuerCode } from './issuer.ts';
import { ApiError, canonicalJson, collectionId, sha256Hex, VERSION, type BillingParty, type AcceptedDocuments, type RevocationEvent, type CancellationEvent, type CollectionRequest, type ContractEvent, type PaymentEvent, type PaymentResult, type PreflightRequest, type Verification } from './wire.ts';

export const SELFSERVICE_SOURCE = 'eanamnese:selfservice';
/** Rechnungsschlüssel: genau eine Rechnung je Bestellung und Vertragsmonat; kann nie mit dem Bestandsschlüssel ea-<Vertrag>-<JJJJ-MM> zusammenfallen. */
export const invoiceKey = (orderId: string, periodStart: string) => `ea-ss-${orderId}-${periodStart}`;

export type Settings = { enabled: boolean; collection_enabled: boolean; earliest_contract_start: string | null; /** ohne angenommene Fassungen kein Vertrag (vor Live-Betrieb Pflicht) */ documents_required?: boolean };
export const DEFAULT_SETTINGS: Settings = { enabled: false, collection_enabled: false, earliest_contract_start: null };

export type CustomerState = { state: 'matched'; customer_id: string; customer_number?: string } | { state: 'review_required'; reason: string };
export type ContractInput = {
  order_id: string; studio_id: string; tariff_code: string; checkout_mode: Mode;
  contract_start: string; first_paid_day: string; min_term_end: string; cancel_by: string; billing_party: BillingParty;
  /** angenommene Fassungen laut Meldung (null = nicht gemeldet) und die von AlixWork selbst berechneten Vertragsdaten zum Abschluss */
  documents?: AcceptedDocuments | null; terms?: ContractTermsRecord;
  /** Aussteller/Vertragspartner; bei der Annahme gesetzt und danach unveränderlich. Fehlt das Feld, ist der Vertrag Bestand (ALIX). */
  issuer_code?: IssuerCode;
};
export type ContractTermsRecord = {
  issuer_code?: IssuerCode; contracting_party: string; invoice_issuer: string; currency: 'EUR'; vat_basis_points: number;
  list_net_minor: number; regular_net_minor: number; regular_gross_minor: number;
  discounted_net_minor: number | null; discounted_gross_minor: number | null; discounted_paid_periods: number; free_months: number;
  initial_term_end: string; renewal_months: 12; notice_months: 3; card_data_stored: false;
};
export type Contract = ContractInput & { env: 'sandbox' | 'production'; customer: CustomerState; status: 'active' | 'cancelled'; end_date: string | null; /** Sperre weiterer Einzüge (Super Admin oder Widerruf der Zahlungsermächtigung) */ collection_hold?: boolean; authorization_revoked?: boolean };
export type PaymentState = 'open' | 'paid' | 'failed' | 'requires_action' | 'hold' | 'refund_review' | 'dispute_open' | 'dispute_lost';
export type CollectionState = 'not_requested' | 'requested' | 'accepted' | 'rejected' | 'uncertain' | 'hold';
export type DeliveryState = 'not_sent' | 'sending' | 'sent' | 'failed' | 'uncertain';
export type Period = {
  order_id: string; period_start: string; period_end: string; installment_no: number; price: PeriodPrice;
  invoice_id: string; number: string; invoice_date: string; payment: PaymentState; payment_intent_id: string | null; paid_on?: string | null;
  collection: CollectionState; delivery: DeliveryState; review: string[];
};
/** Belegdaten für PDF und Mail; der Zahlungsstand stammt aus dem Vertragsmonat. */
export type InvoiceDocument = {
  invoice_id: string; order_id: string; number: string; invoice_date: string; period_start: string; period_end: string; installment_no: number; price: PeriodPrice;
  customer_name: string; customer_number: string; billing_address: Record<string, unknown> | null; recipient: string | null;
  payment: PaymentState; paid_on: string | null; simulation: boolean;
  /** Aussteller des Belegs laut gespeichertem Vertrag; fehlt er, ist der Beleg Bestand (ALIX). */
  issuer_code?: IssuerCode;
};

/** Ergebnis der serverseitigen Auswertung der Nachweise; nur 'verified' in beiden Feldern erlaubt eine Zuordnung oder Anlage. */
export type Checks = { email: 'verified' | 'missing' | 'mismatch' | 'stale'; company: 'verified' | 'missing' | 'stale' | 'unconfirmed' | 'invalid' | 'unavailable' };
export type ResolveOutcome =
  | { outcome: 'allowed'; customer_id: string; customer_number: string; created: boolean }
  | { outcome: 'blocked'; reason: string; review_id: string | null }
  | { outcome: 'disabled' } | { outcome: 'idempotency_conflict' } | { outcome: 'issuer_rejected' } | { outcome: 'issuer_not_configured' };
/** Gespeicherter Stand einer Vorabprüfung; rein lesend. */
export type PreflightState =
  | { outcome: 'allowed'; studio_id: string; checks: Checks; evaluated_at: string; customer_id: string; customer_number: string; created: boolean; issuer_code?: string }
  | { outcome: 'blocked'; studio_id: string; checks: Checks; evaluated_at: string; reason: string; review_id: string | null; issuer_code?: string }
  | { outcome: 'not_found' | 'disabled' };
export type IssueArgs = { order_id: string; period_start: string; today: string; expected_gross_minor: number };
export type IssueResult = { outcome: 'created' | 'existing' | 'blocked'; reason?: string; invoice_id?: string; number?: string; paid?: boolean };
export type PaymentArgs = {
  event_id: string; event_hash: string; order_id: string; period_start: string; period_end: string; payment_intent_id: string | null; result: PaymentResult;
  amount_minor: number; currency: string; occurred_at: string; failure_code: string | null; collection_id: string | null; invoice_id: string | null;
  action: { hash: string; expires_at: string } | null;
};
export type PaymentOutcome = {
  outcome: 'booked' | 'parked' | 'recorded' | 'already' | 'ignored' | 'review' | 'replayed' | 'idempotency_conflict' | 'contract_not_found' | 'period_invalid' | 'disabled';
  reason?: string | null; result?: Record<string, unknown>;
};
export type AcceptOutcome = {
  outcome: 'committed' | 'replayed' | 'idempotency_conflict' | 'order_conflict' | 'studio_conflict' | 'legacy_conflict' | 'disabled' | 'issuer_rejected' | 'issuer_not_configured';
  result?: Record<string, unknown>; customer?: CustomerState;
};
export type ActionReservation =
  | { outcome: 'reserved'; recipient: string; customer_name: string; number: string; gross_minor: number; expires_at: string }
  | { outcome: 'already' | 'blocked'; reason?: string };
export type ContractFlag = 'BACKLOG_REVIEW';
export type RevokeOutcome = AcceptOutcome | { outcome: 'contract_not_found' };

/** Jede Methode entspricht einem atomaren, nur dem Dienstkonto zugänglichen Datenbankaufruf (sql/001_ea_selfservice.sql.txt, src/rpc_store.ts). */
export interface Store {
  settings(): Promise<Settings>;
  claimNonce(keyId: string, nonce: string): Promise<boolean>;
  /** Die Kundenprüfung sieht ausschließlich den Kundenbestand des genannten Ausstellers (nie Kunden einer anderen Gesellschaft). */
  resolveCustomer(a: { event_id: string; studio_id: string; party: BillingParty; checks: Checks; issuer: IssuerCode }): Promise<ResolveOutcome>;
  preflightStatus(eventId: string): Promise<PreflightState>;
  /** Prüffall zum Vertrag (manuelle Klärung); löst nichts aus. */
  flag(orderId: string, reason: ContractFlag): Promise<void>;
  getEvent(eventId: string): Promise<{ hash: string; result: Record<string, unknown> } | null>;
  acceptContract(a: { event_id: string; event_hash: string; contract: ContractInput; first_payment: { payment_intent_id: string; amount_minor: number; occurred_at: string } | null; result: Record<string, unknown> }): Promise<AcceptOutcome>;
  getContract(orderId: string): Promise<Contract | null>;
  contractIds(offset: number, size: number): Promise<string[]>;
  periods(orderId: string): Promise<Period[]>;
  hasParkedPayment(orderId: string, periodStart: string): Promise<boolean>;
  issue(a: IssueArgs): Promise<IssueResult>;
  recordPayment(a: PaymentArgs): Promise<PaymentOutcome>;
  reserveCollection(orderId: string, periodStart: string): Promise<'reserved' | 'already' | 'blocked'>;
  finishCollection(orderId: string, periodStart: string, state: CollectionState): Promise<void>;
  reserveMail(invoiceId: string): Promise<boolean>;
  finishMail(invoiceId: string, state: DeliveryState, info?: { provider_id?: string; error?: string }): Promise<void>;
  document(invoiceId: string): Promise<InvoiceDocument | null>;
  reserveAction(orderId: string, periodStart: string, hash: string): Promise<ActionReservation>;
  finishAction(orderId: string, periodStart: string, hash: string, state: DeliveryState, providerId?: string): Promise<void>;
  cancel(a: { event_id: string; event_hash: string; order_id: string; end_date: string; result: Record<string, unknown> }): Promise<AcceptOutcome | { outcome: 'contract_not_found' }>;
  /** Widerruf der Zahlungsermächtigung: Einzugssperre + Prüffall + Protokoll in einem Schritt; ändert weder Vertragsstatus noch Rechnungen noch Kunden. */
  revoke(a: { event_id: string; event_hash: string; order_id: string; revoked_at: string; result: Record<string, unknown> }): Promise<RevokeOutcome>;
}
export type ActionMail = { recipient: string; customer_name: string; number: string; gross_minor: number; expires_at: string; url: string; issuer_code?: IssuerCode };
export interface Outbound {
  /** 'uncertain' = Antwort unklar (Zeitüberschreitung, 5xx). Danach nur lesender Abgleich, nie ein blinder zweiter Auftrag. */
  sendCollection(req: CollectionRequest): Promise<'accepted' | 'rejected' | 'uncertain'>;
  collectionStatus(id: string): Promise<'accepted' | 'unknown' | 'unreachable'>;
  sendInvoiceMail(invoiceId: string): Promise<'sent' | 'failed' | 'uncertain'>;
  /** Zahlungslink bei erforderlicher Kartenbestätigung – ausschließlich an den bestätigten Rechnungsempfänger. */
  sendActionMail(mail: ActionMail): Promise<'sent' | 'failed' | 'uncertain'>;
}
/** Eigene Prüfung der USt-IdNr. durch AlixWork (z. B. VIES); 'unavailable' führt in die manuelle Prüfung, nie zur Freigabe. */
export interface Verifier { vat(vatId: string): Promise<'valid' | 'invalid' | 'unavailable'> }
export type Deps = { store: Store; out: Outbound; verify?: Verifier; now?: () => Date; /** feste eAnamnese-Origin: nur dorthin dürfen Zahlungslinks zeigen */ eaOrigin?: string;
  /** Öffentliche Zahlungsseite, getrennt von der API-Origin. Gesetzt = strenge Prüfung: genau diese Origin, genau dieser Pfad, Kennung nur im Fragment `#z=<uuid>.<token>`. */
  actionLink?: { origin: string; path: string } };

const fail = (status: number, code: string, fields: string[] = []): never => { throw new ApiError(status, code, fields); };
const DAY = 86_400_000;
export const EMAIL_PROOF_MAX_DAYS = 30;
export const COMPANY_PROOF_MAX_DAYS = 365;
export const ACTION_LINK_MAX_HOURS = 168;

/**
 * Auswertung der Nachweise. Ein Kennzeichen des Absenders (company_verified) ist notwendig, aber nie hinreichend:
 * verlangt werden datierte Nachweise zur Rechnungs-E-Mail und zur Firma; eine angegebene USt-IdNr. prüft AlixWork zusätzlich selbst.
 */
export async function evaluateVerification(deps: Deps, party: BillingParty, v: Verification | null | undefined): Promise<Checks> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const age = (iso: string) => now - Date.parse(iso);
  const fresh = (iso: string, days: number) => age(iso) >= -300_000 && age(iso) <= days * DAY;
  const email: Checks['email'] = !v ? 'missing' : v.email.address.trim().toLowerCase() !== party.invoice_email.trim().toLowerCase() ? 'mismatch'
    : !fresh(v.email.verified_at, EMAIL_PROOF_MAX_DAYS) ? 'stale' : 'verified';
  let company: Checks['company'];
  if (!v || !party.company_verified) company = 'missing';
  else if (!fresh(v.company.verified_at, COMPANY_PROOF_MAX_DAYS)) company = 'stale';
  else if (v.company.method === 'vies' && !party.vat_id) company = 'unconfirmed';
  else if (v.company.reference.trim().length < 4) company = 'unconfirmed';
  else if (party.vat_id) {
    let r: 'valid' | 'invalid' | 'unavailable';
    try { r = deps.verify ? await deps.verify.vat(party.vat_id) : 'unavailable'; } catch { r = 'unavailable'; }
    company = r === 'valid' ? 'verified' : r;
  } else company = 'verified';
  return { email, company };
}

/** Eigene Berechnung gegen die Meldung: eAnamnese liefert, AlixWork prüft jede Vertrags- und Betragsangabe selbst nach. */
/**
 * Aussteller eines NEUEN Vertrags: ausschließlich Medi Metropole GmbH, zusammen mit genau ihren Fassungen. Fehlende oder falsche Kombination
 * (kein Aussteller, anderer Aussteller, keine Fassungen, Fassungen der Alix Lasers GmbH) wird abgelehnt – nie stillschweigend umgedeutet.
 */
export function issuerProblems(p: Pick<ContractEvent, 'issuer_code' | 'documents'>): string[] {
  const f: string[] = [], docs = ISSUERS[NEW_CONTRACT_ISSUER].documents;
  if (p.issuer_code !== NEW_CONTRACT_ISSUER) f.push('issuer_code');
  if (!p.documents || p.documents.terms_version !== docs.terms_version || p.documents.payment_authorization_version !== docs.payment_authorization_version) f.push('documents');
  return f;
}

export function contractProblems(p: ContractEvent): string[] {
  const f: string[] = [];
  const tariff = tariffOf(p.tariff_code);
  if (!tariff) return ['tariff_code'];
  const terms = contractTerms(p.checkout_mode, p.contract_start);
  if (p.first_paid_day !== terms.first_paid_day) f.push('first_paid_day');
  if (p.min_term_end !== terms.min_term_end) f.push('min_term_end');
  if (p.cancel_by !== terms.cancel_by) f.push('cancel_by');
  if (p.discounted_paid_periods !== terms.discounted_paid_periods) f.push('discounted_paid_periods');
  if (p.list_net_minor !== tariff.net_minor) f.push('list_net_minor');
  // Angenommene Fassungen: Kennungen prüft issuerProblems(); die Annahme liegt nie nach dem Vertragsschluss.
  if (p.documents && Date.parse(p.documents.accepted_at) > Date.parse(p.accepted_at)) f.push('documents');
  const regular = periodPrice(p.tariff_code, 'free_start', 0)!;
  if (p.regular.net_minor !== regular.net_minor || p.regular.tax_minor !== regular.tax_minor || p.regular.gross_minor !== regular.gross_minor) f.push('regular');
  const first = periodPrice(p.tariff_code, p.checkout_mode, 0)!, period = paidPeriod(p.checkout_mode, p.contract_start, 0);
  const fp = p.first_paid_period;
  if (fp.period_start !== period.period_start || fp.period_end !== period.period_end || fp.net_minor !== first.net_minor || fp.tax_minor !== first.tax_minor || fp.gross_minor !== first.gross_minor) f.push('first_paid_period');
  if (p.checkout_mode === 'direct') {
    // Direktstart: die erste Bruttorate ist beim Abschluss bezahlt, am Berliner Tag des Vertragsbeginns.
    if (!p.payment || p.payment.amount_minor !== first.gross_minor || berlinDate(p.payment.paid_at) !== p.contract_start) f.push('payment');
  } else if (p.payment !== null) f.push('payment'); // Gratisstart: keine Zahlung und keine Rechnung vor first_paid_day
  if (berlinDate(p.accepted_at) !== p.contract_start) f.push('accepted_at');
  return f;
}

async function deliver(deps: Deps, invoiceId: string): Promise<DeliveryState | 'already'> {
  // Reservierung vor dem Versand: ein begonnener, unklarer Versand wird nie wiederholt.
  if (!(await deps.store.reserveMail(invoiceId))) return 'already';
  let state: DeliveryState;
  try { state = await deps.out.sendInvoiceMail(invoiceId); } catch { state = 'uncertain'; }
  await deps.store.finishMail(invoiceId, state);
  return state;
}

async function requestCollection(deps: Deps, c: Contract, p: Period): Promise<CollectionState> {
  const reserved = await deps.store.reserveCollection(c.order_id, p.period_start);
  if (reserved !== 'reserved') return p.collection;
  const id = collectionId(c.order_id, p.period_start);
  const req: CollectionRequest = {
    version: VERSION, event_type: 'payment.collection_requested', event_id: id, collection_id: id, order_id: c.order_id, studio_id: c.studio_id,
    invoice_id: p.invoice_id, invoice_number: p.number, installment_no: p.installment_no, period_start: p.period_start, period_end: p.period_end,
    net_minor: p.price.net_minor, tax_minor: p.price.tax_minor, gross_minor: p.price.gross_minor, currency: 'EUR',
  };
  let state: CollectionState;
  try { state = await deps.out.sendCollection(req); } catch { state = 'uncertain'; }
  await deps.store.finishCollection(c.order_id, p.period_start, state);
  return state;
}

export type RunItem = { order_id: string; result: string; reason?: string | null; period_start?: string; number?: string; gross_minor?: number; payment?: string; collection?: string; delivery?: string };

/** Ein Vertrag, ein Tag: höchstens eine neue Rechnung; danach Versand und Zahlungsanforderung. Mehrfach und parallel aufrufbar. */
export async function processContract(deps: Deps, orderId: string, today: string, dryRun: boolean): Promise<RunItem> {
  const item: RunItem = { order_id: orderId, result: 'skipped' };
  const s = await deps.store.settings();
  const c = await deps.store.getContract(orderId);
  if (!c) return { ...item, reason: 'CONTRACT_NOT_FOUND' };
  if (c.customer.state !== 'matched') return { ...item, result: 'blocked', reason: c.customer.reason };
  const k = dueIndex(c.checkout_mode, c.contract_start, today);
  if (k < 0) return { ...item, result: 'not_due', reason: c.checkout_mode === 'free_start' ? 'FREE_PERIOD' : 'BEFORE_CONTRACT_START' };

  const existing = await deps.store.periods(orderId);
  const have = new Set(existing.map((p) => p.period_start));
  const missing: number[] = [];
  for (let i = 0; i <= k; i++) {
    const start = paidPeriod(c.checkout_mode, c.contract_start, i).period_start;
    if (!have.has(start) && !(c.end_date && start >= c.end_date)) missing.push(i);
  }
  // Nie mehrere Vertragsmonate auf einmal nachberechnen: Rückstau geht als Prüffall in die manuelle Klärung.
  if (missing.length > 1) {
    if (!dryRun) await deps.store.flag(orderId, 'BACKLOG_REVIEW').catch(() => {});
    return { ...item, result: 'blocked', reason: 'BACKLOG_REVIEW' };
  }
  let held: string | null = null;

  if (missing.length === 1) {
    const span = paidPeriod(c.checkout_mode, c.contract_start, missing[0]);
    const price = periodPrice(c.tariff_code, c.checkout_mode, missing[0])!;
    Object.assign(item, { period_start: span.period_start, gross_minor: price.gross_minor });
    const prepaid = await deps.store.hasParkedPayment(orderId, span.period_start);
    // Ohne freigegebene Zahlungsanforderung entstünde eine Forderung ohne Einzug: dann keine Rechnung.
    if (!prepaid && !s.collection_enabled) return { ...item, result: 'blocked', reason: 'COLLECTION_SWITCH_OFF' };
    // Kein Folgeeinzug bei manueller Sperre oder solange ein früherer Vertragsmonat nicht eindeutig bezahlt ist (die Datenbank erzwingt dasselbe).
    const unresolved = !prepaid && (c.collection_hold ? 'CONTRACT_HOLD' : existing.some((p) => p.payment !== 'paid') ? 'PREDECESSOR_UNRESOLVED' : null);
    if (dryRun) return unresolved ? { ...item, result: 'blocked', reason: unresolved } : { ...item, result: 'would_create' };
    const issued = await deps.store.issue({ order_id: orderId, period_start: span.period_start, today, expected_gross_minor: price.gross_minor });
    if (issued.outcome === 'blocked') {
      // Gesperrter Folgemonat: die vorhandenen Vertragsmonate werden weiter abgestimmt (Versand, lesender Abgleich), aber nichts Neues entsteht.
      if (issued.reason !== 'PREDECESSOR_UNRESOLVED' && issued.reason !== 'CONTRACT_HOLD') return { ...item, result: 'blocked', reason: issued.reason ?? null };
      held = issued.reason;
    }
    item.result = issued.outcome;
  } else item.result = existing.length ? 'existing' : 'ended';
  if (dryRun) return item;

  // Versand und Zahlungsanforderung für jede vorhandene Rechnung dieses Vertrags; gemeldet wird der jüngste Vertragsmonat.
  const all = (await deps.store.periods(orderId)).sort((x, y) => (x.period_start < y.period_start ? -1 : 1));
  for (const period of all) {
    let delivery: string = period.delivery, collection: string = period.collection;
    if (period.delivery === 'not_sent' || period.delivery === 'failed') {
      const d = await deliver(deps, period.invoice_id);
      if (d !== 'already') delivery = d;
    }
    if (period.payment === 'open' && s.collection_enabled) {
      if (period.collection === 'not_requested') collection = await requestCollection(deps, c, period);
      else if (period.collection === 'requested' || period.collection === 'uncertain') {
        // Unklarer Auftrag: nur lesender Abgleich. Kennt eAnamnese ihn nicht, beweist das nicht, dass bei Stripe nichts entstanden ist:
        // der Vertragsmonat wird gehalten und geht in die manuelle Prüfung – keine automatische zweite Anforderung, keine Mahnung, keine Sperre.
        const known = await deps.out.collectionStatus(collectionId(orderId, period.period_start)).catch(() => 'unreachable' as const);
        if (known === 'accepted') { await deps.store.finishCollection(orderId, period.period_start, 'accepted'); collection = 'accepted'; }
        else if (known === 'unknown') { await deps.store.finishCollection(orderId, period.period_start, 'hold'); collection = 'hold'; }
      }
      // failed / requires_action / hold / rejected: kein automatischer zweiter Einzug und keine Mahnung.
    }
    Object.assign(item, { period_start: period.period_start, number: period.number, gross_minor: period.price.gross_minor, payment: period.payment, collection, delivery });
  }
  if (held) Object.assign(item, { result: 'blocked', reason: held });
  return item;
}

/** Täglicher Selfservice-Lauf nach Vertragsstichtag. Unabhängig vom bestehenden Kalendermonatslauf. */
export async function selfserviceRun(deps: Deps, today: string, dryRun: boolean) {
  const out = { ok: true, date: today, dry_run: dryRun, skipped: null as string | null, created: 0, items: [] as RunItem[] };
  if (!(await deps.store.settings()).enabled) return { ...out, skipped: 'SELFSERVICE_SWITCH_OFF' };
  const ids = new Set<string>();
  for (let offset = 0; ; offset += 200) {
    const page = await deps.store.contractIds(offset, 200);
    for (const id of page) ids.add(id);
    if (page.length < 200) break;
  }
  for (const id of ids) {
    let item: RunItem;
    try { item = await processContract(deps, id, today, dryRun); } catch { item = { order_id: id, result: 'error', reason: 'PROCESSING_FAILED' }; }
    if (item.result === 'created') out.created++;
    out.items.push(item);
  }
  return out;
}

/** Antwortteile, die erst mit dem Kundenstand feststehen (in der Datenbank identisch gebildet: ea_ss_accept). */
export function acceptView(mode: Mode, contractStart: string, firstPaidDay: string, customer: CustomerState) {
  return {
    customer_match: customer.state === 'matched' ? { status: 'matched', alixwork_customer_number: customer.customer_number ?? null } : { status: 'review_required', reason: customer.reason },
    invoice: mode === 'direct' ? { status: customer.state === 'matched' ? 'pending' : 'blocked', period_start: contractStart } : { status: 'not_due', first_paid_day: firstPaidDay },
  };
}

/**
 * customer.preflight: harte Sperre VOR jeder Zahlungsfreigabe.
 * 'allowed' nur mit bestandenen Nachweisen UND eindeutig zugeordnetem oder eindeutig neu angelegtem AlixWork-Kunden; die bestätigte
 * Kundennummer steht in der Antwort. Alles andere ist 'blocked' und liegt in der manuellen Prüfliste.
 */
export async function preflight(deps: Deps, p: PreflightRequest) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  // Neue Vorabprüfungen nur für den Aussteller neuer Verträge; ohne oder mit anderem Aussteller wird nie geprüft, zugeordnet oder angelegt.
  if (p.issuer_code !== NEW_CONTRACT_ISSUER) fail(422, 'ISSUER_MISMATCH', ['issuer_code']);
  if (!tariffOf(p.tariff_code)) fail(422, 'CONTRACT_TERMS_MISMATCH', ['tariff_code']);
  const checks = await evaluateVerification(deps, p.billing_party, p.verification);
  const r = await deps.store.resolveCustomer({ event_id: p.event_id, studio_id: p.studio_id, party: p.billing_party, checks, issuer: NEW_CONTRACT_ISSUER });
  if (r.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  if (r.outcome === 'issuer_rejected') fail(422, 'ISSUER_MISMATCH', ['issuer_code']);
  // Mandant, Nummernkreise oder Freigabe des Ausstellers fehlen: nichts wird geprüft oder angelegt, keine Zahlungsfreigabe.
  if (r.outcome === 'issuer_not_configured') fail(403, 'ISSUER_NOT_CONFIGURED', ['issuer_code']);
  if (r.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  // preflight_id ist stabil gleich der event_id; verification = Ergebnis der serverseitigen Auswertung (nie eine Angabe des Absenders).
  const base = { ok: true, version: VERSION, event_id: p.event_id, preflight_id: p.event_id, studio_id: p.studio_id, issuer_code: NEW_CONTRACT_ISSUER, verification: checks };
  if (r.outcome === 'allowed') {
    return { status: 200, body: { ...base, payment_release: 'allowed', reason: null, customer_id: r.customer_id, alixwork_customer_number: r.customer_number, customer_created: r.created, review_id: null } };
  }
  const blocked = r as Extract<ResolveOutcome, { outcome: 'blocked' }>;
  return { status: 200, body: { ...base, payment_release: 'blocked', reason: blocked.reason, customer_id: null, alixwork_customer_number: null, customer_created: false, review_id: blocked.review_id } };
}

/** GET …/preflights/{preflight_id}: gespeicherter Stand, rein lesend. Legt nie einen Kunden oder Prüffall an; jede Unklarheit bleibt 'blocked'. */
export async function preflightStatus(deps: Deps, preflightId: string) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const s = await deps.store.preflightStatus(preflightId);
  if (s.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  if (s.outcome === 'not_found') fail(404, 'PREFLIGHT_NOT_FOUND', ['preflight_id']);
  const st = s as Extract<PreflightState, { outcome: 'allowed' | 'blocked' }>;
  const base = { ok: true, version: VERSION, event_id: preflightId, preflight_id: preflightId, studio_id: st.studio_id, issuer_code: st.issuer_code ?? LEGACY_ISSUER, verification: st.checks, evaluated_at: st.evaluated_at };
  if (st.outcome === 'allowed') {
    return { status: 200, body: { ...base, payment_release: 'allowed', reason: null, customer_id: st.customer_id, alixwork_customer_number: st.customer_number, customer_created: st.created, review_id: null } };
  }
  return { status: 200, body: { ...base, payment_release: 'blocked', reason: st.reason, customer_id: null, alixwork_customer_number: null, customer_created: false, review_id: st.review_id } };
}

/** contract.accepted: einmalige Vertragsübernahme; beim Direktstart zusätzlich die bezahlte erste Rate. */
export async function receiveContract(deps: Deps, p: ContractEvent, _env: 'sandbox' | 'production', today: string) {
  const s = await deps.store.settings();
  if (!s.enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const hash = await sha256Hex(canonicalJson(p));
  const seen = await deps.store.getEvent(p.event_id);
  if (seen) {
    if (seen.hash !== hash) fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
    return { status: 200, body: { ...seen.result, replayed: true } };
  }
  // Aussteller und Fassungen zuerst: ein neuer Vertrag entsteht ausschließlich mit Medi Metropole GmbH und ihren Fassungen.
  const wrongIssuer = issuerProblems(p);
  if (wrongIssuer.length) fail(422, 'ISSUER_MISMATCH', wrongIssuer);
  const problems = contractProblems(p);
  if (problems.length) fail(422, 'CONTRACT_TERMS_MISMATCH', problems);
  if (p.contract_start > today) fail(422, 'CONTRACT_TERMS_MISMATCH', ['contract_start']);
  if (s.earliest_contract_start && p.contract_start < s.earliest_contract_start) fail(422, 'BEFORE_GO_LIVE', ['contract_start']);

  const contract: ContractInput = {
    order_id: p.order_id, studio_id: p.studio_id, tariff_code: p.tariff_code, checkout_mode: p.checkout_mode, contract_start: p.contract_start,
    first_paid_day: p.first_paid_day, min_term_end: p.min_term_end, cancel_by: p.cancel_by, billing_party: p.billing_party,
    documents: p.documents ?? null, terms: termsRecord(p), issuer_code: NEW_CONTRACT_ISSUER,
  };
  const skeleton = {
    ok: true, version: VERSION, event_id: p.event_id, replayed: false, order_id: p.order_id, service_channel: 'selfservice', issuer_code: NEW_CONTRACT_ISSUER,
    contract: { status: 'active', checkout_mode: p.checkout_mode, contract_start: p.contract_start, first_paid_day: p.first_paid_day, min_term_end: p.min_term_end, cancel_by: p.cancel_by },
  };
  // Vertrag und bezahlte erste Rate werden in einem Schritt dauerhaft festgehalten (Zahlung vor Rechnung geht nie verloren).
  // Der Kundenstand wird dabei in der Datenbank aus der bestätigten Zuordnung der Vorabprüfung bestimmt, nie aus der Meldung.
  const done = await deps.store.acceptContract({
    event_id: p.event_id, event_hash: hash, contract, result: skeleton,
    first_payment: p.payment ? { payment_intent_id: p.payment.payment_intent_id, amount_minor: p.payment.amount_minor, occurred_at: p.payment.paid_at } : null,
  });
  if (done.outcome === 'replayed') return { status: 200, body: { ...done.result!, replayed: true } };
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'order_conflict') fail(409, 'ORDER_CONFLICT', ['order_id']);
  if (done.outcome === 'studio_conflict') fail(409, 'STUDIO_CONTRACT_CONFLICT', ['studio_id']);
  // Studio oder Kunde wird bereits im bestehenden Kalendermonatslauf geführt: nie zwei Abrechnungskanäle.
  if (done.outcome === 'legacy_conflict') fail(409, 'LEGACY_CONTRACT_EXISTS', ['studio_id']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  if (done.outcome === 'issuer_rejected') fail(422, 'ISSUER_MISMATCH', ['issuer_code']);
  if (done.outcome === 'issuer_not_configured') fail(403, 'ISSUER_NOT_CONFIGURED', ['issuer_code']);

  let body: Record<string, unknown> = done.result!;
  if (p.checkout_mode === 'direct' && done.customer?.state === 'matched') {
    // Rechnung zur bereits bezahlten ersten Rate. Scheitert dieser Schritt, holt ihn der tägliche Lauf nach.
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.number) body = { ...body, invoice: { status: 'issued', number: item.number, period_start: item.period_start, payment: item.payment, delivery: item.delivery } };
    } catch { /* Vertrag und Zahlung sind gespeichert; der Lauf vollendet. */ }
  }
  return { status: 201, body };
}

/** Fragment der öffentlichen Zahlungsseite: `#z=<uuid>.<token>`, Token URL-sicher und mindestens 32 Zeichen. */
export const ACTION_LINK_FRAGMENT = /^#z=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{32,512}$/i;
/** Zahlungslink: nur https auf der festen eAnamnese-Origin, ohne Zugangsdaten, mit unerratbarem Anteil, befristet. */
export function actionLinkProblem(deps: Deps, url: string, expiresAt: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return 'url'; }
  if (deps.actionLink) {
    // Die API-Origin der Gegenstelle ist nie ein zulässiger Host für Zahlungslinks.
    const l = deps.actionLink;
    if (!l.origin || l.origin === deps.eaOrigin || u.protocol !== 'https:' || u.origin !== l.origin || u.username || u.password || u.port) return 'origin';
    if (u.pathname !== l.path || u.search) return 'path';
    if (!ACTION_LINK_FRAGMENT.test(u.hash)) return 'token';
  } else {
    if (!deps.eaOrigin || u.protocol !== 'https:' || u.origin !== deps.eaOrigin || u.username || u.password) return 'origin';
    if (!/[A-Za-z0-9_-]{32,}/.test(u.pathname + u.search)) return 'token';
  }
  const now = (deps.now?.() ?? new Date()).getTime(), exp = Date.parse(expiresAt);
  if (!(exp > now) || exp - now > ACTION_LINK_MAX_HOURS * 3_600_000) return 'expires_at';
  return null;
}

/** payment.result: Zahlungsergebnis aus dem Stripe-Ereignis, von eAnamnese signiert weitergegeben. Einziger Weg, einen Zahlungseingang zu buchen. */
export async function receivePayment(deps: Deps, p: PaymentEvent, today: string) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const c = await deps.store.getContract(p.order_id);
  if (!c) fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  const k = paidIndexOf(c!.checkout_mode, c!.contract_start, p.period_start);
  if (k === null || paidPeriod(c!.checkout_mode, c!.contract_start, k).period_end !== p.period_end) fail(422, 'PERIOD_INVALID', ['period_start']);
  const link = p.result === 'requires_action' && p.action ? p.action : null;
  if (link && actionLinkProblem(deps, link.url, link.expires_at)) fail(400, 'INVALID_INPUT', ['action']);
  // Gespeichert wird nur der Hash des Links, nie der Link selbst.
  const hash = link ? await sha256Hex(link.url) : null;
  const done = await deps.store.recordPayment({
    event_id: p.event_id, event_hash: await sha256Hex(canonicalJson(p)), order_id: p.order_id, period_start: p.period_start, period_end: p.period_end,
    payment_intent_id: p.payment_intent_id, result: p.result, amount_minor: p.amount_minor, currency: p.currency, occurred_at: p.occurred_at, failure_code: p.failure_code,
    collection_id: p.collection_id, invoice_id: p.invoice_id, action: link ? { hash: hash!, expires_at: link.expires_at } : null,
  });
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'contract_not_found') fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  if (done.outcome === 'period_invalid') fail(422, 'PERIOD_INVALID', ['period_start']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  if (done.outcome === 'replayed') return { status: 200, body: { ...done.result!, replayed: true } };
  let outcome = done.outcome, invoice: Record<string, unknown> | null = (done.result?.invoice as Record<string, unknown> | null) ?? null;
  let action: Record<string, unknown> | null = null;
  if (done.outcome === 'parked') {
    // Bezahlt vor Rechnung: Rechnung sofort nachziehen, falls der Vertragsmonat begonnen hat; sonst wartet die Zahlung dauerhaft.
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.period_start === p.period_start && item.payment === 'paid') { outcome = 'booked'; invoice = { number: item.number }; }
    } catch { /* bleibt geparkt; der Lauf vollendet. */ }
  }
  if (done.outcome === 'recorded' && link) {
    // Kartenbestätigung: höchstens eine Mail je Link, nur an den bestätigten Kunden; kein neuer Einzug, keine neue Zahlungsanforderung.
    const r = await deps.store.reserveAction(p.order_id, p.period_start, hash!);
    if (r.outcome === 'reserved') {
      let state: DeliveryState;
      try { state = await deps.out.sendActionMail({ recipient: r.recipient, customer_name: r.customer_name, number: r.number, gross_minor: r.gross_minor, expires_at: r.expires_at, url: link.url, issuer_code: c!.issuer_code ?? LEGACY_ISSUER }); } catch { state = 'uncertain'; }
      await deps.store.finishAction(p.order_id, p.period_start, hash!, state);
      action = { delivery: state };
    } else action = { delivery: r.outcome === 'already' ? 'already' : 'not_sent', reason: r.reason ?? null };
  }
  return {
    status: outcome === 'parked' ? 202 : 200,
    // customer_action: gleichbedeutender Feldname für die eAnamnese-Seite (identischer Inhalt wie action).
    body: { ok: true, version: VERSION, event_id: p.event_id, replayed: false, order_id: p.order_id, period_start: p.period_start, outcome, reason: done.reason ?? null, invoice, action, customer_action: action },
  };
}

/** Vertragsdaten zum Abschluss – von AlixWork selbst berechnet (nie aus der Meldung übernommen), unveränderlich am Vertrag abgelegt. */
export function termsRecord(p: { tariff_code: string; checkout_mode: Mode; contract_start: string }, issuer: IssuerCode = NEW_CONTRACT_ISSUER): ContractTermsRecord {
  const t = contractTerms(p.checkout_mode, p.contract_start), regular = periodPrice(p.tariff_code, 'free_start', 0)!, first = periodPrice(p.tariff_code, p.checkout_mode, 0)!;
  const who = issuerOf(issuer)!;
  return {
    issuer_code: who.code, contracting_party: who.name, invoice_issuer: who.name, currency: 'EUR', vat_basis_points: VAT_BASIS_POINTS,
    list_net_minor: regular.list_net_minor, regular_net_minor: regular.net_minor, regular_gross_minor: regular.gross_minor,
    discounted_net_minor: first.discounted ? first.net_minor : null, discounted_gross_minor: first.discounted ? first.gross_minor : null,
    discounted_paid_periods: t.discounted_paid_periods, free_months: t.free_months, initial_term_end: t.min_term_end, renewal_months: 12, notice_months: 3, card_data_stored: false,
  };
}

/**
 * payment_authorization.revoked: stoppt künftige automatische Einzüge (Einzugssperre) und öffnet einen Prüffall. Der Vertrag bleibt aktiv, die
 * vertragliche Zahlung offen; nichts wird erstattet, storniert, gemahnt oder gesperrt. Eine bereits laufende Zahlung wird bei Eingang weiter ihrer Rechnung zugeordnet.
 */
export async function receiveRevocation(deps: Deps, p: RevocationEvent) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const result = { ok: true, version: VERSION, event_id: p.event_id, replayed: false, order_id: p.order_id, payment_authorization: 'revoked', collection_hold: true, review_id: `ctr:${p.order_id}` };
  const done = await deps.store.revoke({ event_id: p.event_id, event_hash: await sha256Hex(canonicalJson(p)), order_id: p.order_id, revoked_at: p.revoked_at, result });
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'contract_not_found') fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  return { status: 200, body: done.outcome === 'replayed' ? { ...(done as AcceptOutcome).result!, replayed: true } : result };
}

/** contract.cancelled: nur zu einer Laufzeitgrenze (Ende der Erstlaufzeit oder einer Verlängerung); alles andere geht in die Prüfung. */
export async function receiveCancellation(deps: Deps, p: CancellationEvent) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const c = await deps.store.getContract(p.order_id);
  if (!c) fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  const deadline = noticeDeadline(c!.checkout_mode, c!.contract_start, p.end_date);
  if (deadline === null) fail(422, 'CHANGE_REQUIRES_REVIEW', ['end_date']);
  if (p.received_on > deadline!) fail(422, 'CHANGE_REQUIRES_REVIEW', ['received_on']);
  const result = { ok: true, version: VERSION, event_id: p.event_id, replayed: false, order_id: p.order_id, contract: { status: 'cancelled', end_date: p.end_date } };
  const done = await deps.store.cancel({ event_id: p.event_id, event_hash: await sha256Hex(canonicalJson(p)), order_id: p.order_id, end_date: p.end_date, result });
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'contract_not_found') fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  return { status: 200, body: done.outcome === 'replayed' ? { ...(done as AcceptOutcome).result!, replayed: true } : result };
}
