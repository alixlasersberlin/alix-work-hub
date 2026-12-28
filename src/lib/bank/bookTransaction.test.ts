import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Unit-Test mit nachgebildeter Datenbank: prüft den echten Buchungsweg des Bankabgleichs (bookTransaction). */
const db = vi.hoisted(() => ({
  tx: { id: 't1', status: 'offen', is_duplicate: false } as any,
  allocs: [] as any[],
  invoices: {} as Record<string, any>,
  updates: [] as any[],
  delayRead: null as null | Promise<void>,
}));

vi.mock('@/integrations/supabase/client', () => {
  const from = (table: string) => {
    const state: any = { table, filters: {} as Record<string, any>, op: 'select', payload: null };
    const run = async () => {
      if (state.op === 'insert') {
        if (table === 'bank_transaction_allocations') db.allocs.push({ ...state.payload });
        return { data: null, error: null };
      }
      if (state.op === 'update') {
        db.updates.push({ table, ...state.payload, id: state.filters.id });
        if (table === 'bank_transactions') Object.assign(db.tx, state.payload);
        if (table === 'zoho_invoices' && db.invoices[state.filters.id]) Object.assign(db.invoices[state.filters.id], state.payload);
        return { data: null, error: null };
      }
      if (table === 'bank_transaction_allocations') {
        if (db.delayRead) await db.delayRead;
        return { data: db.allocs.filter(a => a.bank_transaction_id === state.filters.bank_transaction_id), error: null };
      }
      return { data: null, error: null };
    };
    const api: any = {
      select: () => api, insert: (p: any) => { state.op = 'insert'; state.payload = p; return api; },
      update: (p: any) => { state.op = 'update'; state.payload = p; return api; },
      eq: (k: string, v: any) => { state.filters[k] = v; return api; },
      maybeSingle: async () => {
        if (table === 'bank_transactions') return { data: db.tx.id === state.filters.id ? { ...db.tx } : null, error: null };
        if (table === 'zoho_invoices') return { data: db.invoices[state.filters.id] ? { ...db.invoices[state.filters.id] } : null, error: null };
        return { data: null, error: null };
      },
      then: (ok: any, fail: any) => run().then(ok, fail),
    };
    return api;
  };
  return { supabase: { from, auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'test@example.invalid' } } }) } } };
});
vi.mock('./rules', () => ({ learnFromBooking: async () => undefined }));

import { bookTransaction } from './api';

const screenTx = () => ({ id: 't1', amount: 400, currency: 'EUR', status: 'offen', is_duplicate: false, booking_date: '2026-12-01' });
const alloc = (amount = 400) => [{ invoice_id: 'i1', invoice_number: 'RE-1', allocation_type: 'rechnung', allocated_amount: amount }];
const invoiceAllocs = () => db.allocs.filter(a => a.invoice_id === 'i1' && a.allocated_amount > 0);

describe('Bankabgleich – Verbuchen eines Bankumsatzes', () => {
  beforeEach(() => {
    db.tx = { id: 't1', status: 'offen', is_duplicate: false };
    db.allocs = []; db.updates = []; db.delayRead = null;
    db.invoices = { i1: { id: 'i1', balance: 1000, total: 1000, status: 'sent', payment_status: 'unpaid' } };
  });

  it('verbucht eine Teilzahlung genau einmal und lässt den Rest offen', async () => {
    await bookTransaction(screenTx(), alloc());
    expect(invoiceAllocs()).toHaveLength(1);
    expect(db.invoices.i1.balance).toBe(600);
    expect(db.invoices.i1.payment_status).toBe('partially_paid');
    expect(db.tx.status).toBe('verbucht');
  });

  it('weist dieselbe Buchung mit veralteter Bildschirmkopie ab und zieht den Betrag nicht zweimal ab', async () => {
    await bookTransaction(screenTx(), alloc());
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('bereits verbucht');
    expect(invoiceAllocs()).toHaveLength(1);
    expect(db.invoices.i1.balance).toBe(600);
  });

  it('weist eine bereits zugeordnete Rechnung ab, auch wenn der Umsatz noch nicht als verbucht markiert ist', async () => {
    db.allocs.push({ bank_transaction_id: 't1', invoice_id: 'i1', allocation_type: 'rechnung', allocated_amount: 400 });
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('bereits zugeordnet');
    expect(invoiceAllocs()).toHaveLength(1);
    expect(db.invoices.i1.balance).toBe(1000);
  });

  it('weist den zweiten Klick ab, solange der erste noch läuft', async () => {
    let release!: () => void;
    db.delayRead = new Promise<void>(r => { release = r; });
    const first = bookTransaction(screenTx(), alloc());
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('wird gerade verbucht');
    release();
    await first;
    expect(invoiceAllocs()).toHaveLength(1);
  });

  it('erlaubt die erneute Zuordnung nach einer Gegenbuchung', async () => {
    db.allocs.push(
      { bank_transaction_id: 't1', invoice_id: 'i1', allocation_type: 'rechnung', allocated_amount: 400 },
      { bank_transaction_id: 't1', invoice_id: 'i1', allocation_type: 'gegenbuchung', allocated_amount: -400 },
    );
    await bookTransaction(screenTx(), alloc());
    expect(invoiceAllocs()).toHaveLength(2);
    expect(db.tx.status).toBe('verbucht');
  });

  it('behandelt eine zweite echte Zahlung als eigenen Bankumsatz', async () => {
    await bookTransaction(screenTx(), alloc());
    db.tx = { id: 't2', status: 'offen', is_duplicate: false };
    await bookTransaction({ ...screenTx(), id: 't2' }, alloc());
    expect(invoiceAllocs().map(a => a.bank_transaction_id)).toEqual(['t1', 't2']);
    expect(db.invoices.i1.balance).toBe(200);
  });

  it('weist abweichende Summen und markierte Dubletten ab, ohne etwas zu schreiben', async () => {
    await expect(bookTransaction(screenTx(), alloc(399))).rejects.toThrow('weicht vom Buchungsbetrag');
    db.tx.is_duplicate = true;
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('Dublette');
    expect(db.allocs).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });
});
