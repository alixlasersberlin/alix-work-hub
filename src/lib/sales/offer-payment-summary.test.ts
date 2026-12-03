import { describe, it, expect } from 'vitest';
import { offerPaymentSummary } from './offer-payment-summary';

describe('offerPaymentSummary', () => {
  it('Miete zeigt die erfasste monatliche Miete, nicht Preis/Laufzeit (ANG-2026-04751)', () => {
    const s = offerPaymentSummary({ type: 'Miete', price: 17390, down: 3300, term: 36, rate: 119, discount: 0 }, 17390);
    expect(s.kind).toBe('rent');
    expect(s.rate).toBe(119);
    expect(s.down).toBe(3300);
    expect(s.residual).toBe(17390 - 3300 - 119 * 36);
  });

  it('Miete ohne erfasste Miete rechnet keine Rate zurück', () => {
    const s = offerPaymentSummary({ type: 'Miete', price: 17390, down: 3300, term: 36 }, 17390);
    expect(s.rate).toBe(0);
  });

  it('Ratenzahlung teilt die Basis durch die Laufzeit', () => {
    const s = offerPaymentSummary({ type: 'Ratenzahlung', price: 12000, down: 2000, term: 10, discount: 0 }, 12000);
    expect(s.kind).toBe('financed');
    expect(s.base).toBe(10000);
    expect(s.rate).toBe(1000);
  });

  it('Direktkauf hat keine Rate', () => {
    const s = offerPaymentSummary({ type: 'Direktkauf', price: 5000, down: 1000 }, 5000);
    expect(s.kind).toBe('direct');
    expect(s.base).toBe(4000);
    expect(s.rate).toBe(0);
  });
});
