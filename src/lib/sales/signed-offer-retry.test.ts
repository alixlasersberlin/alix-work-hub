import { describe, expect, it } from 'vitest';
import { orderNumbersForOffer, signedOffersNeedingOrder } from './signed-offer-retry';

const now = new Date('2026-11-30T20:00:00Z').getTime();
const signed = (offerNumber: string, signedAt = '2026-11-30T18:41:00Z', status = 'signed') => ({ offerNumber, signedAt, status });

describe('signedOffersNeedingOrder', () => {
  it('retries a signed offer without an order', () => {
    expect(signedOffersNeedingOrder([signed('ANG-2026-04697')], new Set(), new Set(), now)).toEqual(['ANG-2026-04697']);
  });
  it('skips offers that already have a new or legacy order number', () => {
    expect(signedOffersNeedingOrder([signed('ANG-1')], new Set(['AB-1']), new Set(), now)).toEqual([]);
    expect(signedOffersNeedingOrder([signed('ANG-2')], new Set(['2']), new Set(), now)).toEqual([]);
  });
  it('retries each offer only once per session', () => {
    expect(signedOffersNeedingOrder([signed('ANG-3')], new Set(), new Set(['ANG-3']), now)).toEqual([]);
  });
  it('ignores offers already converted or signed too long ago', () => {
    expect(signedOffersNeedingOrder([signed('ANG-4', '2026-11-30T18:00:00Z', 'order')], new Set(), new Set(), now)).toEqual([]);
    expect(signedOffersNeedingOrder([signed('ANG-5', '2026-11-01T10:00:00Z')], new Set(), new Set(), now)).toEqual([]);
    expect(signedOffersNeedingOrder([{ offerNumber: 'ANG-6', status: 'signed' }], new Set(), new Set(), now)).toEqual([]);
  });
  it('builds both order number variants', () => {
    expect(orderNumbersForOffer('ANG-2026-04713')).toEqual(['AB-2026-04713', '2026-04713']);
  });
});
