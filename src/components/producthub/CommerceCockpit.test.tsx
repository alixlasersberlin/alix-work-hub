import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommerceCockpit } from './CommerceCockpit';
import type { CommerceData } from '@/lib/producthub/commerceReadiness';

const pad = (i: number) => String(i).padStart(4, '0');
function mockData(): CommerceData {
  const products = Array.from({ length: 650 }, (_, i) => ({
    id: `p${i}`, name: `Produkt ${pad(i)}`, sku: i === 1 ? 'SKU-0000' : `SKU-${pad(i)}`,
    status: i < 46 ? 'published' : 'draft', product_group: i % 2 ? 'Massage' : 'Liege',
    source_product_id: i < 46 ? null : `gid://shopify/Product/${i}`, price_public: false,
    de_price: i >= 46 && i < 646 ? { currency: 'EUR', input_mode: 'net', public: false, vk_min_mode: 'fixed', vk_min_value: 10, vk_max_mode: 'fixed', vk_max_value: 10 } : null,
  }));
  return {
    products,
    channels: products.filter((_, i) => i >= 46).map(p => ({ product_id: p.id, status: 'not_published', publish_state: 'draft', hold: true })),
    compliance: [], variants: [], media: [{ product_id: 'p46', source_ref: 'gid://shopify/MediaImage/1' }],
  };
}
const show = (load: () => Promise<CommerceData>, url = '/product-hub/commerce', extra: Partial<Parameters<typeof CommerceCockpit>[0]> = {}) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><CommerceCockpit load={load} {...extra} /></MemoryRouter></QueryClientProvider>,
);
/** Ein ausgeschaltetes Produkt (r1), ein eingeschaltetes (r2) und ein Entwurf ohne Compliance (r3). */
function reviewData(stamp = 'T1'): CommerceData {
  const base = { product_group: 'Liege', source_product_id: null, price_public: false, de_price: null };
  return {
    products: [
      { ...base, id: 'r1', name: 'Bereit Eins', sku: 'R-1', status: 'published', updated_at: `${stamp}-master` },
      { ...base, id: 'r2', name: 'Online Zwei', sku: 'R-2', status: 'published', updated_at: `${stamp}-master` },
      { ...base, id: 'r3', name: 'Entwurf Drei', sku: 'R-3', status: 'draft', updated_at: `${stamp}-master` },
    ],
    channels: [
      { product_id: 'r1', status: 'not_published', publish_state: 'draft', hold: true, updated_at: `${stamp}-kanal` },
      { product_id: 'r2', status: 'published', publish_state: 'published', hold: false, updated_at: `${stamp}-kanal` },
      { product_id: 'r3', status: 'not_published', publish_state: 'draft', hold: true, updated_at: `${stamp}-kanal` },
    ],
    compliance: [{ product_id: 'r1', approval_status: 'approved' }, { product_id: 'r2', approval_status: 'approved' }],
    variants: [], media: [],
  };
}
const rowOf = async (name: string) => (await screen.findByText(name)).closest('[data-testid="commerce-row"]') as HTMLElement;
const aal2 = async () => 'aal2';

describe('ALIX Commerce Cockpit', () => {
  it('zeigt 650 Beispielprodukte seitenweise und keines als eingeschaltet', async () => {
    show(async () => mockData());
    expect(await screen.findByText('650 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getByText('Seite 1 von 13')).toBeInTheDocument();
    expect(screen.getAllByTestId('commerce-row')).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getByText('Seite 2 von 13')).toBeInTheDocument();
    expect(screen.getByText('Produkt 0050')).toBeInTheDocument();
    const on = screen.getByText('Im Shop (Schalter an)', { selector: 'p' }).parentElement!;
    expect(within(on).getByText('0')).toBeInTheDocument();
    expect(screen.queryByText(/^Im Shop ·/)).toBeNull();
  });
  it('filtert Hold, doppelte Artikelnummer und fehlende MwSt. und setzt die Seite zurück', async () => {
    show(async () => mockData(), '/product-hub/commerce?seite=3');
    expect(await screen.findByText('Seite 3 von 13')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Artikelnummer'), { target: { value: 'doppelt' } });
    expect(screen.getByText('2 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getByText('Seite 1 von 1')).toBeInTheDocument();
    expect(screen.getAllByText('Doppelte Artikelnummer', { selector: 'div' })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    fireEvent.change(screen.getByLabelText('Hold'), { target: { value: 'ja' } });
    expect(screen.getByText('604 von 650 Produkten')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('DE-Preis'), { target: { value: 'nein' } });
    expect(screen.getByText('4 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getAllByText('MwSt.-Satz fehlt', { selector: 'span' })).toHaveLength(4);
  });
  it('verlinkt nur vorhandene Detailansichten und zeigt den Schalter ohne Anbindung nur an', async () => {
    show(async () => mockData(), '/product-hub/commerce?q=Produkt 0046');
    const row = await screen.findByTestId('commerce-row');
    expect(within(row).getByRole('link', { name: 'Produkt' })).toHaveAttribute('href', '/product-hub/geraete/p46');
    expect(within(row).getByRole('link', { name: 'Preise' })).toHaveAttribute('href', '/product-hub/geraete/p46?tab=preise');
    expect(within(row).getByRole('link', { name: 'Compliance' })).toHaveAttribute('href', '/artikel/p46');
    expect(within(row).getByText('Hold aktiv')).toBeInTheDocument();
    // Die Warengruppen-Vorschau enthält nur Filterknöpfe; außerhalb davon gibt es keine weitere Aktion.
    const preview = screen.getByRole('region', { name: 'Warengruppen-Vorschau' });
    expect(within(preview).getAllByRole('button').every(b => /· \d+|: \d+$/.test(b.textContent ?? ''))).toBe(true);
    expect(screen.getAllByRole('button').filter(b => !preview.contains(b)).map(b => b.textContent)).toEqual(['Aktualisieren', 'Filter zurücksetzen', 'Zurück', 'Weiter']);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(within(row).getByRole('switch')).toBeDisabled();
  });
  it('zeigt bei nicht erreichbarer Datenbank einen Fehler und keine Zahlen', async () => {
    show(async () => { throw new Error('nicht erreichbar'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht erreichbar');
    expect(screen.queryByText(/Produkte gesamt/)).toBeNull();
  });

  describe('Schalter', () => {
    const deps = (set: any = vi.fn(async () => ({})), aal = 'aal2') => ({ set, getAal: async () => aal });
    const switchOf = async (name: string) => within(await rowOf(name)).getByRole('switch');
    it('schaltet ein Gerät an und lädt danach frisch', async () => {
      const load = vi.fn(async () => reviewData());
      const d = deps();
      show(load, undefined, { switchDeps: d });
      const sw = await switchOf('Bereit Eins');
      expect(sw).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(sw);
      await waitFor(() => expect(d.set).toHaveBeenCalledWith('r1', true));
      await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
      expect(d.set).toHaveBeenCalledTimes(1);
    });
    it('schaltet ein eingeschaltetes Gerät aus', async () => {
      const d = deps();
      show(async () => reviewData(), undefined, { switchDeps: d });
      const sw = await switchOf('Online Zwei');
      expect(sw).toHaveAttribute('aria-checked', 'true');
      expect(within(await rowOf('Online Zwei')).getByText('Im Shop · Preis auf Anfrage')).toBeInTheDocument();
      fireEvent.click(sw);
      await waitFor(() => expect(d.set).toHaveBeenCalledWith('r2', false));
    });
    it('lässt einen Entwurf ohne Compliance und MwSt. einschalten; die Hinweise bleiben sichtbar', async () => {
      const d = deps();
      show(async () => reviewData(), undefined, { switchDeps: d });
      const row = await rowOf('Entwurf Drei');
      expect(within(row).getByText('Produkt ist im Master nicht veröffentlicht')).toBeInTheDocument();
      expect(within(row).queryByText('Kein Compliance-Datensatz vorhanden')).not.toBeInTheDocument();
      expect(within(row).getByText('Compliance-Prüfsperre abgeschaltet')).toBeInTheDocument();
      expect(within(row).getByText('MwSt.-Satz fehlt', { selector: 'li' })).toBeInTheDocument();
      fireEvent.click(within(row).getByRole('switch'));
      await waitFor(() => expect(d.set).toHaveBeenCalledWith('r3', true));
    });
    it('ruft ohne bestätigten zweiten Faktor nichts auf und öffnet den Authenticator-Ablauf', async () => {
      const d = deps(vi.fn(), 'aal1');
      const Mfa = ({ open }: { open: boolean }) => (open ? <p>Authenticator-Ablauf</p> : null);
      show(async () => reviewData(), undefined, { switchDeps: d, MfaDialog: Mfa as any });
      const sw = await switchOf('Bereit Eins');
      fireEvent.click(sw);
      expect(await screen.findByText('Authenticator-Ablauf')).toBeInTheDocument();
      expect(d.set).not.toHaveBeenCalled();
      expect(sw).toHaveAttribute('aria-checked', 'false');
    });
    it('zeigt die Ablehnung des Servers bei fehlender Rolle oder fehlendem zweiten Faktor und bleibt aus', async () => {
      const d = deps(vi.fn(async () => { throw { code: '42501', message: 'verified_super_admin_required' }; }));
      show(async () => reviewData(), undefined, { switchDeps: d });
      const row = await rowOf('Bereit Eins');
      fireEvent.click(within(row).getByRole('switch'));
      expect(await within(row).findByRole('alert')).toHaveTextContent(/nur ein angemeldeter Super Admin/);
      expect(within(row).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    });
  });
  it('zeigt die Warengruppen-Vorschau mit Trefferzahlen über alle Produkte und verknüpften Filtern', async () => {
    const d = mockData();
    d.products[0] = { ...d.products[0], name: 'ALIX COOLMOTION', product_group: 'Haarentfernung > Waxing-Sets', categories: ['SKU Leer Abgleich'] } as any;
    d.products[2] = { ...d.products[2], name: ' alix  coolmotion ', product_group: 'Nicht kategorisiert' };
    d.products[4] = { ...d.products[4], name: 'Rätsel', product_group: 'Nicht zugeordnet' };
    show(async () => d);
    expect(await screen.findByText('650 von 650 Produkten')).toBeInTheDocument();
    const haupt = screen.getByLabelText('Hauptgruppe') as HTMLSelectElement;
    const unter = screen.getByLabelText('Untergruppe') as HTMLSelectElement;
    expect(unter).toBeDisabled();
    expect(within(haupt).getByRole('option', { name: 'Studioeinrichtung (647)' })).toBeInTheDocument();
    expect(within(haupt).getByRole('option', { name: 'Geräte (2)' })).toBeInTheDocument();
    expect(within(haupt).getByRole('option', { name: 'Zu prüfen (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    fireEvent.change(haupt, { target: { value: 'Studioeinrichtung' } });
    expect(screen.getByText('647 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getByText('Seite 1 von 13')).toBeInTheDocument();
    expect(within(unter).getByRole('option', { name: 'Massage (325)' })).toBeInTheDocument();
    fireEvent.change(unter, { target: { value: 'Liege' } });
    expect(screen.getByText('322 von 650 Produkten')).toBeInTheDocument();
    // Zahlen der Vorschau bleiben auf alle geladenen Produkte bezogen.
    expect(within(haupt).getByRole('option', { name: 'Geräte (2)' })).toBeInTheDocument();
    fireEvent.change(haupt, { target: { value: 'Geräte' } });
    expect(unter.value).toBe('all'); // Untergruppe der alten Hauptgruppe wird verworfen
    expect(screen.getByText('2 von 650 Produkten')).toBeInTheDocument();
    expect(within(unter).getByRole('option', { name: 'ALIX COOLMOTION (2, davon 2 Vorschlag)' })).toBeInTheDocument();
    expect(screen.getAllByText('Vorschlag', { selector: 'div' })).toHaveLength(2);
    expect([...haupt.options, ...unter.options].some(o => /Waxing|SKU Leer|>/.test(o.textContent ?? ''))).toBe(false);
    expect(within(screen.getByRole('region', { name: 'Warengruppen-Vorschau' })).queryByText(/Waxing|SKU Leer/)).toBeNull();
    fireEvent.change(haupt, { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: /Gleicher Name mehrfach: 2/ }));
    expect(screen.getByText('2 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getAllByText('Gleicher Name mehrfach', { selector: 'div' })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Gleicher Name mehrfach: 2/ }));
    fireEvent.click(screen.getByRole('button', { name: /Vorschlag \/ zu prüfen: 3/ }));
    expect(screen.getByText('3 von 650 Produkten')).toBeInTheDocument();
  });
});
