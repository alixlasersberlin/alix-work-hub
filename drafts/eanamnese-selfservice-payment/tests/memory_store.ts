// NUR TEST: Arbeitsspeicher-Attrappe der Datenbankaufrufe für die schnellen Ablauftests (Fehlerinjektion vor/nach dem Abschluss).
// Die echten SQL-Funktionen werden getrennt gegen eine lokale PostgreSQL geprüft (tests/pg/). Keine Datenbank, kein Netz, keine echten Daten.
import { acceptView, DEFAULT_SETTINGS, invoiceKey, type AcceptOutcome, type ActionMail, type CollectionState, type Contract, type CustomerState, type DeliveryState, type Outbound, type PaymentOutcome, type Period, type Settings, type Store } from '../src/core.ts';
import type { BillingParty } from '../src/wire.ts';
type CustomerMatch = { status: 'matched'; customer_id: string; domestic: boolean; recipient: boolean } | { status: 'none' | 'ambiguous' | 'tenant_blocked' };
import { paidIndexOf, paidPeriod } from '../src/schedule.ts';
import { periodPrice } from '../src/pricing.ts';
import type { CollectionRequest } from '../src/wire.ts';

/** issuer: Kundenbestand, zu dem der Testkunde gehört (Standard: Medi Metropole GmbH, der Aussteller neuer Verträge). */
export type TestCustomer = { id: string; number: string; postal_code: string; email: string; country: string; locked?: boolean; issuer?: 'ALIX' | 'MM' };
type Fault = 'before_commit' | 'after_commit' | null;
type Parked = { payment_intent_id: string; amount_minor: number; occurred_at: string };
type State = {
  nonces: Set<string>; events: Map<string, { hash: string; result: Record<string, unknown> }>; contracts: Map<string, Contract>; studios: Map<string, string>;
  periods: Map<string, Period>; parked: Map<string, Parked>; intents: Map<string, string>; lastEvent: Map<string, string>;
  actions: Map<string, { hash: string; expires_at: string; delivery: DeliveryState }>;
  ledger: { invoice_id: string; payment_intent_id: string; amount_minor: number }[]; reviews: { order_id: string; period_start: string; reason: string }[]; audit: string[]; seq: number;
};

export function world(initial: Partial<Settings> = {}, customers: TestCustomer[] = [], legacyStudios: string[] = []) {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...initial };
  let state: State = { nonces: new Set(), events: new Map(), contracts: new Map(), studios: new Map(), periods: new Map(), parked: new Map(), intents: new Map(), lastEvent: new Map(), actions: new Map(), ledger: [], reviews: [], audit: [], seq: 0 };
  const faults: Record<'accept' | 'issue' | 'payment', Fault> = { accept: null, issue: null, payment: null };
  const clock = { now: Date.parse('2027-01-15T11:00:00Z') };
  /** true = Mandant/Nummernkreise des Ausstellers neuer Verträge sind nicht eingerichtet (wie im echten Projekt vor der Freigabe). */
  const issuerOff = { value: false };
  /** Eine Transaktion: Abbruch vor dem Abschluss hinterlässt nichts; Abbruch danach hinterlässt den vollständigen Stand ohne Antwort. */
  function tx<T>(name: keyof typeof faults, fn: () => T): T {
    const before = structuredClone(state);
    const fault = faults[name]; faults[name] = null;
    const value = fn();
    if (fault === 'before_commit') { state = before; throw new Error('db_aborted'); }
    if (fault === 'after_commit') throw new Error('response_lost');
    return value;
  }
  const own = (issuer: string) => customers.filter((c) => (c.issuer ?? 'MM') === issuer);
  const facts = (id: string, issuer = 'MM'): CustomerMatch => {
    // Mandantentrennung: ein Kunde eines anderen Ausstellers ist nicht vorhanden.
    const c = own(issuer).find((x) => x.id === id);
    if (!c) return { status: 'none' };
    if (c.locked) return { status: 'tenant_blocked' };
    return { status: 'matched', customer_id: c.id, domestic: ['DE', 'Deutschland'].includes(c.country), recipient: c.email.trim() !== '' };
  };
  const remember = (id: string, hash: string, result: Record<string, unknown>) => state.events.set(id, { hash, result });
  // Kundenstand eines gemeldeten Vertrags: exakte Kundennummer, passende Postleitzahl, Inland, Empfänger.
  const check = (party: BillingParty, issuer = 'MM'): CustomerState => {
    const review = (reason: string): CustomerState => ({ state: 'review_required', reason });
    if (!party.company_verified) return review('COMPANY_NOT_VERIFIED');
    if (party.country !== 'DE') return review('TAX_REVIEW_REQUIRED');
    const hits = party.alixwork_customer_number ? own(issuer).filter((c) => c.number === party.alixwork_customer_number) : [];
    if (hits.length !== 1) return review(hits.length ? 'CUSTOMER_AMBIGUOUS' : 'CUSTOMER_NONE');
    if (hits[0].postal_code !== party.postal_code) return review('CUSTOMER_AMBIGUOUS');
    const f = facts(hits[0].id, issuer);
    return f.status !== 'matched' ? review(`CUSTOMER_${f.status.toUpperCase()}`) : !f.domestic ? review('TAX_REVIEW_REQUIRED') : !f.recipient ? review('NO_RECIPIENT')
      : { state: 'matched', customer_id: f.customer_id, customer_number: hits[0].number };
  };

  const store: Store = {
    settings: async () => ({ ...settings }),
    claimNonce: async (keyId, nonce) => { const k = `${keyId}:${nonce}`; if (state.nonces.has(k)) return false; state.nonces.add(k); return true; },
    resolveCustomer: async (a) => {
      if (!settings.enabled) return { outcome: 'disabled' };
      if (a.issuer !== 'MM') return { outcome: 'issuer_rejected' };
      if (issuerOff.value) return { outcome: 'issuer_not_configured' };
      const running = state.studios.get(a.studio_id);
      if (running && state.contracts.get(running)!.end_date === null) return { outcome: 'blocked', reason: 'STUDIO_CONTRACT_EXISTS', review_id: `cust:MM|${a.studio_id}` };
      if (a.checks.email !== 'verified') return { outcome: 'blocked', reason: 'EMAIL_NOT_VERIFIED', review_id: `cust:${a.studio_id}` };
      if (a.checks.company !== 'verified') return { outcome: 'blocked', reason: 'COMPANY_NOT_VERIFIED', review_id: `cust:${a.studio_id}` };
      if (!a.party.alixwork_customer_number && !own(a.issuer).some((c) => c.email === a.party.invoice_email)) {
        // eindeutig verifizierter Neukunde im Kundenbestand des Ausstellers (Attrappe; die echte Anlage prüft tests/pg/)
        customers.push({ id: `c-new-${customers.length + 1}`, number: `MM-KD-MOCK-${customers.length + 1}`, postal_code: a.party.postal_code, email: a.party.invoice_email, country: 'DE', issuer: 'MM' });
        return { outcome: 'allowed', customer_id: customers.at(-1)!.id, customer_number: customers.at(-1)!.number, created: true };
      }
      const c = check(a.party, a.issuer);
      return c.state === 'matched' ? { outcome: 'allowed', customer_id: c.customer_id, customer_number: c.customer_number!, created: false } : { outcome: 'blocked', reason: c.reason, review_id: `cust:${a.studio_id}` };
    },
    preflightStatus: async () => ({ outcome: 'not_found' }),
    flag: async (id, reason) => { state.reviews.push({ order_id: id, period_start: '', reason }); },
    getEvent: async (id) => state.events.get(id) ?? null,
    acceptContract: async (a) => tx('accept', (): AcceptOutcome => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      if (a.contract.issuer_code !== 'MM') return { outcome: 'issuer_rejected' };
      if (issuerOff.value) return { outcome: 'issuer_not_configured' };
      if (state.contracts.has(a.contract.order_id)) return { outcome: 'order_conflict' };
      if (legacyStudios.includes(a.contract.studio_id)) return { outcome: 'legacy_conflict' };
      // Ein Studio hat höchstens einen laufenden Selfservice-Vertrag.
      const other = state.studios.get(a.contract.studio_id);
      if (other && state.contracts.get(other)!.end_date === null) return { outcome: 'studio_conflict' };
      if (a.first_payment && state.intents.has(a.first_payment.payment_intent_id)) return { outcome: 'order_conflict' };
      const customer = check(a.contract.billing_party, a.contract.issuer_code);
      state.contracts.set(a.contract.order_id, structuredClone({ ...a.contract, env: 'production' as const, customer, status: 'active' as const, end_date: null }));
      state.studios.set(a.contract.studio_id, a.contract.order_id);
      if (a.first_payment) {
        const key = invoiceKey(a.contract.order_id, a.contract.contract_start);
        state.parked.set(key, { ...a.first_payment }); state.intents.set(a.first_payment.payment_intent_id, key);
      }
      const result = { ...a.result, ...acceptView(a.contract.checkout_mode, a.contract.contract_start, a.contract.first_paid_day, customer) };
      remember(a.event_id, a.event_hash, result);
      return { outcome: 'committed', result, customer };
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
      if (c.customer.state !== 'matched') return blocked((c.customer as { reason: string }).reason);
      const f = facts(c.customer.customer_id, c.issuer_code ?? 'ALIX');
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
      if (!paid && c.collection_hold) return blocked('CONTRACT_HOLD');
      if (!paid && [...state.periods.values()].some((x) => x.order_id === a.order_id && x.payment !== 'paid')) {
        state.reviews.push({ order_id: a.order_id, period_start: a.period_start, reason: 'PREDECESSOR_UNRESOLVED' });
        return blocked('PREDECESSOR_UNRESOLVED');
      }
      const number = `${(c.issuer_code ?? 'ALIX') === 'MM' ? 'RE-MM-MOCK-' : 'RE-MOCK-'}${String(++state.seq).padStart(4, '0')}`;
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
      const open = (x: Period) => ['open', 'failed', 'requires_action', 'hold'].includes(x.payment);
      const done = (o: PaymentOutcome): PaymentOutcome => {
        const result = { ok: true, event_id: a.event_id, order_id: a.order_id, period_start: a.period_start, outcome: o.outcome, reason: o.reason ?? null, invoice: null };
        remember(a.event_id, a.event_hash, result);
        return o;
      };
      const review = (reason: string) => { state.reviews.push({ order_id: a.order_id, period_start: a.period_start, reason }); if (p) p.review.push(reason); return done({ outcome: 'review', reason }); };
      // Ohne Zahlungskennung ist nur „eindeutig fehlgeschlagen, kein PaymentIntent entstanden“ zulässig (die Eingabeprüfung erzwingt das bereits).
      const intent = a.payment_intent_id;
      if (intent === null) {
        if (a.result !== 'failed' && a.result !== 'uncertain') return review('PAYMENT_INTENT_MISSING');
      } else {
        const usedBy = state.intents.get(intent);
        if (usedBy && usedBy !== key) return review('PAYMENT_INTENT_REUSED');
      }

      if (a.result === 'succeeded') {
        if (intent === null) return review('PAYMENT_INTENT_MISSING');
        if (a.amount_minor !== price.gross_minor) return review('AMOUNT_MISMATCH');
        const parked = state.parked.get(key);
        if (p?.payment_intent_id === intent && !open(p)) return done({ outcome: 'already' });
        if (parked) return parked.payment_intent_id === intent ? done({ outcome: 'already' }) : review('DUPLICATE_PAYMENT');
        if (p && !open(p)) return review('DUPLICATE_PAYMENT');
        state.intents.set(intent, key); state.lastEvent.set(key, a.occurred_at);
        if (!p) { state.parked.set(key, { payment_intent_id: intent, amount_minor: a.amount_minor, occurred_at: a.occurred_at }); return done({ outcome: 'parked' }); }
        p.payment = 'paid'; p.payment_intent_id = intent;
        state.ledger.push({ invoice_id: p.invoice_id, payment_intent_id: intent, amount_minor: a.amount_minor });
        return done({ outcome: 'booked' });
      }
      if (a.result === 'failed' || a.result === 'requires_action' || a.result === 'uncertain') {
        if (!p) return done({ outcome: 'ignored', reason: 'NO_INVOICE' });
        if (!open(p)) return done({ outcome: 'ignored', reason: 'STALE' });
        if ((state.lastEvent.get(key) ?? '') > a.occurred_at) return done({ outcome: 'ignored', reason: 'STALE' });
        p.payment = a.result === 'uncertain' ? 'hold' : a.result; state.lastEvent.set(key, a.occurred_at);
        if (a.action) state.actions.set(key, { ...a.action, delivery: 'not_sent' });
        if (p.payment === 'hold') { p.review.push('PAYMENT_OUTCOME_UNCERTAIN'); state.reviews.push({ order_id: a.order_id, period_start: a.period_start, reason: 'PAYMENT_OUTCOME_UNCERTAIN' }); return done({ outcome: 'recorded', reason: 'hold' }); }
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
      if (state.contracts.get(id)?.collection_hold || state.contracts.get(id)?.authorization_revoked || [...state.periods.values()].some((x) => x.order_id === id && x.period_start < start && x.payment !== 'paid')) return 'blocked';
      if (p.collection !== 'not_requested') return 'already';
      p.collection = 'requested'; return 'reserved';
    },
    finishCollection: async (id, start, s) => {
      const p = state.periods.get(invoiceKey(id, start));
      if (p && (p.collection === 'requested' || p.collection === 'uncertain')) p.collection = s;
      if (p && s === 'hold') state.reviews.push({ order_id: id, period_start: start, reason: 'COLLECTION_OUTCOME_UNCERTAIN' });
    },
    reserveMail: async (invoiceId) => {
      const p = [...state.periods.values()].find((x) => x.invoice_id === invoiceId);
      if (!p || (p.delivery !== 'not_sent' && p.delivery !== 'failed')) return false;
      p.delivery = 'sending'; return true;
    },
    finishMail: async (invoiceId, s) => { const p = [...state.periods.values()].find((x) => x.invoice_id === invoiceId); if (p && p.delivery === 'sending') p.delivery = s; },
    revoke: async (a) => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const c = state.contracts.get(a.order_id);
      if (!c) return { outcome: 'contract_not_found' };
      c.collection_hold = true; c.authorization_revoked = true; state.reviews.push({ order_id: a.order_id, period_start: '', reason: 'AUTHORIZATION_REVOKED' });
      remember(a.event_id, a.event_hash, a.result);
      return { outcome: 'committed' };
    },
    cancel: async (a) => {
      if (!settings.enabled) return { outcome: 'disabled' };
      const seen = state.events.get(a.event_id);
      if (seen) return seen.hash === a.event_hash ? { outcome: 'replayed', result: seen.result } : { outcome: 'idempotency_conflict' };
      const c = state.contracts.get(a.order_id);
      if (!c) return { outcome: 'contract_not_found' };
      c.status = 'cancelled'; c.end_date = a.end_date; remember(a.event_id, a.event_hash, a.result);
      return { outcome: 'committed' };
    },
    document: async () => null,
    reserveAction: async (id, start, hash) => {
      const key = invoiceKey(id, start), a = state.actions.get(key), p = state.periods.get(key);
      if (!a || !p || a.hash !== hash) return { outcome: 'blocked', reason: 'ACTION_UNKNOWN' };
      if (a.delivery !== 'not_sent' && a.delivery !== 'failed') return { outcome: 'already' };
      a.delivery = 'sending';
      return { outcome: 'reserved', recipient: 'rechnung@musterstudio.example', customer_name: 'Musterstudio (Test) GmbH', number: p.number, gross_minor: p.price.gross_minor, expires_at: a.expires_at };
    },
    finishAction: async (id, start, _hash, s) => { const a = state.actions.get(invoiceKey(id, start)); if (a && a.delivery === 'sending') a.delivery = s; },
  };

  // Attrappen für alle Außenwirkungen: kein Netz, kein Mailanbieter, kein Stripe.
  const sent = { collections: [] as CollectionRequest[], statusChecks: [] as string[], mails: [] as string[], actionMails: [] as ActionMail[] };
  const behaviour = { collection: 'accepted' as 'accepted' | 'rejected' | 'uncertain' | 'throw', status: 'accepted' as 'accepted' | 'unknown' | 'unreachable', mail: 'sent' as 'sent' | 'failed' | 'uncertain' };
  const out: Outbound = {
    sendCollection: async (req) => { sent.collections.push(req); if (behaviour.collection === 'throw') throw new Error('timeout'); return behaviour.collection; },
    collectionStatus: async (id) => { sent.statusChecks.push(id); return behaviour.status; },
    sendInvoiceMail: async (id) => { sent.mails.push(id); return behaviour.mail; },
    sendActionMail: async (m) => { sent.actionMails.push(m); return behaviour.mail; },
  };
  return {
    settings, faults, behaviour, sent, customers, clock, issuerOff,
    /** Bestandsvertrag (Alix Lasers GmbH) so, wie er vor der Betreiberentscheidung gespeichert wurde: ohne Ausstellerfeld. */
    seedLegacy(c: Omit<Contract, 'env' | 'status' | 'end_date' | 'issuer_code'>) { state.contracts.set(c.order_id, structuredClone({ ...c, env: 'production' as const, status: 'active' as const, end_date: null })); state.studios.set(c.studio_id, c.order_id); },
    deps: { store, out, eaOrigin: 'https://eanamnese.example.invalid', now: () => new Date(clock.now), verify: { vat: async () => 'valid' as const } },
    /** Attrappe der Prüflisten-Entscheidung (echt: ea_ss_review_decide, nur Super Admin). */
    link(orderId: string, customerId: string, approvedBy: string): 'linked' | 'blocked' {
      const c = state.contracts.get(orderId), f = facts(customerId, c?.issuer_code ?? 'ALIX');
      if (!c || c.customer.state === 'matched' || f.status !== 'matched' || !f.domestic || !f.recipient || !approvedBy) return 'blocked';
      c.customer = { state: 'matched', customer_id: customerId }; state.audit.push(`link:${orderId}:${approvedBy}`);
      return 'linked';
    },
    get state() { return state; },
    /** Attrappe der manuellen Einzugssperre (echt: ea_ss_hold, nur Super Admin). */
    hold(orderId: string, on: boolean) { const c = state.contracts.get(orderId); if (c) c.collection_hold = on; },
    invoices: () => [...state.periods.values()],
    period: (orderId: string, start: string) => state.periods.get(invoiceKey(orderId, start)),
  };
}
export type World = ReturnType<typeof world>;
export type { CollectionState, DeliveryState, Period };
