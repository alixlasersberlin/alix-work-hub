import type { OfferSnapshot } from '@/lib/offers-store';

export function isCustomerSignedOffer(offer: OfferSnapshot): boolean {
  return offer.status === 'signed' || offer.status === 'order' || Boolean(offer.signedAt);
}

export function signedOfferDate(offer: OfferSnapshot): string | undefined {
  return offer.signedAt || offer.offerDate || offer.createdAt;
}

export function sortSignedOffers(offers: OfferSnapshot[], ascending = false): OfferSnapshot[] {
  const timestamp = (offer: OfferSnapshot) => {
    const value = Date.parse(signedOfferDate(offer) || '');
    return Number.isFinite(value) ? value : 0;
  };
  return offers.filter(isCustomerSignedOffer).sort((a, b) =>
    (ascending ? timestamp(a) - timestamp(b) : timestamp(b) - timestamp(a)) ||
    a.offerNumber.localeCompare(b.offerNumber, 'de'),
  );
}