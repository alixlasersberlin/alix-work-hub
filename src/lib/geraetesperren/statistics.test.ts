import { describe, expect, it } from 'vitest';
import { lockStatistics, type StatisticsLock, type PaymentEvidence } from './statistics';
const lock = (id: string, extra: Partial<StatisticsLock> = {}): StatisticsLock => ({ id, customer_id: id, invoice_id: `inv-${id}`, amount: 100, currency: 'EUR', return_date: '2026-12-01', ...extra });
const payment = (id: string, date: string, amount = 100, extra: Partial<PaymentEvidence> = {}): PaymentEvidence => ({ id: `pay-${id}`, invoiceId: `inv-${id}`, date, amount, currency: 'EUR', ...extra });
const stats = (ls: StatisticsLock[], es: PaymentEvidence[]) => lockStatistics(ls, es, '2026-12-18');
describe('Gerätesperren-Zahlungsstatistik', () => {
  it('zählt Kunden erst nach vollständiger Bezahlung aller ihrer Fälle', () => {
    const s = stats([lock('a', { customer_id: 'kunde' }), lock('b', { customer_id: 'kunde' }), lock('c')], [payment('a', '2026-12-05'), payment('c', '2026-12-09')]);
    expect(s.customers).toBe(2); expect(s.paidCustomers).toBe(1); expect(s.quota).toBe(50);
  });
  it('berechnet volle Zahlungsdauer erst nach der letzten Teilzahlung, Mittelwert und Median', () => {
    const s = stats([lock('a'), lock('b'), lock('c')], [payment('a', '2026-12-02', 40), payment('a', '2026-12-11', 60, { id: 'rest' }), payment('b', '2026-12-03'), payment('c', '2026-12-07')]);
    expect(s.average).toBe(6); expect(s.median).toBe(6); expect(s.min).toBe(2); expect(s.max).toBe(10); expect(s.buckets.map(b => b.count)).toEqual([2, 1, 0, 0, 0]);
  });
  it('wertet Aufhebung, alte Zahlungen, falsche Währungen und zukünftige Daten nicht als Zahlung', () => {
    const s = stats([lock('a', { status: 'aufgehoben' })], [payment('a', '2026-11-30'), payment('a', '2026-12-02', 100, { currency: 'CHF' }), payment('a', '2027-01-01')]);
    expect(s.paidCases).toBe(0); expect(s.releasedWithoutProof).toBe(1); expect(s.average).toBeNull();
  });
  it('zieht Gegenbuchungen ab, aber nicht die Rückgabe einer früheren Zahlung', () => {
    const s = stats([lock('a'), lock('b')], [payment('a', '2026-12-02'), payment('a', '2026-12-04', -100, { id: 'rev', reversalOf: 'pay-a' }), payment('b', '2026-12-02'), payment('b', '2026-12-01', -100, { id: 'old-rev', reversalOf: 'old-pay' })]);
    expect(s.paidCases).toBe(1); expect(s.quota).toBe(50);
  });
  it('verwendet direkte Buchungen statt Banknachweise doppelt zu zählen', () => {
    const s = stats([lock('a')], [payment('a', '2026-12-02', 60), payment('a', '2026-12-03', 60, { id: 'journal', lockId: 'a' })]);
    expect(s.paidCases).toBe(0); expect(s.partialCases).toBe(1); expect(s.money[0].received).toBe(60);
  });
  it('trennt Währungen und zählt mehrdeutige Rechnungslinks nicht mehrfach', () => {
    const s = stats([lock('a'), lock('b', { invoice_id: 'inv-a' }), lock('c', { currency: 'CHF' })], [payment('a', '2026-12-02'), payment('c', '2026-12-02', 100, { currency: 'CHF' })]);
    expect(s.paidCases).toBe(1); expect(s.money.map(m => [m.currency, m.total])).toEqual([['EUR', 200], ['CHF', 100]]);
  });
  it('zeigt ohne Daten keine erfundene Quote oder Dauer', () => {
    const s = stats([], []); expect(s.quota).toBeNull(); expect(s.average).toBeNull(); expect(s.total).toBe(0);
  });
  it('lässt ungültige Rücklastschriftdaten und Beträge außerhalb der Zeitberechnung', () => {
    const s = stats([lock('a', { return_date: '2026-02-30' }), lock('b', { amount: -1 })], [payment('a', '2026-12-03')]);
    expect(s.invalid).toBe(2); expect(s.average).toBeNull();
  });
});