/**
 * Plant die Gegenbuchungen einer Rücklastschrift auf den ursprünglichen,
 * verbuchten Bankzahlungen einer Rechnung. Ohne diese Gegenbuchung hält der
 * Zahlungsschutz der Datenbank die Rechnung auf „bezahlt“.
 */
export interface InvoicePaymentAllocation {
  id: string;
  bank_transaction_id: string;
  allocation_type: string | null;
  allocated_amount: number | string;
  currency: string | null;
  reversal_of: string | null;
  tx_status: string | null;
  tx_is_return_debit: boolean | null;
  tx_booking_date: string | null;
}

export interface PlannedReversal {
  originalAllocationId: string;
  bankTransactionId: string;
  amount: number;
}

const PAYMENT_TYPES = new Set(['rechnung', 'invoice']);
const REVERSAL_TYPES = new Set(['gegenbuchung', 'ruecklastschrift']);
const BOOKED = new Set(['verbucht', 'allocated']);
const cents = (n: number) => Math.round(n * 100) / 100;

const counts = (a: InvoicePaymentAllocation, currency: string) =>
  BOOKED.has(String(a.tx_status ?? '')) && !a.tx_is_return_debit && (a.currency ?? 'EUR') === currency;

export function planReturnDebitReversals(
  allocations: InvoicePaymentAllocation[],
  amount: number,
  currency = 'EUR',
  preferredTxId: string | null = null,
): PlannedReversal[] {
  const valid = allocations.filter(a => counts(a, currency));
  const payments = valid.filter(a => PAYMENT_TYPES.has(String(a.allocation_type)) && Number(a.allocated_amount) > 0);
  const reversals = valid.filter(a => REVERSAL_TYPES.has(String(a.allocation_type)) && Number(a.allocated_amount) < 0);

  const linked = new Map<string, number>();
  let unlinked = 0;
  for (const r of reversals) {
    const v = Math.abs(Number(r.allocated_amount));
    if (r.reversal_of && payments.some(p => p.id === r.reversal_of)) linked.set(r.reversal_of, (linked.get(r.reversal_of) ?? 0) + v);
    else unlinked += v;
  }

  // Bevorzugte Zahlung zuerst, danach die jüngste Zahlung zuerst.
  const ordered = [...payments].sort((a, b) => {
    if (preferredTxId) {
      const pa = a.bank_transaction_id === preferredTxId ? 0 : 1;
      const pb = b.bank_transaction_id === preferredTxId ? 0 : 1;
      if (pa !== pb) return pa - pb;
    }
    return String(b.tx_booking_date ?? '').localeCompare(String(a.tx_booking_date ?? ''));
  });

  const plan: PlannedReversal[] = [];
  let remaining = cents(Math.abs(amount));
  for (const p of ordered) {
    if (remaining <= 0.009) break;
    let open = cents(Number(p.allocated_amount) - (linked.get(p.id) ?? 0));
    // Gegenbuchungen ohne Bezug verbrauchen zuerst offene Zahlungsbeträge.
    const consumed = Math.min(open, unlinked);
    open = cents(open - consumed);
    unlinked = cents(unlinked - consumed);
    if (open <= 0.009) continue;
    const take = cents(Math.min(open, remaining));
    plan.push({ originalAllocationId: p.id, bankTransactionId: p.bank_transaction_id, amount: take });
    remaining = cents(remaining - take);
  }
  return plan;
}
