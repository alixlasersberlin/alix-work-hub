import { describe, it, expect } from 'vitest';
import { FUTURE_RETURN_DEBIT_FEE_EUR, assertFutureFeeCreationAllowed } from './feePolicy';
describe('future return debit fee', () => {
  it('uses the latest owner default of 42 EUR', () => expect(FUTURE_RETURN_DEBIT_FEE_EUR).toBe(42));
  it('does not create an unapproved fee or invent its components', () => expect(assertFutureFeeCreationAllowed).toThrow('keine neue Gebührenforderung'));
});
