import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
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
const show = (load: () => Promise<CommerceData>, url = '/product-hub/commerce') => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><CommerceCockpit load={load} /></MemoryRouter></QueryClientProvider>,
);

describe('ALIX Commerce Cockpit', () => {
  it('zeigt 650 Beispielprodukte seitenweise und keines als freigabebereit', async () => {
    show(async () => mockData());
    expect(await screen.findByText('650 von 650 Produkten')).toBeInTheDocument();
    expect(screen.getByText('Seite 1 von 13')).toBeInTheDocument();
    expect(screen.getAllByTestId('commerce-row')).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(screen.getByText('Seite 2 von 13')).toBeInTheDocument();
    expect(screen.getByText('Produkt 0050')).toBeInTheDocument();
    const ready = screen.getByText('Freigabebereit', { selector: 'p' }).parentElement!;
    expect(within(ready).getByText('0')).toBeInTheDocument();
    expect(screen.queryByText(/Freigabebereit ·/)).toBeNull();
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
  it('verlinkt nur vorhandene Detailansichten und bietet keine Freigabeaktion', async () => {
    show(async () => mockData(), '/product-hub/commerce?q=Produkt 0046');
    const row = await screen.findByTestId('commerce-row');
    expect(within(row).getByRole('link', { name: 'Produkt' })).toHaveAttribute('href', '/product-hub/geraete/p46');
    expect(within(row).getByRole('link', { name: 'Preise' })).toHaveAttribute('href', '/product-hub/geraete/p46?tab=preise');
    expect(within(row).getByRole('link', { name: 'Compliance' })).toHaveAttribute('href', '/artikel/p46');
    expect(within(row).getByText('Hold aktiv')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Aktualisieren', 'Filter zurücksetzen', 'Zurück', 'Weiter']);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('zeigt bei nicht erreichbarer Datenbank einen Fehler und keine Zahlen', async () => {
    show(async () => { throw new Error('nicht erreichbar'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht erreichbar');
    expect(screen.queryByText(/Produkte gesamt/)).toBeNull();
  });
});
