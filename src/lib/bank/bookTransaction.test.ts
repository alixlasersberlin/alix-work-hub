import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Unit-Test mit nachgebildeter Datenbank: prüft den echten Buchungsweg des Bankabgleichs (bookTransaction). */
const db = vi.hoisted(() => ({
  tx: {} as any,
  account: null as any,
  tenants: [] as any[],
  orders: {} as Record<string, any>,
  allocs: [] as any[],
  invoices: {} as Record<string, any>,
  updates: [] as any[],
  delayRead: null as null | Promise<void>,
  registry: [] as string[], registryError: false,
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
      if (table === 'tenants') return { data: db.tenants, error: null };
      if (table === 'invoice_duplicate_registry') return db.registryError ? { data: null, error: { message: 'permission denied' } } : { data: (state.filters.duplicate_recurring_id ?? []).filter((i: string) => db.registry.includes(i)).map((i: string) => ({ duplicate_recurring_id: i })), error: null };
      if (table === 'zoho_invoices' && Array.isArray(state.filters.id)) return { data: state.filters.id.filter((i: string) => db.invoices[i]).map((i: string) => ({ id: i, tenant_id: db.invoices[i].tenant_id ?? null })), error: null };
      if (table === 'zoho_recurring_invoices' && Array.isArray(state.filters.id)) return { data: [], error: null };
      if (table === 'orders' && Array.isArray(state.filters.id)) return { data: state.filters.id.filter((i: string) => db.orders[i]).map((i: string) => ({ id: i, ...db.orders[i] })), error: null };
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
      in: (k: string, v: any) => { state.filters[k] = v; return api; },
      maybeSingle: async () => {
        if (table === 'bank_transactions') return { data: db.tx.id === state.filters.id ? { ...db.tx } : null, error: null };
        if (table === 'bank_accounts') return { data: db.account && db.account.id === state.filters.id ? { ...db.account } : null, error: null };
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

const T1 = 'tenant-de';
const T2 = 'tenant-at';
/** Stand der Bankbuchung in der nachgebildeten Datenbank (maßgeblich, nicht die Bildschirmkopie). */
const stored = (o: Record<string, unknown> = {}) => ({ id: 't1', status: 'offen', is_duplicate: false, is_return_debit: false, amount: 400, currency: 'EUR', transaction_type: 'eingang', tenant_id: T1, company_id: T1, bank_account_id: 'a1', booking_date: '2026-12-01', ...o });
const screenTx = () => ({ id: 't1', amount: 400, currency: 'EUR', status: 'offen', is_duplicate: false, booking_date: '2026-12-01' });
const alloc = (amount = 400) => [{ invoice_id: 'i1', invoice_number: 'RE-1', allocation_type: 'rechnung', allocated_amount: amount }];
const invoiceAllocs = () => db.allocs.filter(a => a.invoice_id === 'i1' && a.allocated_amount > 0);

describe('Bankabgleich – Verbuchen eines Bankumsatzes', () => {
  beforeEach(() => {
    db.tx = stored();
    db.account = { id: 'a1', tenant_id: T1, company_id: T1, active: true, currency: 'EUR' };
    db.tenants = [{ id: T1, code: 'DE', zoho_source_system: 'zoho_t1' }, { id: T2, code: 'AT', zoho_source_system: 'zoho_t2' }];
    db.orders = { o1: { source_system: 'zoho_t1' }, o2: { source_system: 'zoho_t2' }, o3: { source_system: 'internal' }, o4: { source_system: 'zoho_unknown' } };
    db.allocs = []; db.updates = []; db.delayRead = null;
    db.registry = []; db.registryError = false;
    db.invoices = { i1: { id: 'i1', tenant_id: T1, balance: 1000, total: 1000, status: 'sent', payment_status: 'unpaid' } };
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
    db.tx = stored({ id: 't2' });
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

  /** Richtung und Gesellschaft: maßgeblich ist der gespeicherte Bankumsatz, nicht die Bildschirmkopie. */
  const nothingWritten = () => { expect(db.allocs).toHaveLength(0); expect(db.updates).toHaveLength(0); expect(db.invoices.i1.balance).toBe(1000); };

  it('weist einen normalen Zahlungsausgang als Rechnungszahlung, Anzahlung oder Guthaben ab', async () => {
    db.tx = stored({ amount: -400, transaction_type: 'ausgang' });
    for (const type of ['rechnung', 'anzahlung', 'guthaben', 'sonstige_einnahme']) {
      await expect(bookTransaction({ ...screenTx(), amount: -400 }, [{ invoice_id: type === 'rechnung' ? 'i1' : null, allocation_type: type, allocated_amount: 400 }]))
        .rejects.toThrow('Zahlungsausgang kann nicht als Kundenzahlung');
    }
    nothingWritten();
  });

  it('weist einen als sicher markierten Negativvorschlag ab, auch wenn die Bildschirmkopie einen Eingang zeigt', async () => {
    db.tx = stored({ amount: -400, transaction_type: 'ausgang', status: 'sicher' });
    await expect(bookTransaction({ ...screenTx(), status: 'sicher' }, alloc())).rejects.toThrow('Zahlungsausgang');
    nothingWritten();
  });

  it('lässt die eigenen Buchungsarten eines Ausgangs zu und verändert dabei keine Rechnung', async () => {
    for (const type of ['sonstige_ausgabe', 'lieferant', 'bankgebuehr', 'erstattung']) {
      db.tx = stored({ amount: -400, transaction_type: 'ausgang' }); db.allocs = [];
      await bookTransaction({ ...screenTx(), amount: -400 }, [{ allocation_type: type, allocated_amount: 400 }]);
      expect(db.allocs).toHaveLength(1);
      expect(db.tx.status).toBe('verbucht');
    }
    expect(db.invoices.i1.balance).toBe(1000);
  });

  it('weist Betrag 0, fehlenden und nicht lesbaren Betrag ab', async () => {
    for (const amount of [0, null, 'abc', NaN]) {
      db.tx = stored({ amount });
      await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('nicht belegt');
    }
    db.tx = stored();
    await expect(bookTransaction(screenTx(), alloc(NaN))).rejects.toThrow('ungültig');
    nothingWritten();
  });

  it('weist Rücklastschrift, widersprüchliche Richtung und fremde Währung als Kundenzahlung ab', async () => {
    db.tx = stored({ is_return_debit: true });
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('Rücklastschrift');
    db.tx = stored({ transaction_type: 'ausgang' });
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('widerspricht');
    db.tx = stored({ currency: 'USD' });
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('Währung');
    nothingWritten();
  });

  it('weist Rechnungen fremder oder fehlender Gesellschaft ab', async () => {
    db.invoices.i1.tenant_id = T2;
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('anderen Gesellschaft');
    db.invoices.i1.tenant_id = null;
    await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('nicht belegt');
    await expect(bookTransaction(screenTx(), [{ invoice_id: 'gibt-es-nicht', allocation_type: 'rechnung', allocated_amount: 400 }])).rejects.toThrow('nicht belegt');
    nothingWritten();
  });

  it('weist jede Kundenzahlung ab, wenn Bankkonto und Umsatz die Gesellschaft nicht übereinstimmend belegen', async () => {
    for (const change of [() => { db.account = null; }, () => { db.account.tenant_id = T2; }, () => { db.account.company_id = null; }, () => { db.tx.tenant_id = null; }, () => { db.account.active = false; }, () => { db.tenants = []; }]) {
      db.tx = stored(); db.account = { id: 'a1', tenant_id: T1, company_id: T1, active: true };
      change();
      await expect(bookTransaction(screenTx(), alloc())).rejects.toThrow('nicht eindeutig belegt');
    }
    nothingWritten();
  });

  it('verbucht eine Anzahlung nur auf einen Auftrag mit nachgewiesener Gesellschaft', async () => {
    const dep = (order_id: string) => [{ order_id, invoice_number: 'SO-1', allocation_type: 'anzahlung', allocated_amount: 400 }];
    await expect(bookTransaction(screenTx(), dep('o2'))).rejects.toThrow('anderen Gesellschaft');
    await expect(bookTransaction(screenTx(), dep('o4'))).rejects.toThrow('nicht belegt');
    await expect(bookTransaction(screenTx(), dep('unbekannt'))).rejects.toThrow('nicht belegt');
    expect(db.allocs).toHaveLength(0);
    await bookTransaction(screenTx(), dep('o1'));
    expect(db.allocs).toHaveLength(1);
    db.tx = stored({ id: 't2' });
    await bookTransaction({ ...screenTx(), id: 't2' }, dep('o3'));
    expect(db.allocs).toHaveLength(2);
  });

  it('verwendet Betrag und Währung des gespeicherten Umsatzes statt der Bildschirmkopie', async () => {
    db.tx = stored({ amount: 250 });
    await expect(bookTransaction(screenTx(), alloc(400))).rejects.toThrow('weicht vom Buchungsbetrag (250.00)');
    await bookTransaction({ ...screenTx(), currency: 'CHF' }, alloc(250));
    expect(db.allocs[0].currency).toBe('EUR');
    expect(db.invoices.i1.balance).toBe(750);
  });
});

describe('Bankabgleich – registrierte Dubletten', () => {
  const DUP = '11111111-1111-4111-8111-111111111111';
  const onDup = (type = 'rechnung', amount = 400) => [{ invoice_id: DUP, invoice_number: 'RA-1', allocation_type: type, allocated_amount: amount }];
  beforeEach(() => {
    db.tx = stored();
    db.account = { id: 'a1', tenant_id: T1, company_id: T1, active: true, currency: 'EUR' };
    db.tenants = [{ id: T1, code: 'DE', zoho_source_system: 'zoho_t1' }];
    db.allocs = []; db.updates = []; db.delayRead = null; db.registryError = false;
    db.invoices = { [DUP]: { id: DUP, tenant_id: T1, balance: 400, total: 400, status: 'sent', payment_status: 'unpaid' } };
    db.registry = [DUP];
  });

  it('bucht keine Zahlung auf eine registrierte Dublette und ändert keinen Saldo', async () => {
    await expect(bookTransaction(screenTx(), onDup())).rejects.toThrow('Dublette registriert');
    expect(db.allocs).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
    expect(db.invoices[DUP].balance).toBe(400);
  });

  it('lässt auch keine Ausgangs- oder Rücklastschriftbuchung auf die Dublette zu', async () => {
    db.tx = stored({ amount: -400, transaction_type: 'ausgang' });
    await expect(bookTransaction({ ...screenTx(), amount: -400 }, onDup('ruecklastschrift'))).rejects.toThrow('Dublette registriert');
    expect(db.allocs).toHaveLength(0);
  });

  it('bucht bei nicht lesbarem Verzeichnis nichts', async () => {
    db.registryError = true;
    await expect(bookTransaction(screenTx(), onDup())).rejects.toThrow('nicht lesbar');
    expect(db.allocs).toHaveLength(0);
  });

  it('bucht dieselbe Rechnung weiter, wenn sie nicht registriert ist', async () => {
    db.registry = [];
    await bookTransaction(screenTx(), onDup());
    expect(db.allocs).toHaveLength(1);
  });
});
