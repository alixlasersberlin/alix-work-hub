import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const auth = { roles: ['Super Admin'] as string[], profile: { full_name: 'Test Admin' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/pages/AccessDenied', () => ({ default: () => <div>Zugriff verweigert</div> }));
vi.mock('@/lib/last-offer/pdf', () => ({ buildSpecialOfferPdf: vi.fn(), buildListPdf: vi.fn() }));

const originals = Array.from({ length: 60 }, (_, i) => ({ id: `o${i}`, number: `TEST-ANG-${String(i).padStart(4, '0')}`, date: i < 30 ? '2026-01-01' : new Date().toISOString().slice(0, 10), customer: `Teststudio ${i}`, email: null, customerId: null, net: 1000, tax: 190, gross: 1190, advisor: 'T', device: 'Gerät' }));
const api = vi.hoisted(() => ({ loCall: vi.fn(), loadOriginals: vi.fn(), loadReactivations: vi.fn(), loadReplyCandidates: vi.fn(), loadOriginalDetail: vi.fn(), uploadPdf: vi.fn(), sha256Hex: vi.fn(), downloadBlob: vi.fn() }));
vi.mock('@/lib/last-offer/api', () => api);

import LastOfferManagement from './LastOfferManagement';

function show(url = '/verkauf/letztes-angebot') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[url]}><LastOfferManagement /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  auth.roles = ['Super Admin'];
  Object.values(api).forEach((f) => f.mockReset());
  api.loadOriginals.mockResolvedValue(originals);
  api.loadReactivations.mockResolvedValue({ los: [], messages: [] });
  api.loadReplyCandidates.mockResolvedValue([]);
  api.loCall.mockImplementation(async (action: string, body: any) => {
    if (action === 'state') return { settings: { live_enabled: false, default_validity_days: 5, link_ttl_days: 14, templates: { email: { subject: 's', body: 'b' }, whatsapp: { body: 'b' }, sms: { body: 'b' } } }, providers: {}, live_phrase: 'X' };
    if (action === 'preview') return { items: body.items.map((i: any) => ({ offer_id: i.offer_id, ok: true, price: { currency: 'EUR', oldGross: 1190, existingDiscountGross: 0, extraDiscountNet: 100, extraDiscountPct: 10, newNet: 900, newTax: 171, newGross: 1071, savingsGross: 119, lines: [] }, channels: {} })) };
    return {};
  });
});

describe('ALIX Last Offer Management – Seite', () => {
  it.each([[['Admin']], [['Vertrieb']], [['Vertriebsleitung', 'Order']], [[]]])('zeigt anderen Rollen nichts und ruft keine Daten ab: %j', async (roles) => {
    auth.roles = roles;
    show();
    expect(screen.getByText('Zugriff verweigert')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(api.loCall).not.toHaveBeenCalled();
    expect(api.loadOriginals).not.toHaveBeenCalled();
  });

  it('startet im Testbereich, blättert und markiert einzelne, sichtbare und alle gefilterten Angebote', async () => {
    show();
    expect(await screen.findByText('TEST-ANG-0000')).toBeInTheDocument();
    expect(api.loadOriginals).toHaveBeenCalledWith(true);
    expect(screen.getByText('60 offene Angebote · 0 markiert')).toBeInTheDocument();
    expect(screen.getByText('Seite 1 von 3')).toBeInTheDocument();
    expect(screen.queryByText('TEST-ANG-0025')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('TEST-ANG-0001 markieren'));
    expect(screen.getByText('60 offene Angebote · 1 markiert')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Alle sichtbaren markieren'));
    expect(screen.getByText('60 offene Angebote · 25 markiert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Alle 60 gefilterten markieren' }));
    expect(screen.getByText('60 offene Angebote · 60 markiert')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Nächste Seite'));
    expect(await screen.findByText('TEST-ANG-0025')).toBeInTheDocument();
    expect(screen.getByText('Seite 2 von 3')).toBeInTheDocument();
  });

  it('sortiert per Erstellungsdatum die gesamte Liste und wechselt zurück auf Seite eins', async () => {
    show();
    await screen.findByText('TEST-ANG-0000');
    fireEvent.click(screen.getByLabelText('TEST-ANG-0001 markieren'));
    fireEvent.click(screen.getByLabelText('Nächste Seite'));
    expect(screen.getByText('Seite 2 von 3')).toBeInTheDocument();
    const header = screen.getByRole('columnheader', { name: 'Erstellungsdatum' });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: /^Erstellungsdatum$/ }));
    expect(header).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByText('Seite 1 von 3')).toBeInTheDocument();
    expect(within(screen.getAllByRole('row').filter((r) => within(r).queryByRole('checkbox'))[1]).getByText('TEST-ANG-0030')).toBeInTheDocument();
    expect(screen.getByText('60 offene Angebote · 1 markiert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Erstellungsdatum$/ }));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(within(screen.getAllByRole('row').filter((r) => within(r).queryByRole('checkbox'))[1]).getByText('TEST-ANG-0000')).toBeInTheDocument();
  });

  it('filtert nach Alter und begrenzt die Auswahl auf die gefilterte Liste', async () => {
    show();
    await screen.findByText('TEST-ANG-0000');
    fireEvent.click(screen.getByRole('button', { name: 'Alle 60 gefilterten markieren' }));
    fireEvent.click(screen.getByRole('button', { name: '30 T.' }));
    expect(await screen.findByText('30 offene Angebote · 30 markiert')).toBeInTheDocument();
  });

  it('zeigt im Panel den serverseitig berechneten Preis und sendet nichts ohne Klick', async () => {
    show();
    await screen.findByText('TEST-ANG-0000');
    fireEvent.click(screen.getByLabelText('TEST-ANG-0003 markieren'));
    const panel = screen.getByRole('complementary');
    await waitFor(() => expect(within(panel).getByText('1.071,00 €')).toBeInTheDocument());
    expect(within(panel).getByRole('button', { name: /1 Sonderangebot mit PDF anlegen/ })).toBeEnabled();
    const previewCall = api.loCall.mock.calls.find((c) => c[0] === 'preview')!;
    expect(previewCall[1]).toMatchObject({ test: true, items: [{ offer_id: 'o3', spec: { mode: 'pct', value: 10 } }] });
    expect(api.loCall.mock.calls.some((c) => ['create', 'send'].includes(c[0]))).toBe(false);
  });

  it('klappt das linke Panel ein und aus', async () => {
    show();
    await screen.findByText('TEST-ANG-0000');
    const toggle = screen.getByLabelText('Angebot / Neues Sonderangebot ein- oder ausklappen');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Bitte ein oder mehrere Angebote in der Liste markieren.')).not.toBeInTheDocument();
  });
  it('zeigt Angebote desselben Kunden zusammen und empfiehlt auch nach einer Suche weiterhin das neueste', async () => {
    api.loadOriginals.mockResolvedValue([
      { ...originals[0], customerId: 'a', customer: 'Studio A', date: '2026-12-01' },
      { ...originals[1], customerId: 'b', customer: 'Studio B', date: '2026-12-20' },
      { ...originals[2], customerId: 'a', customer: 'Studio A', date: '2026-12-28' },
    ]);
    show('/verkauf/letztes-angebot?datum_sort=desc');
    await screen.findByText('TEST-ANG-0002');
    const offerRows = screen.getAllByRole('row').filter((r) => within(r).queryByRole('checkbox'));
    expect(offerRows.slice(1).map((r) => r.textContent?.match(/TEST-ANG-\d+/)?.[0])).toEqual(['TEST-ANG-0002', 'TEST-ANG-0000', 'TEST-ANG-0001']);
    expect(within(screen.getByLabelText('TEST-ANG-0002 markieren').closest('tr')!).getByText('Empfohlen · neuestes Angebot')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Suche'), { target: { value: 'TEST-ANG-0000' } });
    expect(screen.getByText('Empfohlen: TEST-ANG-0002')).toBeInTheDocument();
    expect(screen.queryByText('Empfohlen · neuestes Angebot')).not.toBeInTheDocument();
    expect(api.loCall.mock.calls.some((c) => ['create', 'send'].includes(c[0]))).toBe(false);
  });
});
