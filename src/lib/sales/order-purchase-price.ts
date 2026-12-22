/**
 * Kaufpreis eines Auftrags: bestätigter Gerätepreis minus vereinbarter Gesamtrabatt.
 * Die Anzahlung mindert nur den Restbetrag, nie den Kaufpreis.
 */
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const cents = (n: number) => Math.round(n * 100) / 100;

export function orderPurchasePrice(devicePrice: unknown, discount: unknown): number {
  return cents(Math.max(0, num(devicePrice) - Math.max(0, num(discount))));
}

/**
 * Rabattzeile für die Auftragsbestätigung: nur wenn Positionssumme minus Rabatt
 * genau den gespeicherten Auftragsbetrag ergibt, sonst keine Zeile (null).
 */
export function orderDiscountBreakdown(
  linesSum: unknown,
  discount: unknown,
  orderTotal: unknown,
): { subtotal: number; discount: number; total: number } | null {
  const d = cents(Math.max(0, num(discount)));
  const total = cents(num(orderTotal));
  const subtotal = cents(num(linesSum));
  if (d <= 0 || total <= 0) return null;
  if (Math.abs(orderPurchasePrice(subtotal, d) - total) > 0.005) return null;
  return { subtotal, discount: d, total };
}
