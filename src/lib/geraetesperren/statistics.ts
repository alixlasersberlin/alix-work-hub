import { supabase } from '@/integrations/supabase/client';
import { loadAllPages } from '@/lib/mediapaket/load-all-pages';

export type StatisticsLock = {
  id: string; invoice_id?: string | null; customer_id?: string | null; customer_number?: string | null;
  customer_name?: string | null; amount: number | string | null; currency?: string | null;
  return_date?: string | null; status?: string | null;
};
export type PaymentEvidence = { id: string; lockId?: string; invoiceId?: string; date: string | null; amount: number; currency: string; reversalOf?: string | null };
const day = (s?: string | null) => {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const v = Date.parse(s.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(v) && new Date(v).toISOString().slice(0, 10) === s.slice(0, 10) ? v / 86400000 : null;
};
const cents = (n: number | string | null) => Math.round(Number(n) * 100);
export function lockStatistics(locks: StatisticsLock[], evidence: PaymentEvidence[], today: string) {
  const now = day(today)!;
  const invoiceCounts = new Map<string, number>();
  locks.forEach(l => { if (l.invoice_id) invoiceCounts.set(l.invoice_id, (invoiceCounts.get(l.invoice_id) ?? 0) + 1); });
  const cases = locks.map(l => {
    const start = day(l.return_date), target = cents(l.amount);
    const valid = start != null && start <= now && target > 0 && Number.isFinite(target);
    const direct = evidence.filter(e => e.lockId === l.id);
    const matched = direct.length ? direct : invoiceCounts.get(l.invoice_id ?? '') === 1
      ? evidence.filter(e => !e.lockId && e.invoiceId === l.invoice_id) : [];
    const events = matched.filter(e => e.currency === (l.currency || 'EUR') && day(e.date) != null && day(e.date)! >= (start ?? Infinity) && day(e.date)! <= now);
    const positiveIds = new Set(events.filter(e => e.amount > 0).map(e => e.id));
    // Reversals of an older, pre-return payment do not cancel a new payment.
    const counted = events.filter(e => !e.reversalOf || positiveIds.has(e.reversalOf)).sort((a, b) => day(a.date)! - day(b.date)! || a.id.localeCompare(b.id));
    let net = 0, fullDate: number | null = null;
    for (const e of counted) {
      net += cents(e.amount);
      if (net >= target && fullDate == null) fullDate = day(e.date);
      if (net < target) fullDate = null;
    }
    const paid = valid && net >= target;
    return { lock: l, valid, paid, received: Math.max(0, Math.min(target, net)) / 100,
      days: paid && fullDate != null ? fullDate - start! : null, age: valid ? now - start! : null };
  });
  const customers = new Map<string, typeof cases>();
  for (const c of cases) {
    // Names are not unique identities; an unlinked case is counted separately.
    const key = c.lock.customer_id || c.lock.customer_number || c.lock.id;
    customers.set(key, [...(customers.get(key) ?? []), c]);
  }
  const paidCustomers = [...customers.values()].filter(cs => cs.every(c => c.paid)).length;
  const durations = cases.flatMap(c => c.days == null ? [] : [c.days]).sort((a, b) => a - b);
  const average = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
  const median = durations.length ? (durations[Math.floor((durations.length - 1) / 2)] + durations[Math.floor(durations.length / 2)]) / 2 : null;
  const buckets = [{ name: '0–7 Tage', min: 0, max: 7 }, { name: '8–14 Tage', min: 8, max: 14 }, { name: '15–30 Tage', min: 15, max: 30 }, { name: '31–60 Tage', min: 31, max: 60 }, { name: '>60 Tage', min: 61, max: Infinity }]
    .map(b => ({ name: b.name, count: durations.filter(d => d >= b.min && d <= b.max).length }));
  const money = new Map<string, { currency: string; total: number; received: number }>();
  for (const c of cases.filter(c => c.valid)) {
    const currency = c.lock.currency || 'EUR', v = money.get(currency) ?? { currency, total: 0, received: 0 };
    v.total += Number(c.lock.amount); v.received += c.received; money.set(currency, v);
  }
  return { total: cases.length, customers: customers.size, paidCustomers,
    quota: customers.size ? paidCustomers / customers.size * 100 : null,
    paidCases: durations.length, partialCases: cases.filter(c => c.valid && !c.paid && c.received > 0).length,
    unproven: cases.filter(c => !c.paid && c.received === 0).length,
    invalid: cases.filter(c => !c.valid).length,
    releasedWithoutProof: cases.filter(c => c.lock.status === 'aufgehoben' && !c.paid).length,
    average, median, min: durations[0] ?? null, max: durations.at(-1) ?? null,
    openAge: cases.filter(c => c.valid && !c.paid).reduce<number[]>((a, c) => [...a, c.age!], []),
    buckets, money: [...money.values()] };
}

/** Only caller-authorized, exact record identities; never match invoice numbers across sources. */
export async function loadLockPaymentEvidence(locks: StatisticsLock[]): Promise<PaymentEvidence[]> {
  const result: PaymentEvidence[] = [];
  const chunks = <T,>(items: T[]) => Array.from({ length: Math.ceil(items.length / 100) }, (_, i) => items.slice(i * 100, i * 100 + 100));
  for (const ids of chunks(locks.map(l => l.id))) {
    const journal = await loadAllPages<any>((from, to) => supabase.from('finance_journal').select('id,source_id,booking_date,amount_gross,accounting_region,status,corrects_journal_id,vorgang')
      .eq('source_table', 'device_locks').in('source_id', ids).order('id').range(from, to));
    const corrected = new Set(journal.map(j => j.corrects_journal_id).filter(Boolean));
    for (const j of journal) if (j.status === 'aktiv' && j.vorgang === 'Zahlung' && !corrected.has(j.id) && !j.corrects_journal_id) {
      const lock = locks.find(l => l.id === j.source_id)!;
      // The journal does not store currency; only EUR is unambiguous for this booking path.
      if ((lock.currency || 'EUR') === 'EUR' && j.accounting_region !== 'CH') result.push({ id: `journal:${j.id}`, lockId: j.source_id, date: j.booking_date, amount: Number(j.amount_gross), currency: 'EUR' });
    }
  }
  for (const ids of chunks([...new Set(locks.map(l => l.invoice_id).filter(Boolean))] as string[])) {
    const allocations = await loadAllPages<any>((from, to) => supabase.from('bank_transaction_allocations')
      .select('id,invoice_id,bank_transaction_id,allocated_amount,currency,reversal_of,allocation_type').in('invoice_id', ids).order('id').range(from, to));
    const transactions: any[] = [];
    for (const txIds of chunks([...new Set(allocations.map(a => a.bank_transaction_id))])) transactions.push(...await loadAllPages<any>((from, to) => supabase.from('bank_transactions')
      .select('id,booking_date,status,is_return_debit,is_duplicate,currency').in('id', txIds).order('id').range(from, to)));
    const byId = new Map(transactions.map(t => [t.id, t]));
    for (const a of allocations) {
      const t = byId.get(a.bank_transaction_id);
      if (!t || t.status !== 'verbucht' || t.is_duplicate || a.currency !== t.currency) continue;
      const amount = Number(a.allocated_amount);
      if (amount > 0 && (!['rechnung', 'invoice'].includes(a.allocation_type) || t.is_return_debit)) continue;
      if (amount < 0 && !['gegenbuchung', 'ruecklastschrift'].includes(a.allocation_type)) continue;
      if (!Number.isFinite(amount) || amount === 0) continue;
      result.push({ id: a.id, invoiceId: a.invoice_id, date: t.booking_date, amount, currency: a.currency, reversalOf: a.reversal_of });
    }
  }
  return result;
}