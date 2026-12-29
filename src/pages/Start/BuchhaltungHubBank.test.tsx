import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const access = vi.hoisted(() => ({ roles: ['Super Admin'] as string[], limits: { grants: null as Set<string> | null, atOnly: false }, ready: true }));
const calls = vi.hoisted(() => ({ rpc: [] as string[] }));
const kpi = vi.hoisted(() => ({ load: vi.fn(), booked: vi.fn(), automation: vi.fn() }));
vi.mock('@/hooks/useMenuAccess', () => ({ useMenuAccess: () => access }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = { then: (ok: any) => Promise.resolve({ data: [], count: 0, error: null }).then(ok) };
  for (const m of ['select', 'order', 'limit', 'eq', 'gt', 'gte', 'is', 'in']) chain[m] = () => chain;
  return { supabase: {
    rpc: (name: string) => { calls.rpc.push(name); const p: any = Promise.resolve({ data: [], error: null }); p.range = () => Promise.resolve({ data: [], error: null }); return p; },
    from: () => chain,
  } };
});
vi.mock('@/lib/bank/hubKpi', async (orig) => ({ ...(await orig<any>()), loadBankHubKpi: kpi.load, loadBookedToday: kpi.booked }));
vi.mock('@/lib/bank/provenList', () => ({ clearProven: vi.fn(), loadProven: vi.fn(), provenCounts: vi.fn(), SUGGESTION_STATUSES: [] }));
vi.mock('@/lib/buchhaltung/automationStatus', async (orig) => ({ ...(await orig<any>()), loadFinanceAutomation: kpi.automation }));

import BuchhaltungHub from './BuchhaltungHub';
import { BuchhaltungTiles } from './AreaHome';

const wrap = (ui: React.ReactNode, path = '/') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
  </QueryClientProvider>,
);
const show = (hub: string) => wrap(<Routes><Route path="/bereich/buchhaltung/:hub" element={<BuchhaltungHub />} /></Routes>, `/bereich/buchhaltung/${hub}`);
// Synthetische Zahlen – die Seite darf nichts davon fest verdrahten
const eu = { region: 'EU', proven: { sicher: 3, vorschlag: 7, einzelpruefung: 11, verified: true }, openIncoming: { EUR: 20, CHF: 2 }, openOutgoing: 5 };

beforeEach(() => {
  access.roles = ['Super Admin']; access.ready = true; calls.rpc = [];
  kpi.load.mockReset(); kpi.load.mockResolvedValue(eu);
  kpi.booked.mockReset(); kpi.booked.mockResolvedValue({ bank: 4, fibuLight: 1 });
  kpi.automation.mockReset(); kpi.automation.mockResolvedValue({ bankAuto: 'off', autoAccounts: 0, hold: 'held', holdReason: 'Kontoauszug des Bankkontos „Test“ ist noch in Prüfung' });
});

describe('Zahlungsimport und Inkasso – Bank-Kennzahlen', () => {
  it('zeigt sicher, Vorschlag und Einzelprüfung getrennt, ohne die alte FIBU-Light-Übersicht aufzurufen', async () => {
    show('zahlungsimport');
    const box = await screen.findByTestId('bank-kpi-EU');
    const value = (label: string) => within(box).getByText(label).parentElement!.textContent;
    expect(value('Sichere Treffer')).toContain('3');
    expect(value('Vorschläge')).toContain('7');
    expect(value('Einzelprüfung')).toContain('11');
    expect(value('Offene Eingänge ohne Zuordnung')).toContain('22');
    expect(value('Offene Eingänge ohne Zuordnung')).toContain('EUR 20 · CHF 2');
    expect(value('Offene Ausgänge')).toContain('5');
    expect(screen.getByText('Heute verbucht').parentElement).toHaveTextContent('4');
    expect(calls.rpc).not.toContain('fibu_light_bank_dashboard');
    expect(screen.getByText(/Zahlungsabgleich · Automatik deaktiviert – manuelle Prüfung/)).toBeInTheDocument();
  });

  it('zeigt bei einem Ladefehler keine Zahlen und bei nicht prüfbaren Treffern kein „sicher“', async () => {
    kpi.load.mockResolvedValue({ ...eu, proven: { sicher: null, vorschlag: null, einzelpruefung: 21, verified: false }, openOutgoing: null });
    show('zahlungsimport');
    const box = await screen.findByTestId('bank-kpi-EU');
    expect(within(box).getByText('Sichere Treffer').parentElement).toHaveTextContent('nicht verifiziert');
    expect(within(box).getByText('Einzelprüfung').parentElement).toHaveTextContent('21');
    expect(within(box).getByText('Offene Ausgänge').parentElement).toHaveTextContent('nicht verfügbar');
  });

  it('meldet einen Abbruch der Abfrage klar und ohne Zahlen', async () => {
    kpi.load.mockRejectedValue(new Error('canceling statement due to statement timeout'));
    show('zahlungsimport');
    expect(await screen.findByRole('alert')).toHaveTextContent('Es werden keine Zahlen angezeigt');
    expect(screen.queryByTestId('bank-kpi-EU')).toBeNull();
  });

  it('gibt ohne Admin-Rolle keine Bankdaten preis und fragt keine ab', async () => {
    access.roles = ['Buchhaltung EU'];
    show('zahlungsimport');
    expect(await screen.findByText(/nur für Admin und Super Admin sichtbar/)).toBeInTheDocument();
    show('inkasso');
    await waitFor(() => expect(screen.getByText('Ungeklärte Zahlungen').parentElement).toHaveTextContent('nur für Admin sichtbar'));
    expect(kpi.load).not.toHaveBeenCalled();
    expect(kpi.automation).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Status nicht verifiziert/).length).toBeGreaterThan(0);
  });

  it('nennt im Inkasso die ungeklärten Zahlungen mit ihrer Zusammensetzung', async () => {
    show('inkasso');
    const tile = await waitFor(() => { const el = screen.getByText('Ungeklärte Zahlungen').parentElement!; expect(el).toHaveTextContent('33'); return el; });
    expect(tile).toHaveTextContent('22 offene Eingänge ohne Zuordnung + 11 Einzelprüfung');
    kpi.load.mockResolvedValue({ ...eu, proven: null });
    show('inkasso');
    await waitFor(() => expect(screen.getAllByText('Ungeklärte Zahlungen')[1].parentElement).toHaveTextContent('nicht verfügbar'));
  });
});

describe('Buchhaltungs-Kacheln – tatsächlicher Automatik- und Sperrstatus', () => {
  it('zeigt bei belegter Sperre „Versand gesperrt“ und deaktivierte Automatik', async () => {
    wrap(<BuchhaltungTiles />);
    expect(await screen.findByText('Mahnungen · Versand gesperrt')).toBeInTheDocument();
    expect(screen.getByText('Zahlungsabgleich · Automatik deaktiviert – manuelle Prüfung')).toBeInTheDocument();
    expect(screen.queryByText(/Automatische Mahnungen|Automatischer Zahlungsabgleich/)).toBeNull();
  });

  it('behauptet bei unbekanntem Status keine laufende Automatik', async () => {
    kpi.automation.mockRejectedValue(new Error('keine Berechtigung'));
    wrap(<BuchhaltungTiles />);
    expect(await screen.findByText('Mahnungen · Status nicht verifiziert')).toBeInTheDocument();
    expect(screen.getByText('Zahlungsabgleich · Status nicht verifiziert')).toBeInTheDocument();
  });
});
