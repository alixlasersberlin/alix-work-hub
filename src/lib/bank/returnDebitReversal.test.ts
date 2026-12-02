import { describe, it, expect } from 'vitest';
import { planReturnDebitReversals, type InvoicePaymentAllocation } from './returnDebitReversal';

const pay = (id: string, amt: number, extra: Partial<InvoicePaymentAllocation> = {}): InvoicePaymentAllocation => ({
  id, bank_transaction_id: `tx-${id}`, allocation_type: 'rechnung', allocated_amount: amt, currency: 'EUR',
  reversal_of: null, tx_status: 'verbucht', tx_is_return_debit: false, tx_booking_date: '2026-12-01', ...extra,
});
const rev = (id: string, amt: number, of: string | null): InvoicePaymentAllocation => ({
  ...pay(id, -amt), allocation_type: 'ruecklastschrift', reversal_of: of,
});

describe('planReturnDebitReversals', () => {
  it('reverses the booked payment of the invoice so it can reopen (INV-12628)', () => {
    expect(planReturnDebitReversals([pay('a', 148.34)], 148.34)).toEqual([
      { originalAllocationId: 'a', bankTransactionId: 'tx-a', amount: 148.34 },
    ]);
  });

  it('never reverses a payment twice', () => {
    expect(planReturnDebitReversals([pay('a', 148.34), rev('r', 148.34, 'a')], 148.34)).toEqual([]);
  });

  it('plans nothing when the invoice has no booked bank payment', () => {
    expect(planReturnDebitReversals([pay('a', 100, { tx_status: 'offen' })], 100)).toEqual([]);
    expect(planReturnDebitReversals([], 100)).toEqual([]);
  });

  it('caps the reversal at the paid amount and splits across payments, newest first', () => {
    const plan = planReturnDebitReversals([
      pay('old', 60, { tx_booking_date: '2026-11-01' }),
      pay('new', 50, { tx_booking_date: '2026-12-01' }),
    ], 200);
    expect(plan).toEqual([
      { originalAllocationId: 'new', bankTransactionId: 'tx-new', amount: 50 },
      { originalAllocationId: 'old', bankTransactionId: 'tx-old', amount: 60 },
    ]);
  });

  it('prefers the payment the user selected', () => {
    const plan = planReturnDebitReversals([pay('a', 100), pay('b', 100, { tx_booking_date: '2026-12-05' })], 100, 'EUR', 'tx-a');
    expect(plan[0].originalAllocationId).toBe('a');
  });

  it('ignores other currencies and return-debit transactions', () => {
    expect(planReturnDebitReversals([pay('a', 100, { currency: 'CHF' }), pay('b', 100, { tx_is_return_debit: true })], 100)).toEqual([]);
  });

  it('counts unlinked earlier reversals as already reversed', () => {
    expect(planReturnDebitReversals([pay('a', 100), rev('r', 100, null)], 100)).toEqual([]);
  });
});
