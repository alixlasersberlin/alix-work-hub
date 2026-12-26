// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/rpc_store.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT. Speicher über die Datenbankfunktionen aus sql/001_ea_selfservice.sql.txt.
// `rpc` ist im Betrieb supabase.rpc (Dienstkonto), in den Tests ein direkter Aufruf der lokalen PostgreSQL-Testdatenbank.
import { periodPrice } from './pricing.ts';
import type { AcceptOutcome, ActionReservation, Contract, InvoiceDocument, PaymentOutcome, Period, PreflightState, ResolveOutcome, Settings, Store } from './core.ts';

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
type Json = Record<string, any>;

export function rpcStore(rpc: Rpc, sandbox: boolean): Store {
  const call = async (fn: string, args: Record<string, unknown> = {}) => (await rpc(fn, args)) as Json;
  const state = async (orderId: string): Promise<Json> => call('ea_ss_state', { p_order_id: orderId, p_sandbox: sandbox });
  const toContract = (c: Json): Contract => ({
    order_id: c.order_id, studio_id: c.studio_id, env: c.env, tariff_code: c.tariff_code, checkout_mode: c.checkout_mode, contract_start: c.contract_start,
    first_paid_day: c.first_paid_day, min_term_end: c.min_term_end, cancel_by: c.cancel_by, billing_party: c.billing_party, customer: c.customer, status: c.status, end_date: c.end_date ?? null,
    collection_hold: c.collection_hold !== null && typeof c.collection_hold === 'object',
    documents: c.documents ?? null, terms: c.terms, authorization_revoked: c.payment_authorization?.status === 'revoked',
    // Der Aussteller stammt ausschließlich aus dem gespeicherten Vertrag; ohne Eintrag ist der Vertrag Bestand (ALIX).
    issuer_code: c.issuer?.code === 'MM' ? 'MM' : 'ALIX',
  });
  return {
    settings: async () => (await call('ea_ss_settings')) as Settings,
    claimNonce: async (keyId, nonce) => (await rpc('ea_ss_nonce', { p_key_id: keyId, p_nonce: nonce, p_sandbox: sandbox })) === true,
    resolveCustomer: async (a) => (await call('ea_ss_resolve_customer', { p_event_id: a.event_id, p_studio_id: a.studio_id, p_party: a.party, p_checks: a.checks, p_sandbox: sandbox, p_issuer: a.issuer })) as ResolveOutcome,
    preflightStatus: async (id) => {
      const s = await call('ea_ss_preflight_status', { p_event_id: id, p_sandbox: sandbox });
      if (s.outcome === 'allowed') return { outcome: 'allowed', studio_id: s.studio_id, checks: s.checks, evaluated_at: s.evaluated_at, customer_id: s.customer_id, customer_number: s.customer_number, created: s.created === true, issuer_code: s.issuer ?? 'ALIX' };
      if (s.outcome === 'blocked') return { outcome: 'blocked', studio_id: s.studio_id, checks: s.checks, evaluated_at: s.evaluated_at, reason: s.reason, review_id: s.review_id ?? null, issuer_code: s.issuer ?? 'ALIX' };
      return { outcome: s.outcome === 'disabled' ? 'disabled' : 'not_found' } as PreflightState;
    },
    flag: async (id, reason) => { await rpc('ea_ss_flag', { p_order_id: id, p_reason: reason, p_sandbox: sandbox }); },
    getEvent: async (id) => ((await rpc('ea_ss_event', { p_event_id: id, p_sandbox: sandbox })) as { hash: string; result: Record<string, unknown> } | null) ?? null,
    acceptContract: async (a) => (await call('ea_ss_accept', { p_event_id: a.event_id, p_event_hash: a.event_hash, p_contract: a.contract, p_first_payment: a.first_payment, p_result: a.result, p_sandbox: sandbox })) as AcceptOutcome,
    getContract: async (id) => { const s = await state(id); return s.contract ? toContract(s.contract) : null; },
    contractIds: async (offset, size) => (await rpc('ea_ss_contract_ids', { p_offset: offset, p_size: size, p_sandbox: sandbox })) as string[],
    periods: async (id) => {
      const s = await state(id);
      if (!s.contract) return [];
      return (s.periods as Json[]).map((m): Period => ({
        order_id: m.order_id, period_start: m.period_start, period_end: m.period_end, installment_no: m.installment_no,
        price: periodPrice(s.contract.tariff_code, s.contract.checkout_mode, m.installment_no - 1)!,
        invoice_id: m.invoice_id, number: m.number, invoice_date: m.invoice_date, payment: m.payment, payment_intent_id: m.payment_intent_id ?? null, paid_on: m.paid_on ?? null,
        collection: m.collection, delivery: m.delivery, review: m.review ?? [],
      }));
    },
    hasParkedPayment: async (id, start) => ((await state(id)).parked ?? []).includes(start),
    issue: async (a) => (await call('ea_ss_issue', { p_order_id: a.order_id, p_period_start: a.period_start, p_today: a.today, p_expected_gross_minor: a.expected_gross_minor, p_sandbox: sandbox })) as never,
    recordPayment: async (a) => (await call('ea_ss_record_payment', {
      p_event_id: a.event_id, p_event_hash: a.event_hash, p_order_id: a.order_id, p_period_start: a.period_start, p_period_end: a.period_end,
      p_payment_intent_id: a.payment_intent_id, p_result: a.result, p_amount_minor: a.amount_minor, p_currency: a.currency, p_occurred_at: a.occurred_at,
      p_failure_code: a.failure_code, p_collection_id: a.collection_id, p_invoice_id: a.invoice_id, p_action: a.action, p_sandbox: sandbox,
    })) as PaymentOutcome,
    reserveCollection: async (id, start) => (await rpc('ea_ss_collection', { p_order_id: id, p_period_start: start, p_action: 'reserve', p_state: null, p_sandbox: sandbox })) as 'reserved' | 'already' | 'blocked',
    finishCollection: async (id, start, s) => { await rpc('ea_ss_collection', { p_order_id: id, p_period_start: start, p_action: 'finish', p_state: s, p_sandbox: sandbox }); },
    reserveMail: async (invoiceId) => (await call('ea_ss_mail', { p_invoice_id: invoiceId, p_action: 'reserve', p_state: null, p_provider_id: null, p_error: null, p_sandbox: sandbox })).outcome === 'reserved',
    finishMail: async (invoiceId, s, info) => { await rpc('ea_ss_mail', { p_invoice_id: invoiceId, p_action: 'finish', p_state: s, p_provider_id: info?.provider_id ?? null, p_error: info?.error ?? null, p_sandbox: sandbox }); },
    document: async (invoiceId) => {
      const d = (await rpc('ea_ss_document', { p_invoice_id: invoiceId, p_sandbox: sandbox })) as Json | null;
      if (!d) return null;
      const pr = d.price;
      return {
        invoice_id: d.invoice_id, order_id: d.order_id, number: d.number, invoice_date: d.invoice_date, period_start: d.period_start, period_end: d.period_end, installment_no: d.installment_no,
        price: { tariff_code: '', sku: pr.sku, name: pr.name, installment_no: pr.installment_no, discounted: pr.discounted, list_net_minor: pr.list_net_minor, discount_net_minor: pr.discount_net_minor, net_minor: pr.net_minor, tax_minor: pr.tax_minor, gross_minor: pr.gross_minor },
        customer_name: d.customer_name, customer_number: d.customer_number, billing_address: d.billing_address, recipient: d.recipient ?? null, payment: d.payment, paid_on: d.paid_on ?? null, simulation: d.simulation === true, issuer_code: d.issuer_code === 'MM' ? 'MM' : 'ALIX',
      } satisfies InvoiceDocument;
    },
    reserveAction: async (id, start, hash) => (await call('ea_ss_action', { p_order_id: id, p_period_start: start, p_hash: hash, p_action: 'reserve', p_state: null, p_provider_id: null, p_sandbox: sandbox })) as ActionReservation,
    finishAction: async (id, start, hash, s, providerId) => { await rpc('ea_ss_action', { p_order_id: id, p_period_start: start, p_hash: hash, p_action: 'finish', p_state: s, p_provider_id: providerId ?? null, p_sandbox: sandbox }); },
    revoke: async (a) => (await call('ea_ss_revoke', { p_event_id: a.event_id, p_event_hash: a.event_hash, p_order_id: a.order_id, p_revoked_at: a.revoked_at, p_result: a.result, p_sandbox: sandbox })) as never,
    cancel: async (a) => (await call('ea_ss_cancel', { p_event_id: a.event_id, p_event_hash: a.event_hash, p_order_id: a.order_id, p_end_date: a.end_date, p_result: a.result, p_sandbox: sandbox })) as AcceptOutcome,
  };
}
