/** Unterschriebene Angebote, deren automatische Umwandlung erneut versucht werden soll. */
export const SIGNED_RETRY_DAYS = 14;

type RetryOffer = { offerNumber?: string; status?: string; signedAt?: string };

const baseNumber = (offerNumber: string) => offerNumber.replace(/^ANG-/i, '').replace(/^AB-/i, '');

/** Auftragsnummern (neu mit "AB-", alt ohne Präfix), unter denen ein Auftrag zum Angebot liegen kann. */
export function orderNumbersForOffer(offerNumber: string): string[] {
  const base = baseNumber(offerNumber);
  return base ? [`AB-${base}`, base] : [];
}

/**
 * Nur Angebote mit Status „signed“ (noch nicht „order“), in den letzten SIGNED_RETRY_DAYS Tagen unterschrieben,
 * ohne sichtbaren Auftrag und in dieser Sitzung noch nicht erneut versucht. Die Umwandlung selbst ist idempotent.
 */
export function signedOffersNeedingOrder(
  offers: RetryOffer[], existingOrderNumbers: Set<string>, attempted: Set<string>, now = Date.now(),
): string[] {
  const maxAge = SIGNED_RETRY_DAYS * 86400000;
  return offers.flatMap((o) => {
    const num = o.offerNumber || '';
    if (!num || o.status !== 'signed' || attempted.has(num)) return [];
    const signed = o.signedAt ? new Date(o.signedAt).getTime() : NaN;
    if (!Number.isFinite(signed) || now - signed > maxAge || signed - now > 86400000) return [];
    if (orderNumbersForOffer(num).some((n) => existingOrderNumbers.has(n))) return [];
    return [num];
  });
}
