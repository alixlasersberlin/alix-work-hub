import { describe, expect, it } from 'vitest';
import { calcLineDiscount, orderItemDiscount, orderItemDiscountFields } from './line-discount';

describe('Positionsrabatt vom Einzelpreis', () => {
  it('Prozent: 10 % von 32.900 € ergibt 29.610 € je Stück', () => {
    const d = calcLineDiscount({ quantity: 1, rate: 32900, discount_mode: 'pct', discount_value: 10 });
    expect(d.unitDiscount).toBe(3290);
    expect(d.unitPrice).toBe(29610);
    expect(d.lineTotal).toBe(29610);
  });
  it('Betrag wird je Stück vom Einzelpreis abgezogen: 2 × (1.000 € − 150 €) = 1.700 €', () => {
    const d = calcLineDiscount({ quantity: 2, rate: 1000, discount_mode: 'eur', discount_value: 150 });
    expect(d.discountTotal).toBe(300);
    expect(d.lineTotal).toBe(1700);
  });
  it('Summe + Rabatt ergibt immer Menge × Einzelpreis', () => {
    const d = calcLineDiscount({ quantity: 3, rate: 333.33, discount_mode: 'pct', discount_value: 7.5 });
    expect(Math.round((d.lineTotal + d.discountTotal) * 100) / 100).toBe(999.99);
  });
  it('Rabatt kann den Einzelpreis nicht übersteigen', () => {
    expect(calcLineDiscount({ quantity: 1, rate: 100, discount_mode: 'eur', discount_value: 500 }).lineTotal).toBe(0);
    expect(calcLineDiscount({ quantity: 1, rate: 100, discount_mode: 'pct', discount_value: 150 }).lineTotal).toBe(0);
  });
  it('ohne Rabatt bleibt die Summe Menge × Einzelpreis', () => {
    const d = calcLineDiscount({ quantity: 2, rate: 50 });
    expect([d.hasDiscount, d.lineTotal]).toEqual([false, 100]);
  });
  it('Auftragsposten speichert den Positionsrabatt und liest ihn identisch zurück', () => {
    const line = { quantity: 2, rate: 1000, discount_mode: 'pct', discount_value: 10 };
    const f = orderItemDiscountFields(line);
    expect([f.discount, f.amount]).toEqual([200, 1800]);
    const back = orderItemDiscount({ quantity: 2, rate: 1000, discount: f.discount, raw_data: { line_discount: f.line_discount } });
    expect([back.mode, back.discountTotal, back.lineTotal]).toEqual(['pct', 200, 1800]);
    expect(orderItemDiscount({ quantity: 2, rate: 1000, discount: 300 }).lineTotal).toBe(1700);
  });
});
