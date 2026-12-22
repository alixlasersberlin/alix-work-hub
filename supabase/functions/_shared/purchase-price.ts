/**
 * Kaufpreis = bestätigter Gerätepreis minus vereinbarter Gesamtrabatt aus der Zahlungsvereinbarung.
 * Die Anzahlung mindert nur den Restbetrag, nie den Kaufpreis. Gleiche Regel wie
 * src/lib/sales/order-purchase-price.ts, damit Auftrag, E-Mails und PDFs denselben Betrag nennen.
 */
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const cents = (n: number) => Math.round(n * 100) / 100;

export function purchasePrice(devicePrice: unknown, discount: unknown): number {
  return cents(Math.max(0, num(devicePrice) - Math.max(0, num(discount))));
}

/** Vereinbarter Gesamtrabatt eines Angebots-Snapshots (0, wenn keiner gespeichert ist). */
export function offerDiscount(payload: any): number {
  return cents(Math.max(0, num(payload?.payment?.discount)));
}

/** Kaufpreis eines Angebots-Snapshots: totals.gross minus payment.discount. */
export function offerPurchasePrice(payload: any): number {
  return purchasePrice(payload?.totals?.gross, offerDiscount(payload));
}
