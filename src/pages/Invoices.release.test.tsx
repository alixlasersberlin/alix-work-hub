import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Release-Test der Rechnungsansicht – ausschließlich erfundene Daten und eine nachgebildete Anmeldung.
 * Es gibt keinen Zugriff auf die echte Datenbank; jeder Dienstaufruf (Mail, Buchung, Mahnung) wird gezählt und muss 0 bleiben.
 */
type Call = { table: string; ops: [string, unknown[]][] };
const db = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  errors: {} as Record<string, string>,
  calls: [] as { table: string; ops: [string, unknown[]][] }[],
  writes: [] as string[],
  invoked: [] as string[],
  rpc: [] as string[],
}));
const session = vi.hoisted(() => ({ roles: ['Super Admin'] as string[], tenantId: null as string | null }));

vi.mock('@/integrations/supabase/client', () => {
  const run = (c: { table: string; ops: [string, unknown[]][] }) => {
    if (db.errors[c.table]) return { data: null, error: { message: db.errors[c.table] } };
    let rows = [...(db.tables[c.table] ?? [])];
    for (const [op, args] of c.ops) {
      if (op === 'eq') rows = rows.filter((r) => r[args[0] as string] === args[1]);
      if (op === 'in') rows = rows.filter((r) => (args[1] as unknown[]).includes(r[args[0] as string]));
      if (op === 'gt') rows = rows.filter((r) => Number(r[args[0] as string]) > Number(args[1]));
      if (op === 'range') rows = rows.slice(args[0] as number, (args[1] as number) + 1);
    }
    return { data: rows, error: null };
  };
  const chain = (c: { table: string; ops: [string, unknown[]][] }): any => new Proxy({}, {
    get: (_t, prop: string) => {
      if (prop === 'then') return (ok: any, bad: any) => Promise.resolve(run(c)).then(ok, bad);
      return (...args: unknown[]) => {
        if (['insert', 'update', 'upsert', 'delete'].includes(prop)) db.writes.push(`${prop}:${c.table}`);
        c.ops.push([prop, args]);
        return chain(c);
      };
    },
  });
  const channel: any = { on: () => channel, subscribe: () => channel };
  return { supabase: {
    from: (table: string) => { const c = { table, ops: [] as [string, unknown[]][] }; db.calls.push(c); return chain(c); },
    rpc: (name: string) => { db.rpc.push(name); return Promise.resolve({ data: null, error: null }); },
    functions: { invoke: (name: string) => { db.invoked.push(name); return Promise.resolve({ data: null, error: null }); } },
    channel: () => channel, removeChannel: () => undefined,
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'test-user' } } }), getSession: () => Promise.resolve({ data: { session: null } }) },
    storage: { from: () => ({ download: () => Promise.resolve({ data: null, error: { message: 'kein Zugriff im Test' } }) }) },
  } };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({
  roles: session.roles, user: { id: 'test-user', email: 'pruefung@example.test' }, profile: { id: 'test-user', email: 'pruefung@example.test', full_name: 'Test Person' },
  hasRole: (r: string) => session.roles.includes(r), loading: false, blockReason: null, mfaState: 'verified',
}) }));
vi.mock('@/hooks/useTenantFilter', () => ({ useTenantFilter: () => ({ tenantId: session.tenantId, tenantCode: null, sourceSystem: null, allowedIds: [], apply: (q: any) => q, matches: () => true, loading: false }) }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenants: [], allowedTenants: [], current: null, loading: false }) }));
vi.mock('@/contexts/AccountingRegionContext', () => ({ useAccountingRegion: () => ({ region: 'EU', setRegion: () => undefined }) }));

const T_DE = '11111111-1111-4111-8111-111111111111';
const T_AT = '22222222-2222-4222-8222-222222222222';
const row = (o: Record<string, unknown>) => ({
  created_at: '2026-01-05T08:00:00Z', zoho_invoice_id: `z-${o.id}`, source_system: 'test_de', legal_invoice_number: null, beleg_id: null, reference_number: null,
  customer_id: 'kunde-1', customer_name: 'Testkunde Eins', city: 'Teststadt', invoice_date: '2026-01-05', due_date: '2026-01-19', total: 100, balance: 100,
  currency: 'EUR', status: 'sent', payment_status: 'Offen', last_payment_date: null, raw_is_draft: null, handed_over_to: null, handed_over_at: null,
  handed_over_partner: null, handed_over_file_number: null, is_mietkauf: false, is_deposit: false, deposit_id: null, accounting_region: 'EU', tenant_id: T_DE, ...o,
});

async function show() {
  vi.resetModules();
  const { default: Invoices } = await import('./Invoices');
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Invoices /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const listCalls = (table: string) => db.calls.filter((c) => c.table === table && c.ops.some(([op]) => op === 'range'));
const hasFilter = (c: Call, op: string, column: string, value?: unknown) => c.ops.some(([o, a]) => o === op && a[0] === column && (value === undefined || a[1] === value));

beforeEach(() => {
  cleanup();
  localStorage.clear();
  localStorage.setItem('invoices_view_mode', 'list');
  localStorage.setItem('invoices_include_unpaid', 'false');
  db.tables = {}; db.errors = {}; db.calls = []; db.writes = []; db.invoked = []; db.rpc = [];
  session.roles = ['Super Admin']; session.tenantId = null;
});

describe('Rechnungsansicht – Release-Test mit künstlichen Daten', { timeout: 30000 }, () => {
  it('zeigt Rechnungen aus der regulären Quelle und der bereinigten Sicht, nicht aus der Originaltabelle der periodischen Rechnungen', async () => {
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-1001' })];
    db.tables.zoho_recurring_invoices_operational = [row({ id: 'b1', invoice_number: 'TEST-2001' })];
    // Diese Zeile liegt nur in der Originaltabelle (registrierte Dublette) und darf nicht erscheinen
    db.tables.zoho_recurring_invoices = [row({ id: 'b1', invoice_number: 'TEST-2001' }), row({ id: 'dup', invoice_number: 'TEST-DUBLETTE' })];
    await show();
    expect(await screen.findByText('TEST-1001')).toBeInTheDocument();
    expect(await screen.findByText('TEST-2001')).toBeInTheDocument();
    expect(screen.queryByText('TEST-DUBLETTE')).toBeNull();
    expect(listCalls('zoho_recurring_invoices_operational').length).toBeGreaterThan(0);
    expect(listCalls('zoho_recurring_invoices')).toHaveLength(0);
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });

  it('gibt den gewählten Mandanten an beide Rechnungsabfragen weiter und zeigt nur dessen Rechnungen', async () => {
    session.tenantId = T_DE;
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-DE-1' }), row({ id: 'a2', invoice_number: 'TEST-AT-1', tenant_id: T_AT, source_system: 'test_at' })];
    db.tables.zoho_recurring_invoices_operational = [row({ id: 'b1', invoice_number: 'TEST-DE-2' }), row({ id: 'b2', invoice_number: 'TEST-AT-2', tenant_id: T_AT, source_system: 'test_at' })];
    await show();
    expect(await screen.findByText('TEST-DE-1')).toBeInTheDocument();
    expect(await screen.findByText('TEST-DE-2')).toBeInTheDocument();
    expect(screen.queryByText('TEST-AT-1')).toBeNull();
    expect(screen.queryByText('TEST-AT-2')).toBeNull();
    for (const t of ['zoho_invoices', 'zoho_recurring_invoices_operational']) {
      expect(listCalls(t).length).toBeGreaterThan(0);
      expect(listCalls(t).every((c) => hasFilter(c, 'eq', 'tenant_id', T_DE))).toBe(true);
    }
  });

  it('zeigt dieselbe Rechnung derselben Gesellschaft aus beiden Quellen nur einmal', async () => {
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-3001' })];
    db.tables.zoho_recurring_invoices_operational = [row({ id: 'b1', invoice_number: 'TEST-3001' })];
    await show();
    await waitFor(() => expect(screen.getAllByText('TEST-3001')).toHaveLength(1));
  });

  it('fasst in der Konzernsicht gleiche Rechnungsnummern verschiedener Gesellschaften nicht zusammen', async () => {
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-4001', customer_name: 'Kunde Deutschland' })];
    db.tables.zoho_recurring_invoices_operational = [row({ id: 'b1', invoice_number: 'TEST-4001', customer_name: 'Kunde Austria', customer_id: 'kunde-2', tenant_id: T_AT, source_system: 'test_at' })];
    await show();
    await waitFor(() => expect(screen.getAllByText('TEST-4001')).toHaveLength(2));
    expect(await screen.findByText('Kunde Deutschland')).toBeInTheDocument();
    expect(await screen.findByText('Kunde Austria')).toBeInTheDocument();
  });

  it('zeigt nach einem Mandantenwechsel keinen zwischengespeicherten Stand der anderen Gesellschaft – auch nicht bei einem Ladefehler', async () => {
    vi.resetModules();
    const { default: Invoices } = await import('./Invoices');
    const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices /></MemoryRouter></QueryClientProvider>;
    session.tenantId = T_DE;
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-DE-5001' })];
    const view = render(ui());
    expect(await screen.findByText('TEST-DE-5001')).toBeInTheDocument();
    session.tenantId = T_AT;
    db.errors.zoho_invoices = 'künstlicher Ladefehler';
    view.rerender(ui());
    await waitFor(() => expect(screen.queryByText('TEST-DE-5001')).toBeNull());
    expect(await screen.findByText(/künstlicher Ladefehler/)).toBeInTheDocument();
  });

  it('zeigt bei einem Lesefehler der bereinigten Sicht die Fehlermeldung und keine Rechnungen', async () => {
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-6001' })];
    db.errors.zoho_recurring_invoices_operational = 'relation does not exist (künstlich)';
    await show();
    expect(await screen.findByText(/relation does not exist \(künstlich\)/)).toBeInTheDocument();
    expect(screen.queryByText('TEST-6001')).toBeNull();
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });

  it('bietet Sammelauswahl nur mit Admin-Rolle an; eine Buchhaltungsrolle sieht die Liste ohne diese Auswahl', async () => {
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-7001' })];
    await show();
    expect(await screen.findByText('TEST-7001')).toBeInTheDocument();
    expect(await screen.findByLabelText('Alle markieren')).toBeInTheDocument();
    cleanup();
    session.roles = ['Buchhaltung EU'];
    await show();
    expect(await screen.findByText('TEST-7001')).toBeInTheDocument();
    expect(screen.queryByLabelText('Alle markieren')).toBeNull();
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });
});
