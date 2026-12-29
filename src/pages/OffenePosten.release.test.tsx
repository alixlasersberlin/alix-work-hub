import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** Release-Test Offene Posten und Dublettenübersicht – nur erfundene Daten, keine echte Datenbank, kein Dienstaufruf. */
type Call = { table: string; ops: [string, unknown[]][] };
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, errors: {} as Record<string, string>, calls: [] as { table: string; ops: [string, unknown[]][] }[], writes: [] as string[], invoked: [] as string[] }));
const session = vi.hoisted(() => ({ roles: ['Super Admin'] as string[], region: 'EU' }));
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

import OffenePosten from './OffenePosten';
import Einzelpruefung from './Finance/Kontoauszuege/Einzelpruefung';
import DuplicateRegistryPanel from '@/components/finance/DuplicateRegistryPanel';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const open = (o: Record<string, unknown>) => ({ reference_number: null, customer_name: 'Testkunde Eins', city: 'Teststadt', billing_address: null, due_date: '2026-01-19', total: 100, balance: 100, currency: 'EUR', status: 'sent', zoho_invoice_id: `z-${o.id}`, source_system: 'test_de', accounting_region: 'EU', ...o });
const listCalls = (table: string) => db.calls.filter((c) => c.table === table && c.ops.some(([op]) => op === 'range'));
const DUP = '33333333-3333-4333-8333-333333333333';
const CAN = '44444444-4444-4444-8444-444444444444';
const link = (o: Record<string, unknown> = {}) => ({ duplicate_recurring_id: DUP, canonical_invoice_id: CAN, tenant_id: null, source_system: 'test_de', zoho_invoice_id: 'z-test', source_export_sha256: 'abcdef0123456789', requires_review: true, review_reasons: ['Saldo weicht ab'], created_at: '2026-01-01T00:00:00Z', ...o });

beforeEach(() => { cleanup(); db.tables = {}; db.errors = {}; db.calls = []; db.writes = []; db.invoked = []; toasts.error = []; session.roles = ['Super Admin']; session.region = 'EU'; });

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
