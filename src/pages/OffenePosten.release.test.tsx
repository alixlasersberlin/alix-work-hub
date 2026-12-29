import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** Release-Test Offene Posten und Dublettenübersicht – nur erfundene Daten, keine echte Datenbank, kein Dienstaufruf. */
type Call = { table: string; ops: [string, unknown[]][] };
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, errors: {} as Record<string, string>, delay: {} as Record<string, number>, calls: [] as { table: string; ops: [string, unknown[]][] }[], writes: [] as string[], invoked: [] as string[] }));
const session = vi.hoisted(() => ({ roles: ['Super Admin'] as string[], region: 'EU', tenantId: null as string | null, scope: null as null | 'pending' | 'unknown' }));
const toasts = vi.hoisted(() => ({ error: [] as string[] }));

vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { error: (m: string) => { toasts.error.push(String(m)); }, success: () => undefined, info: () => undefined, warning: () => undefined }), Toaster: () => null }));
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
      if (prop === 'then') return (ok: any, bad: any) => { const ms = db.delay[String(c.ops.find(([o, a]) => o === 'eq' && a[0] === 'tenant_id')?.[1][1] ?? c.table)] ?? 0; const res = run(c); return (ms ? new Promise((r) => setTimeout(() => r(res), ms)) : Promise.resolve(res)).then(ok, bad); };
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
    rpc: () => Promise.resolve({ data: null, error: null }),
    functions: { invoke: (name: string) => { db.invoked.push(name); return Promise.resolve({ data: { rows: [], unlinked: [] }, error: null }); } },
    channel: () => channel, removeChannel: () => undefined,
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'test-user' } } }) },
  } };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ roles: session.roles, user: { id: 'test-user' }, profile: { id: 'test-user' }, hasRole: (r: string) => session.roles.includes(r), loading: false }) }));
vi.mock('@/contexts/AccountingRegionContext', () => ({ useAccountingRegion: () => ({ region: session.region, setRegion: () => undefined }) }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenants: [], allowedTenants: [], current: null, loading: false }) }));
vi.mock('@/pages/Finance/Kontoauszuege/CoverageConfirm', () => ({ default: () => null }));
vi.mock('@/hooks/useTenantScope', () => ({ useTenantScope: () => session.scope
  ? { kind: session.scope, tenantId: null, key: session.scope }
  : session.tenantId ? { kind: 'tenant', tenantId: session.tenantId, key: session.tenantId } : { kind: 'group', tenantId: null, key: 'all' } }));

import OffenePosten from './OffenePosten';
import Einzelpruefung from './Finance/Kontoauszuege/Einzelpruefung';
import DuplicateRegistryPanel from '@/components/finance/DuplicateRegistryPanel';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const open = (o: Record<string, unknown>) => ({ reference_number: null, customer_name: 'Testkunde Eins', city: 'Teststadt', billing_address: null, due_date: '2026-01-19', total: 100, balance: 100, currency: 'EUR', status: 'sent', zoho_invoice_id: `z-${o.id}`, source_system: 'test_de', accounting_region: 'EU', ...o });
const listCalls = (table: string) => db.calls.filter((c) => c.table === table && c.ops.some(([op]) => op === 'range'));
const DUP = '33333333-3333-4333-8333-333333333333';
const CAN = '44444444-4444-4444-8444-444444444444';
const link = (o: Record<string, unknown> = {}) => ({ duplicate_recurring_id: DUP, canonical_invoice_id: CAN, tenant_id: null, source_system: 'test_de', zoho_invoice_id: 'z-test', source_export_sha256: 'abcdef0123456789', requires_review: true, review_reasons: ['Saldo weicht ab'], created_at: '2026-01-01T00:00:00Z', ...o });

beforeEach(() => { cleanup(); db.tables = {}; db.errors = {}; db.calls = []; db.writes = []; db.invoked = []; toasts.error = []; session.roles = ['Super Admin']; session.region = 'EU'; session.tenantId = null; session.scope = null; db.delay = {}; });

describe('Offene Posten – Release-Test mit künstlichen Daten', { timeout: 30000 }, () => {
  it('liest periodische Rechnungen aus der bereinigten Sicht: eine registrierte Dublette erscheint nicht als offener Posten', async () => {
    db.tables.zoho_invoices = [open({ id: 'a1', invoice_number: 'OP-TEST-1' })];
    db.tables.zoho_recurring_invoices_operational = [open({ id: 'b1', invoice_number: 'OP-TEST-2' })];
    db.tables.zoho_recurring_invoices = [open({ id: 'b1', invoice_number: 'OP-TEST-2' }), open({ id: DUP, invoice_number: 'OP-TEST-DUBLETTE' })];
    wrap(<OffenePosten />);
    expect(await screen.findByText('OP-TEST-1')).toBeInTheDocument();
    expect(await screen.findByText('OP-TEST-2')).toBeInTheDocument();
    expect(screen.queryByText('OP-TEST-DUBLETTE')).toBeNull();
    expect(listCalls('zoho_recurring_invoices')).toHaveLength(0);
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });

  it('trennt nach Buchhaltungsbereich und zeigt nur Posten mit offenem Betrag', async () => {
    db.tables.zoho_invoices = [open({ id: 'a1', invoice_number: 'OP-EU-1' }), open({ id: 'a2', invoice_number: 'OP-CH-1', accounting_region: 'CH', currency: 'CHF' }), open({ id: 'a3', invoice_number: 'OP-BEZAHLT', balance: 0 })];
    wrap(<OffenePosten />);
    expect(await screen.findByText('OP-EU-1')).toBeInTheDocument();
    expect(screen.queryByText('OP-CH-1')).toBeNull();
    expect(screen.queryByText('OP-BEZAHLT')).toBeNull();
    for (const t of ['zoho_invoices', 'zoho_recurring_invoices_operational'])
      expect(listCalls(t).every((c: Call) => c.ops.some(([op, a]) => op === 'in' && a[0] === 'accounting_region' && JSON.stringify(a[1]) === '["EU"]'))).toBe(true);
  });

  it('meldet einen Lesefehler der bereinigten Sicht sichtbar und schreibt nichts', async () => {
    db.tables.zoho_invoices = [open({ id: 'a1', invoice_number: 'OP-TEST-3' })];
    db.errors.zoho_recurring_invoices_operational = 'Sicht nicht lesbar (künstlich)';
    wrap(<OffenePosten />);
    await waitFor(() => expect(toasts.error.some((m) => m.includes('Sicht nicht lesbar (künstlich)'))).toBe(true));
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });
});

describe('Offene Posten – Mandantentrennung', { timeout: 30000 }, () => {
  const T_DE = '11111111-1111-4111-8111-111111111111';
  const T_AT = '22222222-2222-4222-8222-222222222222';
  const both = () => {
    db.tables.zoho_invoices = [
      open({ id: 'de1', invoice_number: 'OP-GLEICH-1', customer_name: 'Kunde Deutschland', balance: 100, total: 100, tenant_id: T_DE }),
      open({ id: 'at1', invoice_number: 'OP-GLEICH-1', customer_name: 'Kunde Austria', balance: 250, total: 250, tenant_id: T_AT, source_system: 'test_at' }),
    ];
    db.tables.zoho_recurring_invoices_operational = [open({ id: 'at2', invoice_number: 'OP-AT-PERIODISCH', customer_name: 'Kunde Austria', tenant_id: T_AT, source_system: 'test_at' }), open({ id: 'x1', invoice_number: 'OP-OHNE-GESELLSCHAFT', tenant_id: null })];
  };
  const tenantFilter = (id: string) => ['zoho_invoices', 'zoho_recurring_invoices_operational'].every((t) => listCalls(t).length > 0 && listCalls(t).every((c: Call) => c.ops.some(([op, a]) => op === 'eq' && a[0] === 'tenant_id' && a[1] === id)));

  it('zeigt bei ausgewähltem Mandanten nur dessen Posten – gleiche Nummer der anderen Gesellschaft und Posten ohne Gesellschaft bleiben weg', async () => {
    both(); session.tenantId = T_DE;
    wrap(<OffenePosten />);
    expect(await screen.findByText('Kunde Deutschland')).toBeInTheDocument();
    expect(screen.getAllByText('OP-GLEICH-1')).toHaveLength(1);
    expect(screen.queryByText('Kunde Austria')).toBeNull();
    expect(screen.queryByText('OP-AT-PERIODISCH')).toBeNull();
    expect(screen.queryByText('OP-OHNE-GESELLSCHAFT')).toBeNull();
    expect(document.body.textContent).toMatch(/100,00/);
    expect(document.body.textContent).not.toMatch(/250,00/);
    expect(tenantFilter(T_DE)).toBe(true);
  });

  it('führt in der Konzernsicht gleiche Nummern zweier Gesellschaften getrennt mit ihren eigenen offenen Beträgen', async () => {
    both();
    wrap(<OffenePosten />);
    await waitFor(() => expect(screen.getAllByText('OP-GLEICH-1')).toHaveLength(2));
    expect(document.body.textContent).toMatch(/100,00/);
    expect(document.body.textContent).toMatch(/250,00/);
  });

  it('blendet nach einem Mandantenwechsel den vorherigen Stand aus und verwirft dessen verspätete Antwort', async () => {
    both(); session.tenantId = T_DE; db.delay[T_DE] = 400;
    const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><OffenePosten /></MemoryRouter></QueryClientProvider>;
    const view = render(ui());
    session.tenantId = T_AT;
    view.rerender(ui());
    expect(await screen.findByText('OP-AT-PERIODISCH')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByText('Kunde Deutschland')).toBeNull();
    expect(screen.getAllByText('OP-GLEICH-1')).toHaveLength(1);
    expect(document.body.textContent).toMatch(/250,00/);
  });

  it('blendet beim Wechsel einen bereits angezeigten Stand sofort aus, auch wenn das neue Laden fehlschlägt', async () => {
    both(); session.tenantId = T_DE;
    const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><OffenePosten /></MemoryRouter></QueryClientProvider>;
    const view = render(ui());
    expect(await screen.findByText('Kunde Deutschland')).toBeInTheDocument();
    session.tenantId = T_AT; db.errors.zoho_invoices = 'künstlicher Ladefehler'; db.errors.zoho_recurring_invoices_operational = 'künstlicher Ladefehler';
    view.rerender(ui());
    await waitFor(() => expect(toasts.error.some((m) => m.includes('künstlicher Ladefehler'))).toBe(true));
    expect(screen.queryByText('Kunde Deutschland')).toBeNull();
    expect(screen.queryByText('OP-GLEICH-1')).toBeNull();
  });

  it('zeigt bei leerem Ergebnis des Mandanten „keine offenen Posten“ statt fremder Posten', async () => {
    both(); session.tenantId = '55555555-5555-4555-8555-555555555555';
    wrap(<OffenePosten />);
    expect(await screen.findByText('Keine offenen Posten gefunden.')).toBeInTheDocument();
    expect(screen.queryByText('OP-GLEICH-1')).toBeNull();
  });

  it.each(['pending', 'unknown'] as const)('lädt und zeigt nichts, solange die Gesellschaft nicht eindeutig bestimmt ist (%s)', async (kind) => {
    both(); session.scope = kind;
    wrap(<OffenePosten />);
    if (kind === 'unknown') expect(await screen.findByRole('alert')).toHaveTextContent('Die Gesellschaft ist nicht eindeutig bestimmt');
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText('OP-GLEICH-1')).toBeNull();
    expect(listCalls('zoho_invoices')).toHaveLength(0);
    expect(listCalls('zoho_recurring_invoices_operational')).toHaveLength(0);
    expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
  });
});

describe('Dublettenübersicht in der Prüfliste', { timeout: 30000 }, () => {
  it('zeigt Super Admin die führende Rechnung und die erhaltene Original-Dublette, ohne etwas zu ändern', async () => {
    db.tables.invoice_duplicate_registry = [link()];
    db.tables.zoho_recurring_invoices = [{ id: DUP, invoice_number: 'DUP-TEST-1', customer_name: 'Testkunde Eins', total: 100, balance: 100, currency: 'EUR' }];
    db.tables.zoho_invoices = [{ id: CAN, invoice_number: 'LEAD-TEST-1', customer_name: 'Testkunde Eins', total: 100, balance: 40, currency: 'EUR' }];
    wrap(<Einzelpruefung />);
    expect(await screen.findByText('1 registrierte Dubletten · 1 mit Prüfpflicht')).toBeInTheDocument();
    expect(screen.getByText('LEAD-TEST-1')).toBeInTheDocument();
    expect(screen.getByText('DUP-TEST-1')).toBeInTheDocument();
    expect(screen.getByText('Prüfpflicht – führende Rechnung gesperrt')).toBeInTheDocument();
    expect(screen.getByText('Saldo weicht ab')).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    expect(db.invoked.every((n) => n === 'bank-single-review')).toBe(true);
  });

  it('zeigt die Übersicht ohne Super-Admin-Rolle nicht und liest das Verzeichnis gar nicht erst', async () => {
    session.roles = ['Buchhaltung EU'];
    db.tables.invoice_duplicate_registry = [link()];
    wrap(<Einzelpruefung />);
    expect(await screen.findByText(/angezeigte Prüffälle/)).toBeInTheDocument();
    expect(screen.queryByText('Registrierte Rechnungsdubletten')).toBeNull();
    expect(db.calls.filter((c) => c.table === 'invoice_duplicate_registry')).toHaveLength(0);
  });

  it('zeigt bei nicht lesbarem Verzeichnis eine Fehlermeldung statt „0 Dubletten“', async () => {
    db.errors.invoice_duplicate_registry = 'permission denied (künstlich)';
    wrap(<DuplicateRegistryPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Das Dublettenverzeichnis ist nicht lesbar');
    expect(screen.queryByText(/registrierte Dubletten ·/)).toBeNull();
  });
});
