// ENTWURF – nicht bereitgestellt. Selfservice-Verträge: eigener Servicekanal neben dem bestehenden Kalendermonatslauf.
// Der bestehende Lauf (prod.ts/billingRun, ea_prod_issue_at) wird weder aufgerufen noch verändert; Selfservice-Verträge
// liegen unter einer eigenen Quelle und können dort nicht abgerechnet werden.
import { contractTerms, dueIndex, noticeDeadline, paidIndexOf, paidPeriod, berlinDate, type Mode } from './schedule.ts';
import { periodPrice, tariffOf, type PeriodPrice } from './pricing.ts';
import { ApiError, canonicalJson, collectionId, sha256Hex, VERSION, type BillingParty, type CancellationEvent, type CollectionRequest, type ContractEvent, type PaymentEvent, type PaymentResult, type PreflightRequest } from './wire.ts';

export const SELFSERVICE_SOURCE = 'eanamnese:selfservice';
/** Rechnungsschlüssel: genau eine Rechnung je Bestellung und Vertragsmonat. Endet auf ein Tagesdatum und kann deshalb nie mit dem Bestandsschlüssel ea-<Vertrag>-<JJJJ-MM> zusammenfallen. */
export const invoiceKey = (orderId: string, periodStart: string) => `ea-ss-${orderId}-${periodStart}`;

export type Settings = { enabled: boolean; collection_enabled: boolean; earliest_contract_start: string | null };
export const DEFAULT_SETTINGS: Settings = { enabled: false, collection_enabled: false, earliest_contract_start: null };

export type CustomerMatch =
  | { status: 'matched'; customer_id: string; domestic: boolean; recipient: boolean }
  | { status: 'none' | 'ambiguous' | 'tenant_blocked' };
export type CustomerState = { state: 'matched'; customer_id: string } | { state: 'review_required'; reason: string };
export type Contract = {
  order_id: string; studio_id: string; env: 'sandbox' | 'production'; tariff_code: string; checkout_mode: Mode;
  contract_start: string; first_paid_day: string; min_term_end: string; cancel_by: string;
  billing_party: BillingParty; customer: CustomerState; status: 'active' | 'cancelled'; end_date: string | null;
};
export type PaymentState = 'open' | 'paid' | 'failed' | 'requires_action' | 'refund_review' | 'dispute_open' | 'dispute_lost';
export type CollectionState = 'not_requested' | 'requested' | 'accepted' | 'rejected' | 'uncertain';
export type DeliveryState = 'not_sent' | 'sending' | 'sent' | 'failed' | 'uncertain';
export type Period = {
  order_id: string; period_start: string; period_end: string; installment_no: number; price: PeriodPrice;
  invoice_id: string; number: string; invoice_date: string; payment: PaymentState; payment_intent_id: string | null;
  collection: CollectionState; delivery: DeliveryState; review: string[];
};

export type IssueArgs = { order_id: string; period_start: string; today: string; expected_gross_minor: number };
export type IssueResult = { outcome: 'created' | 'existing' | 'blocked'; reason?: string; invoice_id?: string; number?: string; paid?: boolean };
export type PaymentArgs = { event_id: string; event_hash: string; order_id: string; period_start: string; payment_intent_id: string | null; result: PaymentResult; amount_minor: number; occurred_at: string };
export type PaymentOutcome = {
  outcome: 'booked' | 'parked' | 'recorded' | 'already' | 'ignored' | 'review' | 'replayed' | 'idempotency_conflict' | 'contract_not_found' | 'period_invalid' | 'disabled';
  reason?: string; result?: Record<string, unknown>;
};
export type AcceptOutcome = { outcome: 'committed' | 'replayed' | 'idempotency_conflict' | 'order_conflict' | 'studio_conflict' | 'legacy_conflict' | 'disabled'; result?: Record<string, unknown> };

/** Jede Methode entspricht einem atomaren, nur dem Dienstkonto zugänglichen Datenbankaufruf (siehe sql/…ENTWURF). */
export interface Store {
  settings(): Promise<Settings>;
  claimNonce(keyId: string, nonce: string): Promise<boolean>;
  matchCustomer(party: BillingParty): Promise<CustomerMatch>;
  customerFacts(customerId: string): Promise<CustomerMatch>;
  getEvent(eventId: string): Promise<{ hash: string; result: Record<string, unknown> } | null>;
  acceptContract(a: { event_id: string; event_hash: string; contract: Contract; first_payment: { payment_intent_id: string; amount_minor: number; occurred_at: string } | null; result: Record<string, unknown> }): Promise<AcceptOutcome>;
  getContract(orderId: string): Promise<Contract | null>;
  contractIds(offset: number, size: number): Promise<string[]>;
  periods(orderId: string): Promise<Period[]>;
  hasParkedPayment(orderId: string, periodStart: string): Promise<boolean>;
  issue(a: IssueArgs): Promise<IssueResult>;
  recordPayment(a: PaymentArgs): Promise<PaymentOutcome>;
  reserveCollection(orderId: string, periodStart: string): Promise<'reserved' | 'already' | 'blocked'>;
  finishCollection(orderId: string, periodStart: string, state: CollectionState): Promise<void>;
  reserveMail(invoiceId: string): Promise<boolean>;
  finishMail(invoiceId: string, state: DeliveryState): Promise<void>;
  cancel(a: { event_id: string; event_hash: string; order_id: string; end_date: string; result: Record<string, unknown> }): Promise<AcceptOutcome | { outcome: 'contract_not_found' }>;
  linkCustomer(orderId: string, customerId: string, approvedBy: string): Promise<'linked' | 'blocked'>;
}
export interface Outbound {
  /** 'uncertain' = Antwort unklar (Zeitüberschreitung, 5xx). Danach nur Abgleich, nie ein blinder zweiter Auftrag. */
  sendCollection(req: CollectionRequest): Promise<'accepted' | 'rejected' | 'uncertain'>;
  collectionStatus(id: string): Promise<'accepted' | 'unknown' | 'unreachable'>;
  sendInvoiceMail(invoiceId: string): Promise<'sent' | 'failed' | 'uncertain'>;
}
export type Deps = { store: Store; out: Outbound };

const fail = (status: number, code: string, fields: string[] = []): never => { throw new ApiError(status, code, fields); };

/** Eigene Berechnung gegen die Meldung: eAnamnese liefert, AlixWork prüft jede Vertrags- und Betragsangabe selbst nach. */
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
  // Nie mehrere Vertragsmonate auf einmal nachberechnen.
  if (missing.length > 1) return { ...item, result: 'blocked', reason: 'BACKLOG_REVIEW' };

  if (missing.length === 1) {
    const span = paidPeriod(c.checkout_mode, c.contract_start, missing[0]);
    const price = periodPrice(c.tariff_code, c.checkout_mode, missing[0])!;
    Object.assign(item, { period_start: span.period_start, gross_minor: price.gross_minor });
    const prepaid = await deps.store.hasParkedPayment(orderId, span.period_start);
    // Ohne freigegebene Zahlungsanforderung entstünde eine Forderung ohne Einzug: dann keine Rechnung.
    if (!prepaid && !s.collection_enabled) return { ...item, result: 'blocked', reason: 'COLLECTION_SWITCH_OFF' };
    if (dryRun) return { ...item, result: 'would_create' };
    const issued = await deps.store.issue({ order_id: orderId, period_start: span.period_start, today, expected_gross_minor: price.gross_minor });
    if (issued.outcome === 'blocked') return { ...item, result: 'blocked', reason: issued.reason ?? null };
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
        // Unklarer Auftrag: nur lesender Abgleich. Erst wenn eAnamnese ihn nachweislich nicht kennt, wird er wieder sendbar.
        const known = await deps.out.collectionStatus(collectionId(orderId, period.period_start)).catch(() => 'unreachable' as const);
        if (known === 'accepted') { await deps.store.finishCollection(orderId, period.period_start, 'accepted'); collection = 'accepted'; }
        else if (known === 'unknown') { await deps.store.finishCollection(orderId, period.period_start, 'not_requested'); collection = 'not_requested'; }
      }
      // failed / requires_action / rejected: kein automatischer zweiter Einzug und keine Mahnung; der Kunde zahlt über die sichere eAnamnese-Seite.
    }
    Object.assign(item, { period_start: period.period_start, number: period.number, gross_minor: period.price.gross_minor, payment: period.payment, collection, delivery });
  }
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

const contractView = (c: Contract, invoice: Record<string, unknown>, replayed: boolean, eventId: string) => ({
  ok: true, version: VERSION, event_id: eventId, replayed, order_id: c.order_id, service_channel: 'selfservice',
  customer_match: c.customer.state === 'matched' ? { status: 'matched' } : { status: 'review_required', reason: c.customer.reason },
  contract: { status: c.status, checkout_mode: c.checkout_mode, contract_start: c.contract_start, first_paid_day: c.first_paid_day, min_term_end: c.min_term_end, cancel_by: c.cancel_by },
  invoice,
});

/**
 * Kundenzuordnung: nur eindeutige, verifizierte Firmendaten. Nichts wird blind angelegt.
 * Das Kennzeichen company_verified des Absenders ist notwendig, aber nie hinreichend: maßgeblich ist der Abgleich mit den AlixWork-Kundendaten.
 */
export async function customerCheck(deps: Deps, party: BillingParty): Promise<CustomerState> {
  if (!party.company_verified) return { state: 'review_required', reason: 'COMPANY_NOT_VERIFIED' };
  if (party.country !== 'DE') return { state: 'review_required', reason: 'TAX_REVIEW_REQUIRED' };
  const m = await deps.store.matchCustomer(party);
  return m.status !== 'matched' ? { state: 'review_required', reason: `CUSTOMER_${m.status.toUpperCase()}` }
    : !m.domestic ? { state: 'review_required', reason: 'TAX_REVIEW_REQUIRED' }
    : !m.recipient ? { state: 'review_required', reason: 'NO_RECIPIENT' }
    : { state: 'matched', customer_id: m.customer_id };
}

/**
 * customer.preflight: harte Sperre VOR jeder Zahlungsfreigabe. Rein lesend, speichert nichts und legt keinen Kunden an.
 * Ohne eindeutig zugeordnete AlixWork-Kundennummer lautet die Antwort immer 'blocked' – auch für neue Selbstbucher,
 * solange die Art der Kundenneuanlage nicht entschieden ist (Blocker B3).
 */
export async function preflight(deps: Deps, p: PreflightRequest) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  if (!tariffOf(p.tariff_code)) fail(422, 'CONTRACT_TERMS_MISMATCH', ['tariff_code']);
  const customer = await customerCheck(deps, p.billing_party);
  const allowed = customer.state === 'matched';
  return { status: 200, body: { ok: true, version: VERSION, event_id: p.event_id, payment_release: allowed ? 'allowed' : 'blocked', reason: allowed ? null : (customer as { reason: string }).reason } };
}

/** contract.accepted: einmalige Vertragsübernahme; beim Direktstart zusätzlich die bezahlte erste Rate. */
export async function receiveContract(deps: Deps, p: ContractEvent, env: 'sandbox' | 'production', today: string) {
  const s = await deps.store.settings();
  if (!s.enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const hash = await sha256Hex(canonicalJson(p));
  const seen = await deps.store.getEvent(p.event_id);
  if (seen) {
    if (seen.hash !== hash) fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
    return { status: 200, body: { ...seen.result, replayed: true } };
  }
  const problems = contractProblems(p);
  if (problems.length) fail(422, 'CONTRACT_TERMS_MISMATCH', problems);
  if (p.contract_start > today) fail(422, 'CONTRACT_TERMS_MISMATCH', ['contract_start']);
  if (s.earliest_contract_start && p.contract_start < s.earliest_contract_start) fail(422, 'BEFORE_GO_LIVE', ['contract_start']);

  // Dieselbe serverseitige Prüfung wie in der Vorabprüfung: eine Meldung ohne bestandene Prüfung führt nie zu einer Rechnung.
  const customer = await customerCheck(deps, p.billing_party);
  const contract: Contract = {
    order_id: p.order_id, studio_id: p.studio_id, env, tariff_code: p.tariff_code, checkout_mode: p.checkout_mode, contract_start: p.contract_start,
    first_paid_day: p.first_paid_day, min_term_end: p.min_term_end, cancel_by: p.cancel_by, billing_party: p.billing_party, customer, status: 'active', end_date: null,
  };
  const pending = p.checkout_mode === 'direct'
    ? { status: customer.state === 'matched' ? 'pending' : 'blocked', period_start: p.contract_start }
    : { status: 'not_due', first_paid_day: p.first_paid_day };
  const result = contractView(contract, pending, false, p.event_id);
  // Vertrag und bezahlte erste Rate werden in einem Schritt dauerhaft festgehalten (Zahlung vor Rechnung geht nie verloren).
  const done = await deps.store.acceptContract({
    event_id: p.event_id, event_hash: hash, contract, result,
    first_payment: p.payment ? { payment_intent_id: p.payment.payment_intent_id, amount_minor: p.payment.amount_minor, occurred_at: p.payment.paid_at } : null,
  });
  if (done.outcome === 'replayed') return { status: 200, body: { ...done.result!, replayed: true } };
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'order_conflict') fail(409, 'ORDER_CONFLICT', ['order_id']);
  if (done.outcome === 'studio_conflict') fail(409, 'STUDIO_CONTRACT_CONFLICT', ['studio_id']);
  // Studio wird bereits im bestehenden Kalendermonatslauf geführt: nie zwei Abrechnungskanäle für dasselbe Studio.
  if (done.outcome === 'legacy_conflict') fail(409, 'LEGACY_CONTRACT_EXISTS', ['studio_id']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');

  let body: Record<string, unknown> = result;
  if (p.checkout_mode === 'direct' && customer.state === 'matched') {
    // Rechnung zur bereits bezahlten ersten Rate. Scheitert dieser Schritt, holt ihn der tägliche Lauf nach.
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.number) body = { ...result, invoice: { status: 'issued', number: item.number, period_start: item.period_start, payment: item.payment, delivery: item.delivery } };
    } catch { /* Vertrag und Zahlung sind gespeichert; der Lauf vollendet. */ }
  }
  return { status: 201, body };
}

/** payment.result: Zahlungsergebnis aus dem Stripe-Ereignis, von eAnamnese signiert weitergegeben. Einziger Weg, einen Zahlungseingang zu buchen. */
export async function receivePayment(deps: Deps, p: PaymentEvent, today: string) {
  if (!(await deps.store.settings()).enabled) fail(403, 'ENVIRONMENT_DISABLED');
  const c = await deps.store.getContract(p.order_id);
  if (!c) fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  const k = paidIndexOf(c!.checkout_mode, c!.contract_start, p.period_start);
  if (k === null || paidPeriod(c!.checkout_mode, c!.contract_start, k).period_end !== p.period_end) fail(422, 'PERIOD_INVALID', ['period_start']);
  const done = await deps.store.recordPayment({
    event_id: p.event_id, event_hash: await sha256Hex(canonicalJson(p)), order_id: p.order_id, period_start: p.period_start,
    payment_intent_id: p.payment_intent_id, result: p.result, amount_minor: p.amount_minor, occurred_at: p.occurred_at,
  });
  if (done.outcome === 'idempotency_conflict') fail(409, 'IDEMPOTENCY_CONFLICT', ['event_id']);
  if (done.outcome === 'contract_not_found') fail(404, 'CONTRACT_NOT_FOUND', ['order_id']);
  if (done.outcome === 'period_invalid') fail(422, 'PERIOD_INVALID', ['period_start']);
  if (done.outcome === 'disabled') fail(403, 'ENVIRONMENT_DISABLED');
  if (done.outcome === 'replayed') return { status: 200, body: { ...done.result!, replayed: true } };
  let outcome = done.outcome, invoice: Record<string, unknown> | null = null;
  if (done.outcome === 'parked') {
    // Bezahlt vor Rechnung: Rechnung sofort nachziehen, falls der Vertragsmonat begonnen hat; sonst wartet die Zahlung dauerhaft.
    try {
      const item = await processContract(deps, p.order_id, today, false);
      if (item.period_start === p.period_start && item.payment === 'paid') { outcome = 'booked'; invoice = { number: item.number }; }
    } catch { /* bleibt geparkt; der Lauf vollendet. */ }
  }
  return { status: outcome === 'parked' ? 202 : 200, body: { ok: true, version: VERSION, event_id: p.event_id, replayed: false, order_id: p.order_id, period_start: p.period_start, outcome, reason: done.reason ?? null, invoice } };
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
