import { assertNoRegisteredDuplicate } from '@/lib/finance/invoiceDuplicates';
import { supabase } from '@/integrations/supabase/client';
import { OUTGOING_TYPES, isCustomerPaymentType, loadPaymentScope, targetProblem, targetTenants } from './paymentScope';

const T = (n: string) => supabase.from(n as any);

export type AccountingArea = 'EU' | 'CH';

export interface BankAccount {
  id: string; bank_name: string; account_name: string; iban: string | null; bic: string | null;
  currency: string; country: string | null; accounting_area: string; company_id: string | null;
  tenant_id: string | null; automatic_booking_enabled: boolean; auto_book_threshold: number;
  active: boolean; notes: string | null;
}

/* ------------------------------------------------------------- Audit-Log */

export async function logBank(entry: {
  action: string;
  bank_transaction_id?: string | null;
  bank_import_id?: string | null;
  old_value?: any;
  new_value?: any;
  company_id?: string | null;
  tenant_id?: string | null;
}) {
  const { data: u } = await supabase.auth.getUser();
  await T('bank_audit_log').insert({
    action: entry.action,
    bank_transaction_id: entry.bank_transaction_id ?? null,
    bank_import_id: entry.bank_import_id ?? null,
    old_value: entry.old_value ?? null,
    new_value: entry.new_value ?? null,
    company_id: entry.company_id ?? null,
    tenant_id: entry.tenant_id ?? null,
    user_id: u?.user?.id ?? null,
    user_email: u?.user?.email ?? null,
  } as any);
}

/* ------------------------------------------------------------- Bankkonten */

export async function listBankAccounts(area?: AccountingArea) {
  let q = T('bank_accounts').select('*').order('bank_name');
  if (area) q = q.eq('accounting_area', area);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as unknown as BankAccount[];
}

const normIban = (v?: string | null) => (v ?? '').replace(/\s+/g, '').toUpperCase();

/** Prüft, ob die IBAN im gleichen Buchhaltungsbereich bereits existiert. */
async function ibanExists(iban: string, area: string, excludeId?: string) {
  const { data, error } = await T('bank_accounts').select('id, iban, accounting_area');
  if (error) throw error;
  return ((data ?? []) as any[]).some(r =>
    r.id !== excludeId && r.accounting_area === area && normIban(r.iban) === iban,
  );
}

export async function saveBankAccount(payload: Partial<BankAccount> & { id?: string }) {
  const iban = normIban(payload.iban);
  const area = payload.accounting_area ?? 'EU';
  if (iban && await ibanExists(iban, area, payload.id)) {
    throw new Error(`Ein Bankkonto mit dieser IBAN existiert bereits in der Buchhaltung ${area}.`);
  }
  if (payload.id) {
    const { error } = await T('bank_accounts').update(payload as any).eq('id', payload.id);
    if (error) throw error;
    await logBank({ action: 'bankkonto_geaendert', new_value: payload });
  } else {
    const { error } = await T('bank_accounts').insert(payload as any);
    if (error) throw error;
    await logBank({ action: 'bankkonto_angelegt', new_value: payload });
  }
}

/* ---------------------------------------------------------------- Importe */

export async function listImports(area: AccountingArea, limit = 100) {
  const { data, error } = await T('bank_imports')
    .select('*, bank_accounts:bank_account_id(bank_name,account_name,iban)')
    .eq('accounting_area', area)
    .order('imported_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as any[];
}

/* ----------------------------------------------------------- Transaktionen */

export interface TxQuery {
  area: AccountingArea;
  status?: string[];
  bankAccountId?: string;
  importId?: string;
  search?: string;
  direction?: 'eingang' | 'ausgang';
  from?: string; to?: string;
  amountMin?: number; amountMax?: number;
  page?: number; pageSize?: number;
}

export async function listTransactions(q: TxQuery) {
  const page = q.page ?? 0;
  const size = q.pageSize ?? 50;
  let sel = T('bank_transactions')
    .select('*, bank_accounts:bank_account_id(bank_name,account_name,iban,currency)', { count: 'exact' })
    .eq('accounting_area', q.area);
  if (q.status?.length) sel = sel.in('status', q.status);
  if (q.bankAccountId) sel = sel.eq('bank_account_id', q.bankAccountId);
  if (q.importId) sel = sel.eq('bank_import_id', q.importId);
  if (q.direction) sel = sel.eq('transaction_type', q.direction);
  if (q.from) sel = sel.gte('booking_date', q.from);
  if (q.to) sel = sel.lte('booking_date', q.to);
  if (typeof q.amountMin === 'number') sel = sel.gte('amount', q.amountMin);
  if (typeof q.amountMax === 'number') sel = sel.lte('amount', q.amountMax);
  if (q.search?.trim()) {
    const base = q.search.trim().replace(/[%,]/g, ' ').trim();
    // Suchvarianten: Original, ohne Trennzeichen, nur Ziffern (Auftrags-/Rechnungsnummern
    // stehen im Verwendungszweck oft als "SO 4161", "SO-4161", "INV10960", "2026-04226")
    const variants = new Set<string>([base]);
    const compact = base.replace(/[\s._/-]/g, '');
    if (compact.length >= 2) variants.add(compact);
    const digits = base.replace(/\D/g, '');
    if (digits.length >= 3) variants.add(digits);

    const purposeCols = ['purpose', 'booking_text', 'bank_reference', 'end_to_end_reference', 'customer_reference', 'mandate_reference'];
    const nameCols = ['sender_receiver_name', 'sender_receiver_iban'];
    const parts: string[] = [];
    for (const v of variants) {
      for (const c of [...purposeCols, ...nameCols]) parts.push(`${c}.ilike.%${v}%`);
    }
    sel = sel.or(parts.join(','));
  }

  const { data, error, count } = await sel
    .order('booking_date', { ascending: false })
    .range(page * size, page * size + size - 1);
  if (error) throw error;
  return { rows: (data ?? []) as any[], count: count ?? 0 };
}

export async function getMatches(txId: string) {
  const { data, error } = await T('bank_transaction_matches')
    .select('*').eq('bank_transaction_id', txId).order('matching_score', { ascending: false });
  if (error) throw error;
  return (data ?? []) as any[];
}

export async function getAllocations(txId: string) {
  const { data, error } = await T('bank_transaction_allocations')
    .select('*').eq('bank_transaction_id', txId).order('created_at');
  if (error) throw error;
  return (data ?? []) as any[];
}

export async function getTxAudit(txId: string) {
  const { data, error } = await T('bank_audit_log')
    .select('*').eq('bank_transaction_id', txId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as any[];
}

export async function setTxStatus(txId: string, status: string, note?: string) {
  const { data: before } = await T('bank_transactions').select('status').eq('id', txId).maybeSingle();
  const { error } = await T('bank_transactions').update({ status, ...(note ? { note } : {}) } as any).eq('id', txId);
  if (error) throw error;
  await logBank({
    action: status === 'ignoriert' ? 'buchung_ignoriert' : status === 'zurueckgestellt' ? 'buchung_zurueckgestellt' : 'status_geaendert',
    bank_transaction_id: txId, old_value: before, new_value: { status, note },
  });
}

/** Löscht Bankbuchungen inkl. Zuordnungen, Treffer und Rücklastschriften (nur Super Admin, RLS-geschützt). */
export async function deleteTransactions(ids: string[]) {
  if (!ids.length) return 0;
  for (const id of ids) {
    await logBank({ action: 'buchung_geloescht', bank_transaction_id: id });
  }
  const { error } = await T('bank_transactions').delete().in('id', ids);
  if (error) throw error;
  return ids.length;
}

/* ------------------------------------------------------------- Verbuchung */

export interface AllocationInput {
  invoice_id?: string | null;
  invoice_number?: string | null;
  customer_id?: string | null;
  supplier_id?: string | null;
  order_id?: string | null;
  allocation_type: string; // rechnung | anzahlung | guthaben | sonstige_einnahme | sonstige_ausgabe | bankgebuehr | ruecklastschrift | erstattung | lieferant
  allocated_amount: number;
}

/** Buchungen, die in diesem Fenster gerade verbucht werden (Schutz gegen Doppelklick). */
const bookingInFlight = new Set<string>();

/**
 * Prüft unmittelbar vor dem Verbuchen den aktuellen Stand in der Datenbank statt der
 * Bildschirmkopie: bereits verbuchte Buchungen und Rechnungen, denen dieser Bankumsatz
 * schon zugeordnet ist, werden abgewiesen. Anlass: fünf Bankumsätze wurden derselben
 * Rechnung doppelt zugeordnet. Stornierte Zuordnungen (Gegenbuchung, Rücklastschrift)
 * heben sich auf und erlauben eine erneute Zuordnung.
 */
export async function assertBookable(tx: any, allocations: AllocationInput[]) {
  // Betrag, Richtung und Gesellschaft kommen frisch aus der Datenbank, nie aus der Bildschirmkopie.
  const scope = await loadPaymentScope(tx.id);
  const fresh = scope.tx;
  if (fresh.status === 'verbucht') throw new Error('Diese Buchung ist bereits verbucht.');
  if (fresh.is_duplicate) throw new Error('Mögliche Dublette – bitte zuerst prüfen und bestätigen.');
  const amount = fresh.amount == null ? NaN : Number(fresh.amount);
  if (!Number.isFinite(amount) || amount === 0) throw new Error('Betrag der Bankbuchung ist nicht belegt.');
  if (allocations.some(a => !Number.isFinite(Number(a.allocated_amount)))) throw new Error('Zuordnungsbetrag ist ungültig.');
  // Keine neue Buchung – gleich welcher Art – auf eine registrierte Dublette.
  await assertNoRegisteredDuplicate(allocations.map(a => a.invoice_id));
  const total = allocations.reduce((s, a) => s + Number(a.allocated_amount || 0), 0);
  if (Math.abs(total - Math.abs(amount)) > 0.01) {
    throw new Error(`Summe der Zuordnungen (${total.toFixed(2)}) weicht vom Buchungsbetrag (${Math.abs(amount).toFixed(2)}) ab.`);
  }
  const payments = allocations.filter(a => isCustomerPaymentType(a.allocation_type));
  if (amount < 0) {
    // Ein Ausgang ist nie eine Kundenzahlung; seine eigenen Buchungsarten bleiben möglich.
    const wrong = allocations.find(a => !OUTGOING_TYPES.includes(String(a.allocation_type)));
    if (wrong) throw new Error('Ein Zahlungsausgang kann nicht als Kundenzahlung oder Einnahme zugeordnet werden. Bitte Ausgabe, Lieferant, Bankgebühr, Erstattung oder Rücklastschrift wählen.');
  }
  if (payments.length) {
    if (scope.problem) throw new Error(scope.problem);
    if (payments.some(a => !(Number(a.allocated_amount) > 0))) throw new Error('Eine Kundenzahlung braucht einen positiven Betrag.');
    const targets = payments.filter(a => a.invoice_id || a.order_id);
    const found = await targetTenants(targets.map(a => a.invoice_id as string), targets.map(a => a.order_id as string), scope.tenants);
    for (const a of targets) {
      const problem = targetProblem(scope, a, found);
      if (problem) throw new Error(`${a.invoice_number ?? 'Beleg'}: ${problem}`);
    }
  }
  const { data: rows, error: aErr } = await T('bank_transaction_allocations')
    .select('invoice_id,allocated_amount').eq('bank_transaction_id', tx.id);
  if (aErr) throw aErr;
  const netCents = new Map<string, number>();
  for (const r of ((rows as any[]) ?? [])) {
    if (!r.invoice_id) continue;
    netCents.set(String(r.invoice_id), (netCents.get(String(r.invoice_id)) ?? 0) + Math.round(Number(r.allocated_amount || 0) * 100));
  }
  for (const a of allocations) {
    if (a.invoice_id && (netCents.get(String(a.invoice_id)) ?? 0) > 0) {
      throw new Error(`Diese Bankbuchung ist der Rechnung ${a.invoice_number ?? a.invoice_id} bereits zugeordnet.`);
    }
  }
  return fresh;
}

/** Verbucht eine Bankbuchung mit einer oder mehreren Zuordnungen. */
export async function bookTransaction(tx: any, allocations: AllocationInput[]) {
  if (!allocations.length) throw new Error('Keine Zuordnung gewählt.');
  if (tx.status === 'verbucht') throw new Error('Diese Buchung ist bereits verbucht.');
  if (tx.is_duplicate) throw new Error('Mögliche Dublette – bitte zuerst prüfen und bestätigen.');
  if (bookingInFlight.has(String(tx.id))) throw new Error('Diese Buchung wird gerade verbucht.');
  bookingInFlight.add(String(tx.id));
  try {
    const fresh = await assertBookable(tx, allocations);
    await bookChecked({ ...tx, amount: fresh.amount, currency: fresh.currency, booking_date: fresh.booking_date ?? tx.booking_date }, allocations);
  } finally {
    bookingInFlight.delete(String(tx.id));
  }
}

async function bookChecked(tx: any, allocations: AllocationInput[]) {
  const { data: u } = await supabase.auth.getUser();

  for (const a of allocations) {
    const { error } = await T('bank_transaction_allocations').insert({
      bank_transaction_id: tx.id,
      invoice_id: a.invoice_id ?? null,
      invoice_number: a.invoice_number ?? null,
      customer_id: a.customer_id ?? null,
      supplier_id: a.supplier_id ?? null,
      order_id: a.order_id ?? null,
      allocation_type: a.allocation_type,
      allocated_amount: a.allocated_amount,
      currency: tx.currency,
      created_by: u?.user?.id ?? null,
    } as any);
    if (error) throw error;

    if (a.invoice_id && a.allocation_type === 'rechnung') {
      let table: 'zoho_invoices' | 'zoho_recurring_invoices' = 'zoho_invoices';
      let { data: inv } = await supabase.from('zoho_invoices')
        .select('id,balance,total,status,payment_status').eq('id', a.invoice_id).maybeSingle();
      if (!inv) {
        const r = await supabase.from('zoho_recurring_invoices')
          .select('id,balance,total,status,payment_status').eq('id', a.invoice_id).maybeSingle();
        if (r.data) { inv = r.data as any; table = 'zoho_recurring_invoices'; }
      }
      if (inv) {
        const newBalance = Math.max(0, Number(inv.balance ?? 0) - Number(a.allocated_amount));
        const paid = newBalance <= 0.009;
        const { error: uErr } = await supabase.from(table).update({
          balance: newBalance,
          payment_status: paid ? 'paid' : 'partially_paid',
          status: paid ? 'paid' : (inv.status ?? 'open'),
          last_payment_date: tx.booking_date ?? new Date().toISOString().slice(0, 10),
        } as any).eq('id', a.invoice_id);
        if (uErr) throw uErr;
        await logBank({
          action: 'zahlung_verbucht', bank_transaction_id: tx.id,
          old_value: { invoice_id: inv.id, balance: inv.balance, status: inv.status, table },
          new_value: { invoice_id: inv.id, balance: newBalance, status: paid ? 'paid' : 'partially_paid', amount: a.allocated_amount, table },
        });
      }
    }

  }

  const primary = allocations.find(a => a.invoice_id) ?? allocations[0];
  const { error: tErr } = await T('bank_transactions').update({
    status: 'verbucht',
    matched_invoice_id: primary?.invoice_id ?? null,
    matched_customer_id: primary?.customer_id ?? null,
  } as any).eq('id', tx.id);
  if (tErr) throw tErr;

  const learnAlloc = allocations.find(a => a.customer_id) ?? null;
  if (learnAlloc) {
    const { learnFromBooking } = await import('./rules');
    await learnFromBooking(tx, learnAlloc);
  }

  await logBank({
    action: 'buchung_verbucht', bank_transaction_id: tx.id,
    old_value: { status: tx.status }, new_value: { status: 'verbucht', allocations },
  });
}

/** Storniert eine Verbuchung durch Gegenbuchung (keine physische Löschung). */
export async function reverseTransaction(tx: any, reason: string) {
  const allocs = await getAllocations(tx.id);
  const { data: u } = await supabase.auth.getUser();
  for (const a of allocs) {
    if (a.reversal_of) continue;
    await T('bank_transaction_allocations').insert({
      bank_transaction_id: tx.id,
      invoice_id: a.invoice_id, invoice_number: a.invoice_number, customer_id: a.customer_id,
      supplier_id: a.supplier_id, order_id: a.order_id,
      allocation_type: 'gegenbuchung',
      allocated_amount: -Number(a.allocated_amount),
      currency: a.currency, reversal_of: a.id, note: reason,
      created_by: u?.user?.id ?? null,
    } as any);
    if (a.invoice_id && a.allocation_type === 'rechnung') {
      let table: 'zoho_invoices' | 'zoho_recurring_invoices' = 'zoho_invoices';
      let { data: inv } = await supabase.from('zoho_invoices').select('id,balance,total').eq('id', a.invoice_id).maybeSingle();
      if (!inv) {
        const r = await supabase.from('zoho_recurring_invoices').select('id,balance,total').eq('id', a.invoice_id).maybeSingle();
        if (r.data) { inv = r.data as any; table = 'zoho_recurring_invoices'; }
      }
      if (inv) {
        const newBalance = Number(inv.balance ?? 0) + Number(a.allocated_amount);
        await supabase.from(table).update({
          balance: newBalance,
          payment_status: newBalance >= Number(inv.total ?? 0) - 0.009 ? 'unpaid' : 'partially_paid',
          status: 'open',
        } as any).eq('id', a.invoice_id);
      }
    }

  }
  await T('bank_transactions').update({ status: 'offen', note: reason } as any).eq('id', tx.id);
  await logBank({ action: 'zahlung_storniert', bank_transaction_id: tx.id, old_value: { status: 'verbucht' }, new_value: { status: 'offen', reason } });
}
