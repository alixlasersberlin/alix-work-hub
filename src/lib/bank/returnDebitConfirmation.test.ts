import { describe, it, expect, vi } from 'vitest';
const calls = vi.hoisted(() => ({ from: vi.fn(), getUser: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: calls.from, auth: { getUser: calls.getUser } } }));
import { confirmReturnDebit } from './returnDebit';
import { assertReturnDebitFeeHandling } from './feePolicy';
describe('return debit fee preflight', () => {
  for (const feeHandling of ['weiterberechnen', 'gebuehrenrechnung']) {
    it(`rejects ${feeHandling} before any reversal or persistence`, async () => {
      calls.from.mockClear(); calls.getUser.mockClear();
      await expect(confirmReturnDebit({ chargeCustomer: true, feeHandling } as any)).rejects.toThrow('keine neue Gebührenforderung');
      expect(calls.from).not.toHaveBeenCalled(); expect(calls.getUser).not.toHaveBeenCalled();
    });
  }
  for (const feeHandling of ['intern', 'erlassen']) {
    it(`permits fee-free ${feeHandling} preflight`, () => expect(() => assertReturnDebitFeeHandling({ chargeCustomer: false, feeHandling })).not.toThrow());
  }
});
