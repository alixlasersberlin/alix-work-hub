// NUR TEST: ausschließlich künstliche Studios, Kunden und Zahlungskennungen.
import { contractTerms, paidPeriod, type Mode } from '../src/schedule.ts';
import { periodPrice, tariffOf } from '../src/pricing.ts';
import { DOCUMENTS, VERSION, type ContractEvent, type PaymentEvent, type PaymentResult } from '../src/wire.ts';
import type { TestCustomer } from './memory_store.ts';

export const CUSTOMERS: TestCustomer[] = [
  { id: 'c-1', number: 'KD-TEST-2001', postal_code: '00001', email: 'rechnung@musterstudio.example', country: 'DE' },
  { id: 'c-2', number: 'KD-TEST-2002', postal_code: '00002', email: 'rechnung@zweitstudio.example', country: 'DE' },
  { id: 'c-3', number: 'KD-TEST-2003', postal_code: '00003', email: 'rechnung@drittstudio.example', country: 'DE' },
  { id: 'c-nomail', number: 'KD-TEST-OHNE-MAIL', postal_code: '00004', email: '', country: 'DE' },
  { id: 'c-at', number: 'KD-TEST-AT', postal_code: '1010', email: 'at@x.example', country: 'Österreich', locked: true },
  { id: 'c-dup-a', number: 'KD-TEST-DOPPELT', postal_code: '00005', email: 'a@x.example', country: 'DE' },
  { id: 'c-dup-b', number: 'KD-TEST-DOPPELT', postal_code: '00005', email: 'b@x.example', country: 'DE' },
];
export const TARIFF_CODES = ['booking', 'anamnesis', 'booking-anamnesis'] as const;
export const EXPECTED = {
  booking: { sku: 'EA-TERM-PLUS', regular: [1995, 379, 2374], discounted: [1895, 360, 2255] },
  anamnesis: { sku: 'EA-ANAM-PLUS', regular: [1995, 379, 2374], discounted: [1895, 360, 2255] },
  'booking-anamnesis': { sku: 'EA-PRO', regular: [2995, 569, 3564], discounted: [2845, 541, 3386] },
} as const;

/** Mittag UTC desselben Tages: in Berlin sicher derselbe Kalendertag. */
export const noon = (day: string) => `${day}T11:00:00Z`;
export const pi = (label: string) => `pi_test_${label.replace(/[^A-Za-z0-9]/g, '_')}`;

export function contractEvent(orderId: string, code: string, mode: Mode, start: string, over: Partial<ContractEvent> = {}, customer = 'KD-TEST-2001', postal = '00001'): ContractEvent {
  const terms = contractTerms(mode, start), first = periodPrice(code, mode, 0)!, regular = periodPrice(code, 'free_start', 0)!, span = paidPeriod(mode, start, 0);
  return {
    version: VERSION, event_type: 'contract.accepted', event_id: `evt-contract-${orderId}`, order_id: orderId, studio_id: `studio-${orderId}`,
    service_channel: 'selfservice', tariff_code: code, checkout_mode: mode, status: 'active', contract_start: start,
    first_paid_day: terms.first_paid_day, min_term_end: terms.min_term_end, cancel_by: terms.cancel_by, discounted_paid_periods: terms.discounted_paid_periods,
    currency: 'EUR', list_net_minor: tariffOf(code)!.net_minor,
    regular: { net_minor: regular.net_minor, tax_minor: regular.tax_minor, gross_minor: regular.gross_minor },
    first_paid_period: { period_start: span.period_start, period_end: span.period_end, net_minor: first.net_minor, tax_minor: first.tax_minor, gross_minor: first.gross_minor },
    payment: mode === 'direct' ? { payment_intent_id: pi(`${orderId}_0`), status: 'succeeded', amount_minor: first.gross_minor, paid_at: noon(start) } : null,
    billing_party: { company_name: 'Musterstudio (Test) GmbH', street: 'Teststraße 1', postal_code: postal, city: 'Teststadt', country: 'DE', vat_id: null, invoice_email: 'rechnung@musterstudio.example', alixwork_customer_number: customer, company_verified: true },
    accepted_at: noon(start),
    // Neue Verträge: Medi Metropole GmbH mit genau ihren Fassungen.
    issuer_code: 'MM', documents: { ...DOCUMENTS, accepted_at: noon(start) }, ...over,
  };
}
export function paymentEvent(orderId: string, code: string, mode: Mode, start: string, k: number, result: PaymentResult, over: Partial<PaymentEvent> = {}): PaymentEvent {
  const span = paidPeriod(mode, start, k), price = periodPrice(code, mode, k)!;
  return {
    version: VERSION, event_type: 'payment.result', event_id: `evt-pay-${orderId}-${k}-${result}`, order_id: orderId, period_start: span.period_start, period_end: span.period_end,
    collection_id: null, invoice_id: null, payment_intent_id: pi(`${orderId}_${k}`), result, amount_minor: price.gross_minor, currency: 'EUR',
    occurred_at: noon(span.period_start), failure_code: result === 'failed' ? 'card_declined' : null, ...over,
  };
}
