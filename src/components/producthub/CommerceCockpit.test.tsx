import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { CommerceDecisionError } from '@/lib/producthub/commerceDecision';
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
/** Ein freigabefähiges Produkt (r1), ein bereits freigegebenes (r2) und ein Entwurf ohne Compliance (r3). */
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
    // Die Warengruppen-Vorschau enthält nur Filterknöpfe; außerhalb davon gibt es keine weitere Aktion.
    const preview = screen.getByRole('region', { name: 'Warengruppen-Vorschau' });
    expect(within(preview).getAllByRole('button').every(b => /· \d+|: \d+$/.test(b.textContent ?? ''))).toBe(true);
    expect(screen.getAllByRole('button').filter(b => !preview.contains(b)).map(b => b.textContent)).toEqual(['Aktualisieren', 'Filter zurücksetzen', 'Zurück', 'Weiter']);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('zeigt bei nicht erreichbarer Datenbank einen Fehler und keine Zahlen', async () => {
    show(async () => { throw new Error('nicht erreichbar'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht erreichbar');
    expect(screen.queryByText(/Produkte gesamt/)).toBeNull();
  });

  describe('Einzelentscheidung', () => {
    it('bietet bei 650 nicht freigabebereiten Produkten nur einen gesperrten Prüfdialog und ruft nichts auf', async () => {
      const decide = vi.fn();
      show(async () => mockData(), '/product-hub/commerce?q=Produkt 0046', { decide, getAal: aal2 });
      const row = await screen.findByTestId('commerce-row');
      expect(within(row).queryByRole('button', { name: 'Shop sperren' })).toBeNull(); // Hold ist bereits aktiv
      fireEvent.click(within(row).getByRole('button', { name: 'Freigabe prüfen' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Freigabe gesperrt')).toBeInTheDocument();
      expect(within(dialog).getByText('Produkt ist im Master nicht veröffentlicht')).toBeInTheDocument();
      expect(within(dialog).getByText('Kein Compliance-Datensatz vorhanden')).toBeInTheDocument();
      expect(within(dialog).getByText(/Auf Anfrage, kein Kauf/)).toBeInTheDocument();
      expect(within(dialog).queryByRole('switch')).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' })).toBeDisabled();
      expect(decide).not.toHaveBeenCalled();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.queryByRole('button', { name: /alle|sammel/i })).toBeNull();
    });
    it('gibt ein freigabefähiges Produkt erst nach dem Bestätigungsschalter frei und lädt danach frisch', async () => {
      const load = vi.fn(async () => reviewData());
      const decide = vi.fn(async () => ({}));
      show(load, undefined, { decide, getAal: aal2 });
      fireEvent.click(within(await rowOf('Bereit Eins')).getByRole('button', { name: 'Freigabe prüfen' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Zweiter Faktor in dieser Sitzung bestätigt.');
      const submit = within(dialog).getByRole('button', { name: 'Für den Shop freigeben' });
      expect(submit).toBeDisabled();
      fireEvent.click(submit);
      expect(decide).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('switch'));
      fireEvent.click(submit);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(decide).toHaveBeenCalledTimes(1);
      const [sent, action, confirm] = decide.mock.calls[0] as any[];
      expect([sent.product.id, sent.product.updated_at, sent.channelUpdatedAt, action, confirm]).toEqual(['r1', 'T1-master', 'T1-kanal', 'release', true]);
      expect(load).toHaveBeenCalledTimes(2);
    });
    it('verweigert die Entscheidung ohne bestätigten zweiten Faktor und verweist auf den Authenticator-Ablauf', async () => {
      const decide = vi.fn();
      const Mfa = ({ open }: { open: boolean }) => (open ? <p>Authenticator-Ablauf</p> : null);
      show(async () => reviewData(), undefined, { decide, getAal: async () => 'aal1', MfaDialog: Mfa as any });
      fireEvent.click(within(await rowOf('Bereit Eins')).getByRole('button', { name: 'Freigabe prüfen' }));
      const dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByText(/nicht mit der Authenticator-App bestätigt/)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('switch'));
      expect(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' })).toBeDisabled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Mit Authenticator-Code bestätigen' }));
      expect(await screen.findByText('Authenticator-Ablauf')).toBeInTheDocument();
      expect(decide).not.toHaveBeenCalled();
    });
    it('zeigt die Ablehnung des Servers bei fehlender Rolle oder fehlendem zweiten Faktor', async () => {
      const decide = vi.fn(async () => { throw new CommerceDecisionError('verified_super_admin_required'); });
      show(async () => reviewData(), undefined, { decide, getAal: aal2 });
      fireEvent.click(within(await rowOf('Bereit Eins')).getByRole('button', { name: 'Freigabe prüfen' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Zweiter Faktor in dieser Sitzung bestätigt.');
      fireEvent.click(within(dialog).getByRole('switch'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' }));
      expect(await within(dialog).findByText(/nur ein angemeldeter Super Admin/)).toBeInTheDocument();
      expect(within(dialog).getByText('Meldung des Servers: verified_super_admin_required')).toBeInTheDocument();
    });
    it('lädt bei veraltetem Stand neu, nimmt die Bestätigung zurück und sendet danach den frischen Stand', async () => {
      let round = 0;
      const load = vi.fn(async () => reviewData(`T${++round}`));
      const decide = vi.fn()
        .mockRejectedValueOnce(new CommerceDecisionError('stale_product_review'))
        .mockResolvedValueOnce({});
      show(load, undefined, { decide, getAal: aal2 });
      fireEvent.click(within(await rowOf('Bereit Eins')).getByRole('button', { name: 'Freigabe prüfen' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Zweiter Faktor in dieser Sitzung bestätigt.');
      fireEvent.click(within(dialog).getByRole('switch'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' }));
      expect(await within(dialog).findByText(/seit dem Laden geändert/)).toBeInTheDocument();
      await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
      expect(within(dialog).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      expect(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' })).toBeDisabled();
      fireEvent.click(within(dialog).getByRole('switch'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Für den Shop freigeben' }));
      await waitFor(() => expect(decide).toHaveBeenCalledTimes(2));
      expect((decide.mock.calls[1] as any[])[0].product.updated_at).toBe('T2-master');
    });
    it('sperrt ein freigegebenes Produkt nur über den eigenen Dialog mit Bestätigung', async () => {
      const decide = vi.fn(async () => ({}));
      show(async () => reviewData(), undefined, { decide, getAal: aal2 });
      const row = await rowOf('Online Zwei');
      expect(within(row).queryByRole('button', { name: 'Freigabe prüfen' })).toBeNull();
      fireEvent.click(within(row).getByRole('button', { name: 'Shop sperren' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('heading', { name: 'Shop sperren' })).toBeInTheDocument();
      expect(within(dialog).getByText(/Veröffentlicht \/ Veröffentlicht · kein Hold/)).toBeInTheDocument();
      await within(dialog).findByText('Zweiter Faktor in dieser Sitzung bestätigt.');
      const submit = within(dialog).getByRole('button', { name: 'Shop sperren' });
      expect(submit).toBeDisabled();
      fireEvent.click(within(dialog).getByRole('switch'));
      fireEvent.click(submit);
      await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
      expect((decide.mock.calls[0] as any[]).slice(1)).toEqual(['hold', true]);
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
  it('Sammelfreigabe zeigt Anzahl und Liste, verlangt das eingetippte Wort und berichtet freigegebene und übersprungene Geräte', async () => {
    const data = reviewData();
    data.products.push({ ...data.products[0], id: 'r4', name: 'Bereit Vier', sku: 'R-4' });
    data.compliance.push({ product_id: 'r4', approval_status: 'approved' });
    const decide = vi.fn(async (row: any, _action?: string, _confirm?: boolean) => { if (row.product.id === 'r4') throw new CommerceDecisionError('stale_product_review'); });
    show(async () => data, undefined, { decide, getAal: aal2 });
    fireEvent.click(await screen.findByRole('button', { name: 'Alle freigabebereiten Geräte für den Shop freigeben' }));
    expect(await screen.findByTestId('commerce-bulk-count')).toHaveTextContent('2 Geräte sind betroffen');
    const list = screen.getByRole('list', { name: 'Betroffene Geräte' });
    expect(within(list).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Bereit EinsR-1', 'Bereit VierR-4']);
    const go = screen.getByRole('button', { name: '2 Geräte freigeben' });
    await waitFor(() => expect(screen.getByText('Zweiter Faktor in dieser Sitzung bestätigt.')).toBeInTheDocument());
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bestätigungswort'), { target: { value: 'FREIGEBEN' } });
    fireEvent.click(go);
    expect(await screen.findByTestId('commerce-bulk-result')).toHaveTextContent('1 freigegeben · 1 übersprungen');
    expect(decide.mock.calls.map(c => [c[0].product.id, c[1], c[2]])).toEqual([['r1', 'release', true], ['r4', 'release', true]]);
    expect(within(screen.getByRole('list', { name: 'Übersprungene Geräte' })).getByText(/seit dem Laden geändert/)).toBeInTheDocument();
  });

  it('Sammelsperre betrifft nur im Shop freie Geräte und bleibt ohne bestätigten zweiten Faktor gesperrt', async () => {
    const decide = vi.fn(async () => undefined);
    show(async () => reviewData(), undefined, { decide, getAal: async () => 'aal1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Alle Geräte im Shop sperren' }));
    expect(await screen.findByTestId('commerce-bulk-count')).toHaveTextContent('1 Gerät ist betroffen');
    expect(within(screen.getByRole('list', { name: 'Betroffene Geräte' })).getByText('Online Zwei')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bestätigungswort'), { target: { value: 'SPERREN' } });
    await waitFor(() => expect(screen.getByText(/nicht mit der Authenticator-App bestätigt/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '1 Gerät sperren' })).toBeDisabled();
    expect(decide).not.toHaveBeenCalled();
  });
});
