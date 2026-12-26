// NUR TEST: Arbeitsspeicher-Nachbildung der im SQL-Entwurf beschriebenen atomaren Aufrufe. Keine Datenbank, kein Netz, keine echten Daten.
import { DEFAULT_SETTINGS, invoiceKey, type AcceptOutcome, type CollectionState, type Contract, type CustomerMatch, type DeliveryState, type Outbound, type PaymentOutcome, type Period, type Settings, type Store } from '../src/core.ts';
import { paidIndexOf, paidPeriod } from '../src/schedule.ts';
import { periodPrice } from '../src/pricing.ts';
import type { CollectionRequest } from '../src/wire.ts';

export type TestCustomer = { id: string; number: string; postal_code: string; email: string; country: string; locked?: boolean };
type Fault = 'before_commit' | 'after_commit' | null;
type Parked = { payment_intent_id: string; amount_minor: number; occurred_at: string };
type State = {
  nonces: Set<string>; events: Map<string, { hash: string; result: Record<string, unknown> }>; contracts: Map<string, Contract>; studios: Map<string, string>;
  periods: Map<string, Period>; parked: Map<string, Parked>; intents: Map<string, string>; lastEvent: Map<string, string>;
  ledger: { invoice_id: string; payment_intent_id: string; amount_minor: number }[]; reviews: { order_id: string; period_start: string; reason: string }[]; audit: string[]; seq: number;
};

export function world(initial: Partial<Settings> = {}, customers: TestCustomer[] = [], legacyStudios: string[] = []) {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...initial };
  let state: State = { nonces: new Set(), events: new Map(), contracts: new Map(), studios: new Map(), periods: new Map(), parked: new Map(), intents: new Map(), lastEvent: new Map(), ledger: [], reviews: [], audit: [], seq: 0 };
  const faults: Record<'accept' | 'issue' | 'payment', Fault> = { accept: null, issue: null, payment: null };
  /** Eine Transaktion: Abbruch vor dem Abschluss hinterlässt nichts; Abbruch danach hinterlässt den vollständigen Stand ohne Antwort. */
  function tx<T>(name: keyof typeof faults, fn: () => T): T {
    const before = structuredClone(state);
    const fault = faults[name]; faults[name] = null;
    const value = fn();
    if (fault === 'before_commit') { state = before; throw new Error('db_aborted'); }
    if (fault === 'after_commit') throw new Error('response_lost');
    return value;
  }
  const facts = (id: string): CustomerMatch => {
    const c = customers.find((x) => x.id === id);
    if (!c) return { status: 'none' };
    if (c.locked) return { status: 'tenant_blocked' };
    return { status: 'matched', customer_id: c.id, domestic: ['DE', 'Deutschland'].includes(c.country), recipient: c.email.trim() !== '' };
  };
  const remember = (id: string, hash: string, result: Record<string, unknown>) => state.events.set(id, { hash, result });

  const store: Store = {
    settings: async () => ({ ...settings }),
    claimNonce: async (keyId, nonce) => { const k = `${keyId}:${nonce}`; if (state.nonces.has(k)) return false; state.nonces.add(k); return true; },
    // Zuordnung nur über die exakte AlixWork-Kundennummer, nie über einen Namensvergleich; widersprüchliche Postleitzahl = Prüfung.
    matchCustomer: async (party) => {
      if (!party.alixwork_customer_number) return { status: 'none' };
      const hits = customers.filter((c) => c.number === party.alixwork_customer_number);
      if (hits.length !== 1) return { status: hits.length ? 'ambiguous' : 'none' };
      if (hits[0].postal_code !== party.postal_code) return { status: 'ambiguous' };
      return facts(hits[0].id);
    },
    customerFacts: async (id) => facts(id),
    getEvent: async (id) => state.events.get(id) ?? null,
    acceptContract: async (a) => tx('accept', (): AcceptOutcome => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      if (state.contracts.has(a.contract.order_id)) return { outcome: 'order_conflict' };
      if (legacyStudios.includes(a.contract.studio_id)) return { outcome: 'legacy_conflict' };
      // Ein Studio hat höchstens einen laufenden Selfservice-Vertrag.
      const other = state.studios.get(a.contract.studio_id);
      if (other && state.contracts.get(other)!.end_date === null) return { outcome: 'studio_conflict' };
      if (a.first_payment && state.intents.has(a.first_payment.payment_intent_id)) return { outcome: 'order_conflict' };
      state.contracts.set(a.contract.order_id, structuredClone(a.contract));
      state.studios.set(a.contract.studio_id, a.contract.order_id);
      if (a.first_payment) {
        const key = invoiceKey(a.contract.order_id, a.contract.contract_start);
        state.parked.set(key, { ...a.first_payment }); state.intents.set(a.first_payment.payment_intent_id, key);
      }
      remember(a.event_id, a.event_hash, a.result);
      return { outcome: 'committed' };
    }),
    getContract: async (id) => { const c = state.contracts.get(id); return c ? structuredClone(c) : null; },
    contractIds: async (offset, size) => [...state.contracts.keys()].slice(offset, offset + size),
    periods: async (id) => [...state.periods.values()].filter((p) => p.order_id === id).map((p) => structuredClone(p)),
    hasParkedPayment: async (id, start) => state.parked.has(invoiceKey(id, start)),
    issue: async (a) => tx('issue', () => {
      const blocked = (reason: string) => ({ outcome: 'blocked' as const, reason });
      if (!settings.enabled) return blocked('SELFSERVICE_SWITCH_OFF');
      const c = state.contracts.get(a.order_id);
      if (!c) return blocked('CONTRACT_NOT_FOUND');
      const key = invoiceKey(a.order_id, a.period_start);
      const existing = state.periods.get(key);
      if (existing) return { outcome: 'existing' as const, invoice_id: existing.invoice_id, number: existing.number, paid: existing.payment === 'paid' };
      if (c.customer.state !== 'matched') return blocked(c.customer.reason);
      const f = facts(c.customer.customer_id);
      if (f.status !== 'matched') return blocked(`CUSTOMER_${f.status.toUpperCase()}`);
      if (!f.domestic) return blocked('TAX_REVIEW_REQUIRED');
      if (!f.recipient) return blocked('NO_RECIPIENT');
      const k = paidIndexOf(c.checkout_mode, c.contract_start, a.period_start);
      if (k === null) return blocked('PERIOD_INVALID');
      const span = paidPeriod(c.checkout_mode, c.contract_start, k);
      if (span.period_start > a.today) return blocked('NOT_DUE');
      if (c.end_date && span.period_start >= c.end_date) return blocked('ENDED');
      for (let i = 0; i < k; i++) if (!state.periods.has(invoiceKey(a.order_id, paidPeriod(c.checkout_mode, c.contract_start, i).period_start))) return blocked('EARLIER_PERIOD_MISSING');
      // Betrag wird aus dem gespeicherten Vertrag neu berechnet; der Aufrufer kann ihn nicht bestimmen.
      const price = periodPrice(c.tariff_code, c.checkout_mode, k)!;
      if (a.expected_gross_minor !== price.gross_minor) return blocked('AMOUNT_INVALID');
      const paid = state.parked.get(key);
      if (paid && paid.amount_minor !== price.gross_minor) return blocked('PAYMENT_AMOUNT_REVIEW');
      if (!paid && !settings.collection_enabled) return blocked('COLLECTION_SWITCH_OFF');
      const number = `RE-MOCK-${String(++state.seq).padStart(4, '0')}`;
      const invoice_id = `inv-${state.seq}`;
      state.periods.set(key, {
        order_id: a.order_id, period_start: span.period_start, period_end: span.period_end, installment_no: span.installment_no, price,
        invoice_id, number, invoice_date: a.today, payment: paid ? 'paid' : 'open', payment_intent_id: paid?.payment_intent_id ?? null,
        collection: 'not_requested', delivery: 'not_sent', review: [],
      });
      if (paid) { state.ledger.push({ invoice_id, payment_intent_id: paid.payment_intent_id, amount_minor: paid.amount_minor }); state.parked.delete(key); state.lastEvent.set(key, paid.occurred_at); }
      state.audit.push(`issue:${key}:${number}`);
      return { outcome: 'created' as const, invoice_id, number, paid: !!paid };
    }),
    recordPayment: async (a) => tx('payment', (): PaymentOutcome => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const c = state.contracts.get(a.order_id);
      if (!c) return { outcome: 'contract_not_found' };
      const k = paidIndexOf(c.checkout_mode, c.contract_start, a.period_start);
      if (k === null) return { outcome: 'period_invalid' };
      const key = invoiceKey(a.order_id, a.period_start), price = periodPrice(c.tariff_code, c.checkout_mode, k)!;
      const p = state.periods.get(key);
      const done = (o: PaymentOutcome): PaymentOutcome => {
        const result = { ok: true, event_id: a.event_id, order_id: a.order_id, period_start: a.period_start, outcome: o.outcome, reason: o.reason ?? null, invoice: null };
        remember(a.event_id, a.event_hash, result);
        return o;
      };
      const review = (reason: string) => { state.reviews.push({ order_id: a.order_id, period_start: a.period_start, reason }); if (p) p.review.push(reason); return done({ outcome: 'review', reason }); };
      // Ohne Zahlungskennung ist nur „eindeutig fehlgeschlagen, kein PaymentIntent entstanden“ zulässig (die Eingabeprüfung erzwingt das bereits).
      const intent = a.payment_intent_id;
      if (intent === null) {
        if (a.result !== 'failed') return review('PAYMENT_INTENT_MISSING');
      } else {
        const usedBy = state.intents.get(intent);
        if (usedBy && usedBy !== key) return review('PAYMENT_INTENT_REUSED');
      }

      if (a.result === 'succeeded') {
        if (intent === null) return review('PAYMENT_INTENT_MISSING');
        if (a.amount_minor !== price.gross_minor) return review('AMOUNT_MISMATCH');
        const parked = state.parked.get(key);
        if (p?.payment_intent_id === intent && p.payment !== 'open' && p.payment !== 'failed' && p.payment !== 'requires_action') return done({ outcome: 'already' });
        if (parked) return parked.payment_intent_id === intent ? done({ outcome: 'already' }) : review('DUPLICATE_PAYMENT');
        if (p && p.payment !== 'open' && p.payment !== 'failed' && p.payment !== 'requires_action') return review('DUPLICATE_PAYMENT');
        state.intents.set(intent, key); state.lastEvent.set(key, a.occurred_at);
        if (!p) { state.parked.set(key, { payment_intent_id: intent, amount_minor: a.amount_minor, occurred_at: a.occurred_at }); return done({ outcome: 'parked' }); }
        p.payment = 'paid'; p.payment_intent_id = intent;
        state.ledger.push({ invoice_id: p.invoice_id, payment_intent_id: intent, amount_minor: a.amount_minor });
        return done({ outcome: 'booked' });
      }
      if (a.result === 'failed' || a.result === 'requires_action') {
        if (!p) return done({ outcome: 'ignored', reason: 'NO_INVOICE' });
        if (p.payment !== 'open' && p.payment !== 'failed' && p.payment !== 'requires_action') return done({ outcome: 'ignored', reason: 'STALE' });
        if ((state.lastEvent.get(key) ?? '') > a.occurred_at) return done({ outcome: 'ignored', reason: 'STALE' });
        p.payment = a.result; state.lastEvent.set(key, a.occurred_at);
        return done({ outcome: 'recorded' });
      }
      // Erstattung und Rückbelastung: nur zur gebuchten Zahlung; die Rechnung bleibt unverändert, es entsteht keine zweite Forderung und keine automatische Gutschrift.
      if (!p || intent === null || p.payment_intent_id !== intent) return review('UNKNOWN_PAYMENT');
      const next = a.result === 'refunded' ? 'refund_review' : a.result === 'disputed' ? 'dispute_open' : a.result === 'dispute_won' ? 'paid' : 'dispute_lost';
      if (a.result === 'dispute_won' && p.payment !== 'dispute_open') return review('UNEXPECTED_DISPUTE_RESULT');
      p.payment = next; state.lastEvent.set(key, a.occurred_at);
      if (next !== 'paid') { p.review.push(a.result.toUpperCase()); state.reviews.push({ order_id: a.order_id, period_start: a.period_start, reason: a.result.toUpperCase() }); }
      return done({ outcome: 'recorded', reason: next });
    }),
    reserveCollection: async (id, start) => {
      const p = state.periods.get(invoiceKey(id, start));
      if (!p || !settings.collection_enabled || p.payment !== 'open') return 'blocked';
      if (p.collection !== 'not_requested') return 'already';
      p.collection = 'requested'; return 'reserved';
    },
    finishCollection: async (id, start, s) => { const p = state.periods.get(invoiceKey(id, start)); if (p && (p.collection === 'requested' || p.collection === 'uncertain')) p.collection = s; },
    reserveMail: async (invoiceId) => {
      const p = [...state.periods.values()].find((x) => x.invoice_id === invoiceId);
      if (!p || (p.delivery !== 'not_sent' && p.delivery !== 'failed')) return false;
      p.delivery = 'sending'; return true;
    },
    finishMail: async (invoiceId, s) => { const p = [...state.periods.values()].find((x) => x.invoice_id === invoiceId); if (p && p.delivery === 'sending') p.delivery = s; },
    cancel: async (a) => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const c = state.contracts.get(a.order_id);
      if (!c) return { outcome: 'contract_not_found' };
      c.status = 'cancelled'; c.end_date = a.end_date; remember(a.event_id, a.event_hash, a.result);
      return { outcome: 'committed' };
    },
    linkCustomer: async (orderId, customerId, approvedBy) => {
      const c = state.contracts.get(orderId), f = facts(customerId);
      if (!c || c.customer.state === 'matched' || f.status !== 'matched' || !f.domestic || !f.recipient || !approvedBy) return 'blocked';
      c.customer = { state: 'matched', customer_id: customerId }; state.audit.push(`link:${orderId}:${approvedBy}`);
      return 'linked';
    },
  };

  // Attrappen für alle Außenwirkungen: kein Netz, kein Mailanbieter, kein Stripe.
  const sent = { collections: [] as CollectionRequest[], statusChecks: [] as string[], mails: [] as string[] };
  const behaviour = { collection: 'accepted' as 'accepted' | 'rejected' | 'uncertain' | 'throw', status: 'accepted' as 'accepted' | 'unknown' | 'unreachable', mail: 'sent' as 'sent' | 'failed' | 'uncertain' };
  const out: Outbound = {
    sendCollection: async (req) => { sent.collections.push(req); if (behaviour.collection === 'throw') throw new Error('timeout'); return behaviour.collection; },
    collectionStatus: async (id) => { sent.statusChecks.push(id); return behaviour.status; },
    sendInvoiceMail: async (id) => { sent.mails.push(id); return behaviour.mail; },
  };
  return {
    settings, faults, behaviour, sent, customers, deps: { store, out },
    get state() { return state; },
    invoices: () => [...state.periods.values()],
    period: (orderId: string, start: string) => state.periods.get(invoiceKey(orderId, start)),
  };
}
export type World = ReturnType<typeof world>;
export type { CollectionState, DeliveryState, Period };
