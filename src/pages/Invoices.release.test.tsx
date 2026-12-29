import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Release-Test der Rechnungsansicht – ausschließlich erfundene Daten und eine nachgebildete Anmeldung.
 * Es gibt keinen Zugriff auf die echte Datenbank; jeder Dienstaufruf (Mail, Buchung, Mahnung) wird gezählt und muss 0 bleiben.
 */
type Call = { table: string; ops: [string, unknown[]][] };
const db = vi.hoisted(() => ({
  reject: false,
  tables: {} as Record<string, any[]>,
  errors: {} as Record<string, string>,
  delay: {} as Record<string, number>,
  calls: [] as { table: string; ops: [string, unknown[]][] }[],
  writes: [] as string[],
  invoked: [] as string[],
  rpc: [] as string[],
  realtime: [] as (() => void)[],
  errorWhen: null as null | ((c: { table: string; ops: [string, unknown[]][] }) => string | undefined),
}));
const session = vi.hoisted(() => ({ roles: ['Super Admin'] as string[], tenantId: null as string | null, scope: null as null | 'pending' | 'unknown', region: 'EU' as string }));

vi.mock('@/integrations/supabase/client', () => {
  const run = (c: { table: string; ops: [string, unknown[]][] }) => {
    // Schlüssel „tabelle:lookup“ trifft nur Abgleichabfragen (ohne Seitenbereich)
    const err = db.errorWhen?.(c) ?? db.errors[c.table] ?? (c.ops.some(([o]) => o === 'range') ? undefined : db.errors[`${c.table}:lookup`]);
    if (err) return { data: null, error: { message: err } };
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
      if (prop === 'then') return (ok: any, bad: any) => { if (db.reject && c.ops.some(([o,a]) => o === 'select' && String(a[0]).startsWith('id, customer_id, customer_name, total'))) return Promise.reject(new Error('synthetischer Summenabbruch')).then(ok,bad); const ms = db.delay[String(c.ops.find(([o, a]) => o === 'eq' && a[0] === 'tenant_id')?.[1][1] ?? c.table)] ?? 0; const res = run(c); return (ms ? new Promise((r) => setTimeout(() => r(res), ms)) : Promise.resolve(res)).then(ok, bad); };
      return (...args: unknown[]) => {
        if (['insert', 'update', 'upsert', 'delete'].includes(prop)) db.writes.push(`${prop}:${c.table}`);
        c.ops.push([prop, args]);
        return chain(c);
      };
    },
  });
  const channel: any = { on: (_e: unknown, _f: unknown, cb: () => void) => { db.realtime.push(cb); return channel; }, subscribe: () => channel };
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
vi.mock('@/hooks/useTenantScope', () => ({ useTenantScope: () => session.scope
  ? { kind: session.scope, tenantId: null, key: session.scope }
  : session.tenantId ? { kind: 'tenant', tenantId: session.tenantId, key: session.tenantId } : { kind: 'group', tenantId: null, key: 'all' } }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenants: [], allowedTenants: [], current: null, loading: false }) }));
vi.mock('@/contexts/AccountingRegionContext', () => ({ useAccountingRegion: () => ({ region: session.region, setRegion: () => undefined }) }));

const T_DE = '11111111-1111-4111-8111-111111111111';
const T_AT = '22222222-2222-4222-8222-222222222222';
const row = (o: Record<string, unknown>) => ({
  created_at: '2026-01-05T08:00:00Z', zoho_invoice_id: `z-${o.id}`, source_system: 'test_de', legal_invoice_number: null, beleg_id: null, reference_number: null,
  customer_id: 'kunde-1', customer_name: 'Testkunde Eins', city: 'Teststadt', invoice_date: '2026-01-05', due_date: '2026-01-19', total: 100, balance: 100,
  currency: 'EUR', status: 'sent', payment_status: 'Offen', last_payment_date: null, raw_is_draft: null, handed_over_to: null, handed_over_at: null,
  handed_over_partner: null, handed_over_file_number: null, is_mietkauf: false, is_deposit: false, deposit_id: null, accounting_region: 'EU', tenant_id: T_DE, ...o,
});

async function show(props: { mietkaufOnly?: boolean } = {}) {
  vi.resetModules();
  const { default: Invoices } = await import('./Invoices');
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Invoices {...props} /></MemoryRouter>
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
  db.reject = false; db.tables = {}; db.errors = {}; db.delay = {}; db.calls = []; db.writes = []; db.invoked = []; db.rpc = []; db.realtime = []; db.errorWhen = null;
  session.roles = ['Super Admin']; session.tenantId = null; session.scope = null; session.region = 'EU';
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

  describe('Zusatz „offene Posten“', () => {
    const unpaid = (o: Record<string, unknown>) => ({ synced_at: '2026-01-05T08:00:00Z', invoice_id: `u-${o.id}`, customer_name: 'Testkunde Offen', invoice_date: '2026-01-05', due_date: '2026-01-19', total: 250, balance: 250, currency_code: 'EUR', status: 'overdue', raw_customer_id: null, tenant_id: T_DE, ...o });
    beforeEach(() => { localStorage.setItem('invoices_include_unpaid', '1'); });

    it('begrenzt den Zusatz auf den ausgewählten Mandanten; Posten anderer oder unbekannter Gesellschaft erscheinen nicht', async () => {
      session.tenantId = T_DE;
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'OFFEN-DE' }), unpaid({ id: 'u2', invoice_number: 'OFFEN-AT', tenant_id: T_AT }), unpaid({ id: 'u3', invoice_number: 'OFFEN-UNBEKANNT', tenant_id: null })];
      await show();
      expect(await screen.findByText('OFFEN-DE')).toBeInTheDocument();
      expect(screen.queryByText('OFFEN-AT')).toBeNull();
      expect(screen.queryByText('OFFEN-UNBEKANNT')).toBeNull();
      expect(listCalls('zoho_unpaid_invoices').length).toBeGreaterThan(0);
      expect(listCalls('zoho_unpaid_invoices').every((c) => hasFilter(c, 'eq', 'tenant_id', T_DE))).toBe(true);
    });

    it('zeigt in der Konzernsicht dieselbe Nummer zweier Gesellschaften mit ihren unterschiedlichen offenen Beträgen getrennt', async () => {
      db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-8001', customer_name: 'Kunde Deutschland', total: 100, balance: 100 })];
      db.tables.zoho_unpaid_invoices = [
        unpaid({ id: 'u1', invoice_number: 'TEST-8001', customer_name: 'Kunde Austria', tenant_id: T_AT, total: 250, balance: 250 }),
        unpaid({ id: 'u2', invoice_number: 'TEST-8001', customer_name: 'Doppelt Deutschland', tenant_id: T_DE }),
        unpaid({ id: 'u3', invoice_number: 'TEST-8001', customer_name: 'Doppelt Unbekannt', tenant_id: null }),
      ];
      await show();
      await waitFor(() => expect(screen.getAllByText('TEST-8001')).toHaveLength(2));
      expect(await screen.findByText('Kunde Deutschland')).toBeInTheDocument();
      expect(await screen.findByText('Kunde Austria')).toBeInTheDocument();
      expect(screen.queryByText('Doppelt Deutschland')).toBeNull();
      expect(screen.queryByText('Doppelt Unbekannt')).toBeNull();
      expect(document.body.textContent).toMatch(/100,00/);
      expect(document.body.textContent).toMatch(/250,00/);
    });

    it('zeigt nach einem Mandantenwechsel keine offenen Posten der vorherigen Gesellschaft', async () => {
      vi.resetModules();
      const { default: Invoices } = await import('./Invoices');
      const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices /></MemoryRouter></QueryClientProvider>;
      session.tenantId = T_DE;
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'TEST-9001', customer_name: 'Offen Deutschland', balance: 100, total: 100 }), unpaid({ id: 'u2', invoice_number: 'TEST-9001', customer_name: 'Offen Austria', tenant_id: T_AT })];
      const view = render(ui());
      expect(await screen.findByText('Offen Deutschland')).toBeInTheDocument();
      expect(screen.queryByText('Offen Austria')).toBeNull();
      session.tenantId = T_AT;
      view.rerender(ui());
      expect(await screen.findByText('Offen Austria')).toBeInTheDocument();
      expect(screen.queryByText('Offen Deutschland')).toBeNull();
    });
  });

  it.each(['pending', 'unknown'] as const)('lädt und zeigt nichts, solange die Gesellschaft nicht eindeutig bestimmt ist (%s)', async (kind) => {
    session.scope = kind;
    localStorage.setItem('invoices_include_unpaid', '1');
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-GEHEIM' })];
    db.tables.zoho_unpaid_invoices = [{ id: 'u1', invoice_number: 'OFFEN-GEHEIM', tenant_id: T_DE, balance: 1, total: 1 }];
    await show();
    if (kind === 'unknown') expect(await screen.findByText(/Die Gesellschaft ist nicht eindeutig bestimmt/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText('TEST-GEHEIM')).toBeNull();
    expect(screen.queryByText('OFFEN-GEHEIM')).toBeNull();
    for (const t of ['zoho_invoices', 'zoho_recurring_invoices_operational', 'zoho_unpaid_invoices']) expect(listCalls(t)).toHaveLength(0);
  });

  it('verwirft eine verspätete Antwort der vorherigen Gesellschaft', async () => {
    vi.resetModules();
    const { default: Invoices } = await import('./Invoices');
    const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices /></MemoryRouter></QueryClientProvider>;
    session.tenantId = T_DE;
    db.delay[T_DE] = 400;
    db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-SPAET-DE' }), row({ id: 'a2', invoice_number: 'TEST-AT-NEU', tenant_id: T_AT, source_system: 'test_at' })];
    const view = render(ui());
    session.tenantId = T_AT;
    view.rerender(ui());
    expect(await screen.findByText('TEST-AT-NEU')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByText('TEST-SPAET-DE')).toBeNull();
    expect(screen.getByText('TEST-AT-NEU')).toBeInTheDocument();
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
  describe('Zusatz „offene Posten“ – nur nachweislich fehlende Posten', () => {
    const unpaid = (o: Record<string, unknown>) => ({ synced_at: '2026-01-05T08:00:00Z', invoice_id: `u-${o.id}`, customer_name: 'Testkunde Offen', invoice_date: '2026-01-05', due_date: '2026-01-19', total: 250, balance: 250, currency_code: 'EUR', status: 'overdue', raw_customer_id: null, tenant_id: T_DE, ...o });
    beforeEach(() => { localStorage.setItem('invoices_include_unpaid', '1'); });

    it('fragt nur Spalten ab, die die vorhandene Typdefinition der offenen Posten kennt', async () => {
      const types = readFileSync('src/integrations/supabase/types.ts', 'utf8');
      const block = types.slice(types.indexOf('zoho_unpaid_invoices: {')); const rowBlock = block.slice(block.indexOf('Row: {') + 6, block.indexOf('}'));
      const columns = [...rowBlock.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1]);
      expect(columns).toContain('synced_at'); expect(columns).not.toContain('created_at');
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'OFFEN-SPALTEN' })];
      await show();
      expect(await screen.findByText('OFFEN-SPALTEN')).toBeInTheDocument();
      const selects = listCalls('zoho_unpaid_invoices').map((c) => String(c.ops.find(([o]) => o === 'select')?.[1][0]));
      expect(selects.length).toBeGreaterThan(0);
      for (const sel of selects) for (const part of sel.split(',').map((x) => x.trim())) {
        const column = part.includes(':') ? part.split(':')[1].split('->')[0] : part;
        expect(columns).toContain(column);
      }
    });

    it('meldet einen Ladefehler des Zusatzes sichtbar und zeigt die Rechnungen weiter an', async () => {
      db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-10-1' })];
      db.errors.zoho_unpaid_invoices = 'künstlicher Zusatzfehler';
      await show();
      expect(await screen.findByText('TEST-10-1')).toBeInTheDocument();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toMatch(/Zusatz „offene Posten“ konnte nicht geladen werden \(künstlicher Zusatzfehler\)/);
      expect(alert.textContent).toMatch(/enthalten diese Posten nicht/);
    });

    it('zeigt ohne Fehler und ohne Posten keinen Hinweis (leeres Ergebnis)', async () => {
      db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-10-2' })];
      db.tables.zoho_unpaid_invoices = [];
      await show();
      expect(await screen.findByText('TEST-10-2')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('zeigt keinen Posten, dessen Original-ID die führenden Quellen bereits führen – auch unter anderer Nummer', async () => {
      db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-11-A', zoho_invoice_id: 'orig-77' })];
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'TEST-11-ANDERS', invoice_id: 'orig-77', customer_name: 'Doppelt per ID' }), unpaid({ id: 'u2', invoice_number: 'TEST-11-NEU', customer_name: 'Wirklich neu' })];
      await show();
      expect(await screen.findByText('Wirklich neu')).toBeInTheDocument();
      expect(screen.queryByText('Doppelt per ID')).toBeNull();
    });

    it('zeigt keinen Posten, der als Mietkauf, in der anderen Region oder als erhaltene Dublette bereits geführt wird', async () => {
      db.tables.zoho_invoices = [
        row({ id: 'm1', invoice_number: 'TEST-12-MIETKAUF', is_mietkauf: true }),
        row({ id: 'c1', invoice_number: 'TEST-12-SCHWEIZ', accounting_region: 'CH', currency: 'CHF' }),
      ];
      db.tables.zoho_recurring_invoices = [row({ id: 'd1', invoice_number: 'TEST-12-DUBLETTE', zoho_invoice_id: 'orig-dup' })];
      db.tables.zoho_unpaid_invoices = [
        unpaid({ id: 'u1', invoice_number: 'TEST-12-MIETKAUF', customer_name: 'Offen Mietkauf' }),
        unpaid({ id: 'u2', invoice_number: 'TEST-12-SCHWEIZ', customer_name: 'Offen Schweiz' }),
        unpaid({ id: 'u3', invoice_number: 'TEST-12-X', invoice_id: 'orig-dup', customer_name: 'Offen Dublette' }),
        unpaid({ id: 'u4', invoice_number: 'TEST-12-NEU', customer_name: 'Offen Neu' }),
      ];
      await show();
      expect(await screen.findByText('Offen Neu')).toBeInTheDocument();
      for (const name of ['Offen Mietkauf', 'Offen Schweiz', 'Offen Dublette']) expect(screen.queryByText(name)).toBeNull();
      expect(document.body.textContent).not.toMatch(/TEST-12-(MIETKAUF|SCHWEIZ|X)/);
    });

    it('macht einen Posten ohne Gesellschaft nicht zur Forderung und weist die Zahl aus', async () => {
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'TEST-13-OHNE', tenant_id: null, customer_name: 'Ohne Gesellschaft' }), unpaid({ id: 'u2', invoice_number: 'TEST-13-DE', customer_name: 'Mit Gesellschaft' })];
      await show();
      expect(await screen.findByText('Mit Gesellschaft')).toBeInTheDocument();
      expect(screen.queryByText('Ohne Gesellschaft')).toBeNull();
      expect((await screen.findByRole('alert')).textContent).toMatch(/1 offener Posten ohne eindeutige Gesellschaft oder Kennung wird nicht angezeigt/);
    });

    it('zeigt bei fehlgeschlagenem Abgleich keine Zusatzposten und meldet das sichtbar', async () => {
      db.tables.zoho_invoices = [row({ id: 'a1', invoice_number: 'TEST-14-1' })];
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'TEST-14-OFFEN', customer_name: 'Ungeprüft Offen' })];
      db.errors['zoho_recurring_invoices:lookup'] = 'künstlicher Abgleichfehler';
      await show();
      expect(await screen.findByText('TEST-14-1')).toBeInTheDocument();
      expect((await screen.findByRole('alert')).textContent).toMatch(/nicht gegen die Rechnungen abgeglichen werden \(künstlicher Abgleichfehler\)/);
      expect(screen.queryByText('Ungeprüft Offen')).toBeNull();
    });

    it('zählt in der Region Schweiz nur Posten in CHF', async () => {
      session.region = 'CH';
      db.tables.zoho_unpaid_invoices = [unpaid({ id: 'u1', invoice_number: 'TEST-15-EUR', customer_name: 'Offen Euro' }), unpaid({ id: 'u2', invoice_number: 'TEST-15-CHF', customer_name: 'Offen Franken', currency_code: 'CHF' })];
      await show();
      expect(await screen.findByText('Offen Franken')).toBeInTheDocument();
      expect(screen.queryByText('Offen Euro')).toBeNull();
    });
  });

  describe('Echtzeit-Aktualisierung nach Mandantenwechsel', () => {
    /** Löst die Echtzeit-Meldung aus und lässt die Wartezeit (20 s) künstlich ablaufen. */
    const fire = (cb: () => void, between?: () => void) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try { act(() => { cb(); }); between?.(); act(() => { vi.advanceTimersByTime(20_000); }); } finally { vi.useRealTimers(); }
    };
    const setup = async () => {
      vi.resetModules();
      const { default: Invoices } = await import('./Invoices');
      const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices /></MemoryRouter></QueryClientProvider>;
      localStorage.setItem('invoices_include_unpaid', '1');
      db.tables.zoho_invoices = [
        row({ id: 'a1', invoice_number: 'TEST-RT-1', customer_name: 'Echtzeit Deutschland', balance: 100, total: 100 }),
        row({ id: 'a2', invoice_number: 'TEST-RT-1', customer_name: 'Echtzeit Austria', balance: 250, total: 250, tenant_id: T_AT, source_system: 'test_at' }),
      ];
      session.tenantId = T_DE;
      const view = render(ui());
      expect(await screen.findByText('Echtzeit Deutschland')).toBeInTheDocument();
      const first = db.realtime[0];
      expect(first).toBeTypeOf('function');
      return { view, ui, first };
    };
    const tenantOf = (c: Call) => c.ops.find(([o, a]) => o === 'eq' && a[0] === 'tenant_id')?.[1][1];

    it('lädt nach einer Echtzeit-Meldung den aktuell gewählten Mandanten – in beide Richtungen, gleiche Nummer, unterschiedliche Salden', async () => {
      const { view, ui, first } = await setup();
      session.tenantId = T_AT; view.rerender(ui());
      expect(await screen.findByText('Echtzeit Austria')).toBeInTheDocument();
      db.tables.zoho_invoices[1] = { ...db.tables.zoho_invoices[1], balance: 175 };
      db.calls = [];
      fire(first);
      await waitFor(() => expect(document.body.textContent).toMatch(/175,00/));
      expect(listCalls('zoho_invoices').length).toBeGreaterThan(0);
      for (const t of ['zoho_invoices', 'zoho_recurring_invoices_operational', 'zoho_unpaid_invoices']) expect(listCalls(t).every((c) => tenantOf(c) === T_AT)).toBe(true);
      expect(screen.queryByText('Echtzeit Deutschland')).toBeNull();

      session.tenantId = T_DE; view.rerender(ui());
      expect(await screen.findByText('Echtzeit Deutschland')).toBeInTheDocument();
      db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], balance: 60 };
      db.calls = [];
      fire(first);
      await waitFor(() => expect(document.body.textContent).toMatch(/60,00/));
      expect(listCalls('zoho_invoices').every((c) => tenantOf(c) === T_DE)).toBe(true);
      expect(screen.queryByText('Echtzeit Austria')).toBeNull();
      expect(document.body.textContent).not.toMatch(/175,00/);
      expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
    });

    it('eine vor dem Wechsel eingegangene, verspätet ausgeführte Echtzeit-Meldung lädt die neue Gesellschaft', async () => {
      const { view, ui, first } = await setup();
      db.calls = [];
      fire(first, () => { session.tenantId = T_AT; view.rerender(ui()); });
      expect(await screen.findByText('Echtzeit Austria')).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 300));
      expect(screen.queryByText('Echtzeit Deutschland')).toBeNull();
      expect(listCalls('zoho_invoices').every((c) => tenantOf(c) === T_AT)).toBe(true);
    });

    it('eine noch laufende Echtzeit-Aktualisierung der vorherigen Gesellschaft überschreibt die neue nicht', async () => {
      const { view, ui, first } = await setup();
      db.delay[T_DE] = 400;
      fire(first);
      session.tenantId = T_AT; view.rerender(ui());
      expect(await screen.findByText('Echtzeit Austria')).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 700));
      expect(screen.queryByText('Echtzeit Deutschland')).toBeNull();
      expect(screen.getByText('Echtzeit Austria')).toBeInTheDocument();
    });

    it('lädt bei unklarer Gesellschaft auch durch eine Echtzeit-Meldung nichts', async () => {
      const { view, ui, first } = await setup();
      session.scope = 'unknown'; view.rerender(ui());
      await waitFor(() => expect(screen.queryByText('Echtzeit Deutschland')).toBeNull());
      db.calls = [];
      fire(first);
      await new Promise((r) => setTimeout(r, 300));
      expect(db.calls.filter((c) => c.table.startsWith('zoho_'))).toHaveLength(0);
      expect(screen.queryByText('Echtzeit Deutschland')).toBeNull();
    });
  });

  describe('Mietkauf-Summen der Kontenansicht', () => {
    beforeEach(() => { localStorage.setItem('invoices_view_mode', 'accounts'); });
    const mk = (o: Record<string, unknown>) => row({ is_mietkauf: true, customer_id: 'mk-kunde', customer_name: 'Mietkauf Kunde', total: 1000, balance: 1000, ...o });
    const opTotals = () => [...document.body.textContent!.matchAll(/OP Total: ([\d.,]+)/g)].map((m) => m[1]);

    it('begrenzt die Summen auf den Mandanten und wechselt sie in beide Richtungen', async () => {
      vi.resetModules();
      const { default: Invoices } = await import('./Invoices');
      const ui = () => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices mietkaufOnly /></MemoryRouter></QueryClientProvider>;
      db.tables.zoho_invoices = [mk({ id: 'm1', invoice_number: 'MK-1' }), mk({ id: 'm2', invoice_number: 'MK-1', total: 5000, balance: 5000, tenant_id: T_AT, source_system: 'test_at' })];
      session.tenantId = T_DE;
      const view = render(ui());
      await waitFor(() => expect(opTotals()).toEqual(['1.000,00']));
      session.tenantId = T_AT; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['5.000,00']));
      session.tenantId = T_DE; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['1.000,00']));
      const sums = db.calls.filter((c) => c.ops.some(([o, a]) => o === 'select' && String(a[0]).startsWith('id, customer_id, customer_name, total')));
      expect(sums.length).toBeGreaterThan(0);
      expect(sums.every((c) => [T_DE, T_AT].includes(c.ops.find(([o, a]) => o === 'eq' && a[0] === 'tenant_id')?.[1][1] as string))).toBe(true);
    });

    it('zählt nur die gewählte Region und dieselbe Rechnung aus beiden Quellen nur einmal', async () => {
      db.tables.zoho_invoices = [mk({ id: 'm1', invoice_number: 'MK-2' }), mk({ id: 'm3', invoice_number: 'MK-CH', total: 9000, balance: 9000, accounting_region: 'CH', currency: 'CHF' })];
      db.tables.zoho_recurring_invoices_operational = [mk({ id: 'r1', invoice_number: 'MK-2' }), mk({ id: 'r2', invoice_number: 'MK-CH-R', total: 7000, balance: 7000, currency: 'CHF' })];
      await show({ mietkaufOnly: true });
      await waitFor(() => expect(opTotals()).toEqual(['1.000,00']));
    });

    it('meldet einen Ladefehler der Summen sichtbar und weist keine Summe als vollständig aus', async () => {
      db.tables.zoho_invoices = [mk({ id: 'm1', invoice_number: 'MK-3' })];
      db.errorWhen = (c) => (c.ops.some(([o, a]) => o === 'select' && String(a[0]).startsWith('id, customer_id, customer_name, total')) ? 'künstlicher Summenfehler' : undefined);
      await show({ mietkaufOnly: true });
      expect(await screen.findByText('Mietkauf Kunde')).toBeInTheDocument();
      expect((await screen.findByRole('alert')).textContent).toMatch(/Mietkauf-Summen konnten nicht geladen werden \(künstlicher Summenfehler\)/);
      expect(opTotals()).toEqual([]);
      expect(screen.getByText('nicht verfügbar')).toBeInTheDocument();
    });

    it.each(['pending', 'unknown'] as const)('lädt ohne eindeutig bestimmte Gesellschaft keine Summen (%s)', async (kind) => {
      session.scope = kind;
      db.tables.zoho_invoices = [mk({ id: 'm1', invoice_number: 'MK-4' })];
      await show({ mietkaufOnly: true });
      await new Promise((r) => setTimeout(r, 300));
      expect(db.calls.filter((c) => c.table.startsWith('zoho_'))).toHaveLength(0);
      expect(opTotals()).toEqual([]);
    });
    const fireMk = async (callbacks: (() => void)[], before?: () => void) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try { await act(async () => { callbacks.forEach((cb) => cb()); before?.(); await vi.advanceTimersByTimeAsync(20_000); }); }
      finally { vi.useRealTimers(); }
    };
    const setupMk = async () => {
      vi.resetModules();
      const { default: Invoices } = await import('./Invoices');
      const ui = (mietkaufOnly = true) => <QueryClientProvider client={new QueryClient()}><MemoryRouter><Invoices mietkaufOnly={mietkaufOnly} /></MemoryRouter></QueryClientProvider>;
      db.tables.zoho_invoices = [mk({ id: 'm1', invoice_number: 'MK-LIVE' }), mk({ id: 'm2', invoice_number: 'MK-LIVE', total: 5000, balance: 5000, tenant_id: T_AT, source_system: 'test_at' })];
      session.tenantId = T_DE;
      const view = render(ui());
      await waitFor(() => expect(opTotals()).toEqual(['1.000,00']));
      return { view, ui, event: db.realtime[0] };
    };
    const sumCalls = () => db.calls.filter((c) => c.ops.some(([o, a]) => o === 'select' && String(a[0]).startsWith('id, customer_id, customer_name, total')));

    it('fasst mehrere Events zu einem Summenabruf zusammen und umgeht den frischen Cache', async () => {
      const { event } = await setupMk();
      db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1200, balance: 1200 };
      db.calls = [];
      await fireMk([event, event, event]);
      await waitFor(() => expect(opTotals()).toEqual(['1.200,00']));
      expect(sumCalls()).toHaveLength(2);
      expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
    });
    it('nutzt verspätete Events in beiden Wechselrichtungen nur für den aktuellen Mandanten und invalidiert fremde Cache-Stände', async () => {
      const { view, ui, event } = await setupMk();
      session.tenantId = T_AT; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['5.000,00']));
      db.tables.zoho_invoices[1] = { ...db.tables.zoho_invoices[1], total: 5500, balance: 5500 };
      db.calls = [];
      await fireMk([event]);
      await waitFor(() => expect(opTotals()).toEqual(['5.500,00']));
      expect(sumCalls().every((c) => hasFilter(c, 'eq', 'tenant_id', T_AT))).toBe(true);
      db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1300, balance: 1300 };
      session.tenantId = T_DE; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['1.300,00']));
      db.calls = []; await fireMk([event]);
      expect(sumCalls().every((c) => hasFilter(c, 'eq', 'tenant_id', T_DE))).toBe(true);
    });
    it('verwirft verspätete Summenantworten beim Hin- und Herwechseln', async () => {
      const { view, ui, event } = await setupMk();
      db.delay[T_DE] = 500;
      db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1900, balance: 1900 };
      // Timer auslösen, aber Antwort absichtlich noch nicht abwarten.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      act(() => { event(); vi.advanceTimersByTime(20_000); });
      vi.useRealTimers();
      session.tenantId = T_AT; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['5.000,00']));
      await new Promise((r) => setTimeout(r, 650));
      expect(opTotals()).toEqual(['5.000,00']);
      db.delay = {}; session.tenantId = T_DE; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['1.900,00']));
    });
    it('weist bei Echtzeitfehler keine alte Summe aus und erholt sich beim nächsten Event', async () => {
      const { event } = await setupMk();
      db.errorWhen = (c) => sumCalls().includes(c) ? 'synthetischer Echtzeitfehler' : undefined;
      await fireMk([event, event]);
      expect(await screen.findByRole('alert')).toHaveTextContent('synthetischer Echtzeitfehler');
      expect(opTotals()).toEqual([]); expect(screen.getByText('nicht verfügbar')).toBeInTheDocument();
      db.errorWhen = null; db.tables.zoho_invoices = [];
      await fireMk([event]);
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(opTotals()).toEqual([]);
    });
    it('bleibt nach Regions- und Sichtwechsel aktuell und lädt nur die gewählte Region', async () => {
      const { view, ui, event } = await setupMk();
      db.tables.zoho_invoices.push(mk({ id: 'ch', invoice_number: 'MK-CH', total: 8000, balance: 8000, accounting_region: 'CH', currency: 'CHF' }));
      session.region = 'CH'; view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['8.000,00']));
      db.tables.zoho_invoices[2] = { ...db.tables.zoho_invoices[2], total: 8200, balance: 8200 };
      db.calls = []; await fireMk([event]);
      await waitFor(() => expect(opTotals()).toEqual(['8.200,00']));
      expect(sumCalls().filter((c) => c.table === 'zoho_invoices').every((c) => c.ops.some(([o,a]) => o === 'in' && a[0] === 'accounting_region' && JSON.stringify(a[1]) === '["CH"]'))).toBe(true);
      view.rerender(ui(false));
      await waitFor(() => expect(screen.queryByText('Mietkauf Kunde')).toBeNull());
      view.rerender(ui());
      await waitFor(() => expect(opTotals()).toEqual(['8.200,00']));
    });

    it('fängt abgewiesene Summenabfragen sichtbar ab und lädt beim nächsten Event erfolgreich', async () => {
      const { event } = await setupMk();
      db.reject = true; await fireMk([event]);
      expect(await screen.findByRole('alert')).toHaveTextContent('synthetischer Summenabbruch');
      expect(opTotals()).toEqual([]);
      db.reject = false; await fireMk([event]);
      await waitFor(() => expect(opTotals()).toEqual(['1.000,00']));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('eine spätere Ereignisgruppe ersetzt eine noch laufende Summenabfrage desselben Scope', async () => {
      const { event } = await setupMk();
      db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1400, balance: 1400 };
      db.delay[T_DE] = 500; db.calls = [];
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      act(() => { event(); vi.advanceTimersByTime(20_000); });
      vi.useRealTimers();
      await waitFor(() => expect(sumCalls()).toHaveLength(2));
      db.delay = {}; db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1800, balance: 1800 };
      await fireMk([event, event]);
      await waitFor(() => expect(opTotals()).toEqual(['1.800,00']));
      await act(async () => { await new Promise((r) => setTimeout(r, 650)); });
      expect(opTotals()).toEqual(['1.800,00']);
    });

    const fallbackTimers = () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
      vi.setSystemTime(new Date('2026-01-05T12:00:00Z'));
    };
    const tickFallback = async (ms: number) => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    };

    it.each(['accounts', 'list'])('aktualisiert ohne Events alle 60 Sekunden nur MK in %s und zeigt den Zeitpunkt', async (mode) => {
      fallbackTimers();
      try {
        const { view, ui } = await setupMk();
        if (mode === 'list') { localStorage.setItem('invoices_view_mode', 'list'); view.unmount(); await show({ mietkaufOnly: true }); }
        const stamp = () => screen.getByText(/Mietkauf aktualisiert:/).textContent;
        await waitFor(() => expect(screen.getByText(/Mietkauf aktualisiert:/)).toBeInTheDocument());
        const old = stamp();
        db.calls = [];
        db.tables.zoho_invoices[0] = { ...db.tables.zoho_invoices[0], total: 1600, balance: 1600 };
        await tickFallback(59_999); expect(sumCalls()).toHaveLength(0);
        await tickFallback(1);
        expect(sumCalls()).toHaveLength(2);
        expect(db.calls.filter((c) => c.table.startsWith('zoho_'))).toHaveLength(2);
        expect(stamp()).not.toBe(old);
        expect(sumCalls().every((c) => hasFilter(c, 'eq', 'tenant_id', T_DE))).toBe(true);
        expect(screen.getByText('OP Total (alle Konten)').parentElement).toHaveTextContent('1.600,00');
        expect(db.writes).toEqual([]); expect(db.invoked).toEqual([]);
      } finally { cleanup(); vi.useRealTimers(); }
    });

    it('pausiert verborgen, lädt bei Sichtbarkeit nach TTL und bündelt Fokusereignisse', async () => {
      fallbackTimers();
      try {
        await setupMk(); db.calls = [];
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        await tickFallback(120_000); expect(sumCalls()).toHaveLength(0);
        act(() => window.dispatchEvent(new Event('focus'))); expect(sumCalls()).toHaveLength(0);
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(sumCalls()).toHaveLength(2);
        await act(async () => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
        expect(sumCalls()).toHaveLength(2);
        await tickFallback(15_000);
        await act(async () => window.dispatchEvent(new Event('focus')));
        expect(sumCalls()).toHaveLength(4);
      } finally { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); }
    });

    it('startet bei laufender Anfrage kein paralleles Timer- oder Fokusnachladen', async () => {
      fallbackTimers();
      try {
        await setupMk(); db.calls = []; db.delay[T_DE] = 200;
        await tickFallback(60_000); expect(sumCalls()).toHaveLength(2);
        await tickFallback(120_000);
        act(() => window.dispatchEvent(new Event('focus')));
        expect(sumCalls()).toHaveLength(2);
        await waitFor(() => expect(screen.getByText(/Mietkauf aktualisiert:/)).toBeInTheDocument());
        db.delay = {}; await tickFallback(60_000);
        expect(sumCalls()).toHaveLength(4);
      } finally { cleanup(); vi.useRealTimers(); }
    });

    it('verwirft verspäteten Fallback beim Scope-Wechsel und nutzt danach nur die neue Region', async () => {
      fallbackTimers();
      try {
        const { view, ui } = await setupMk();
        db.delay[T_DE] = 150; db.calls = [];
        await tickFallback(60_000); expect(sumCalls()).toHaveLength(2);
        db.tables.zoho_invoices.push(mk({ id: 'ch-at', invoice_number: 'MK-CH-AT', tenant_id: T_AT, source_system: 'test_at', total: 7800, balance: 7800, currency: 'CHF', accounting_region: 'CH' }));
        session.tenantId = T_AT; session.region = 'CH'; view.rerender(ui());
        expect(screen.queryByText(/Mietkauf aktualisiert:/)).toBeNull();
        expect(opTotals()).not.toContain('1.000,00');
        await waitFor(() => expect(opTotals()).toEqual(['7.800,00']));
        db.calls = []; await tickFallback(60_000);
        expect(sumCalls()).toHaveLength(2);
        expect(sumCalls().every((c) => hasFilter(c, 'eq', 'tenant_id', T_AT))).toBe(true);
        expect(sumCalls().filter((c) => c.table === 'zoho_invoices').every((c) => c.ops.some(([o,a]) => o === 'in' && a[0] === 'accounting_region' && JSON.stringify(a[1]) === '["CH"]'))).toBe(true);
        expect(opTotals()).toEqual(['7.800,00']);
      } finally { cleanup(); vi.useRealTimers(); }
    });

    it('zeigt Timerfehler statt alter Summen und erholt sich ohne Realtime beim nächsten Intervall', async () => {
      fallbackTimers();
      try {
        await setupMk();
        db.errorWhen = (c) => sumCalls().includes(c) ? 'synthetischer Fallbackfehler' : undefined;
        await tickFallback(60_000);
        expect(screen.getByRole('alert')).toHaveTextContent('synthetischer Fallbackfehler');
        expect(screen.getByText('nicht verfügbar')).toBeInTheDocument();
        expect(screen.getByText('Mietkauf-Aktualisierung fehlgeschlagen')).toBeInTheDocument();
        db.errorWhen = null; db.tables.zoho_invoices = [];
        await tickFallback(60_000);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText(/Mietkauf aktualisiert:/)).toBeInTheDocument();
      } finally { cleanup(); vi.useRealTimers(); }
    });

    it('aktualisiert die ebenfalls sichtbare OP-Kennzahl der Rechnungsliste ohne Kontenansicht', async () => {
      localStorage.setItem('invoices_view_mode', 'list'); session.tenantId = T_DE;
      db.tables.zoho_invoices = [row({ id: 'normal', invoice_number: 'REGULAR', customer_id: 'mk-kunde', total: 100, balance: 50 }), mk({ id: 'mk', invoice_number: 'MK-LIST' })];
      await show();
      const value = () => screen.getByText('OP Total (alle Konten)').parentElement?.textContent;
      await waitFor(() => expect(value()).toContain('950,00'));
      db.tables.zoho_invoices[1] = { ...db.tables.zoho_invoices[1], total: 1200, balance: 1200 };
      db.calls = []; await fireMk([db.realtime[0], db.realtime[0]]);
      await waitFor(() => expect(value()).toContain('1.150,00'));
      expect(sumCalls()).toHaveLength(2);
      db.reject = true; await fireMk([db.realtime[0]]);
      expect(await screen.findByRole('alert')).toHaveTextContent('synthetischer Summenabbruch');
      expect(value()).toContain('nicht verfügbar');
    });

  });
});
