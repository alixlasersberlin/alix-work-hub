import { describe, expect, it } from 'vitest';
import { customerConsentStamp, customerSectionPatch } from '../../supabase/functions/_shared/mediapaket-input';

describe('customer portal consent identity', () => {
  const timestamp = '2026-12-11T10:16:00.000Z';
  it('records acceptance without inventing an auth user UUID', () => {
    expect(customerConsentStamp(true, timestamp)).toEqual({ accepted_at: timestamp, accepted_by: null });
  });
  it('clears acceptance time when consent is withdrawn', () => {
    expect(customerConsentStamp(false, timestamp)).toEqual({ accepted_at: null, accepted_by: null });
  });
  it('discards caller-supplied consent identity and timestamp', () => {
    expect(customerSectionPatch('consents', {
      consent_type: 'privacy', accepted: true, accepted_by: 'customer_portal', accepted_at: 'forged',
    })).toEqual({ consent_type: 'privacy', accepted: true });
  });
});