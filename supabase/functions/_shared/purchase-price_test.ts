import { assertEquals } from 'jsr:@std/assert@1';
import { offerDiscount, offerPurchasePrice, purchasePrice } from './purchase-price.ts';

Deno.test('Kaufpreis ist Gerätepreis minus Rabatt (ANG-2026-04788)', () => {
  const payload = { totals: { gross: 102600 }, payment: { price: 102600, discount: 18000, down: 25000 } };
  assertEquals(offerPurchasePrice(payload), 84600);
  assertEquals(offerDiscount(payload), 18000);
});

Deno.test('Anzahlung mindert den Kaufpreis nicht, ohne Rabatt bleibt der Preis', () => {
  assertEquals(offerPurchasePrice({ totals: { gross: 16900 }, payment: { discount: 5900, down: 2000 } }), 11000);
  assertEquals(offerPurchasePrice({ totals: { gross: 34900 }, payment: { down: 3000 } }), 34900);
  assertEquals(offerPurchasePrice({ totals: { gross: 34900 } }), 34900);
});

Deno.test('fehlende oder ungültige Werte ergeben nie einen negativen Betrag', () => {
  assertEquals(offerPurchasePrice({}), 0);
  assertEquals(purchasePrice(1000, 5000), 0);
  assertEquals(purchasePrice(1000, -50), 1000);
});
