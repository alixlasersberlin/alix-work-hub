import { describe, expect, it } from 'vitest';
import { orderDiscountBreakdown, orderPurchasePrice } from './order-purchase-price';

describe('orderPurchasePrice', () => {
  it('zieht den Rabatt vom Gerätepreis ab (AB-2026-04788)', () => {
    expect(orderPurchasePrice(102600, 18000)).toBe(84600);
  });
  it('folgt der bestätigten Regel 16.900 − 5.900 = 11.000', () => {
    expect(orderPurchasePrice(16900, 5900)).toBe(11000);
  });
  it('lässt den Preis ohne Rabatt unverändert und wird nie negativ', () => {
    expect(orderPurchasePrice(34900, 0)).toBe(34900);
    expect(orderPurchasePrice(34900, undefined)).toBe(34900);
    expect(orderPurchasePrice(1000, 5000)).toBe(0);
  });
});

describe('orderDiscountBreakdown', () => {
  it('zeigt Zwischensumme, Rabatt und Gesamt, wenn die Beträge aufgehen', () => {
    expect(orderDiscountBreakdown(102600, 18000, 84600)).toEqual({ subtotal: 102600, discount: 18000, total: 84600 });
  });
  it('zeigt keine Rabattzeile, wenn der Auftragsbetrag nicht dazu passt', () => {
    expect(orderDiscountBreakdown(102600, 18000, 102600)).toBeNull();
    expect(orderDiscountBreakdown(39900, 11481, 36000)).toBeNull();
    expect(orderDiscountBreakdown(102600, 0, 102600)).toBeNull();
  });
});
