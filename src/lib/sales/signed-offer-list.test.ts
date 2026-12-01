import { describe, expect, it } from 'vitest';
import { isCustomerSignedOffer, sortSignedOffers } from './signed-offer-list';

describe('Unterzeichnete Kundenangebote', () => {
  it('enthält unterschriebene und bereits übernommene Angebote, nicht nur intern freigegebene Entwürfe', () => {
    expect(isCustomerSignedOffer({ offerNumber: 'ANG-1', status: 'signed' })).toBe(true);
    expect(isCustomerSignedOffer({ offerNumber: 'ANG-2', status: 'order' })).toBe(true);
    expect(isCustomerSignedOffer({ offerNumber: 'ANG-3', status: 'draft', signedAt: '2026-12-01' })).toBe(true);
    expect(isCustomerSignedOffer({ offerNumber: 'ANG-4', status: 'draft', approvalStatus: 'approved' })).toBe(false);
  });
  it('sortiert nach Unterschriftsdatum absteigend unabhängig vom Angebotsdatum', () => {
    const input = [
      { offerNumber: 'ANG-1', status: 'signed' as const, signedAt: '2026-11-30T22:00:00Z', offerDate: '2026-11-29' },
      { offerNumber: 'ANG-2', status: 'order' as const, signedAt: '2026-12-01T02:00:00Z', offerDate: '2026-11-01' },
    ];
    expect(sortSignedOffers(input).map(o => o.offerNumber)).toEqual(['ANG-2', 'ANG-1']);
    expect(sortSignedOffers(input, true).map(o => o.offerNumber)).toEqual(['ANG-1', 'ANG-2']);
    expect(input[0].offerNumber).toBe('ANG-1');
  });
  it('berücksichtigt ältere Datensätze ohne Unterschriftsdatum und ordnet fehlende Daten zuletzt ein', () => {
    expect(sortSignedOffers([
      { offerNumber: 'ANG-1', status: 'order' },
      { offerNumber: 'ANG-2', status: 'signed', offerDate: '2026-11-30' },
    ]).map(o => o.offerNumber)).toEqual(['ANG-2', 'ANG-1']);
  });
});