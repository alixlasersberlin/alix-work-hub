/**
 * Zahlungsübersicht eines Angebots aus dem gespeicherten Snapshot.
 * Miete: Die im Angebot erfasste monatliche Miete gilt unverändert; sie wird nie
 * aus Preis/Laufzeit zurückgerechnet. Die Anzahlung ist dort eine Kaution.
 */
export type OfferPaymentSummary = {
  kind: 'direct' | 'rent' | 'financed';
  down: number;
  discount: number;
  term: number;
  /** Finanzierungsbasis (Kauf-/Finanzierungsarten) bzw. Einmalzahlung. */
  base: number;
  /** Monatliche Rate bzw. Miete. */
  rate: number;
  /** Nur Miete: Restwert nach Kaution und allen Mieten. */
  residual: number;
};

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function offerPaymentSummary(payment: any, grossTotal: unknown): OfferPaymentSummary {
  const type = String(payment?.type || '');
  const discount = Math.max(0, num(payment?.discount));
  const price = num(payment?.price) || num(grossTotal);
  const down = Math.max(0, num(payment?.down));
  const term = Math.max(0, num(payment?.term));
  const savedRate = Math.max(0, num(payment?.rate));
  const base = Math.max(0, price - down - discount);

  if (!type || type === 'Direktkauf') {
    return { kind: 'direct', down, discount, term: 0, base, rate: 0, residual: 0 };
  }
  if (type === 'Miete') {
    return {
      kind: 'rent', down, discount, term, base,
      rate: savedRate,
      residual: Math.max(0, price - down - savedRate * term),
    };
  }
  return {
    kind: 'financed', down, discount, term, base,
    rate: savedRate > 0 ? savedRate : (term > 0 ? base / term : 0),
    residual: 0,
  };
}
