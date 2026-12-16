import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  product: {
    id: 'test-device', name: 'Testgerät', model: 'Modell A', status: 'draft',
    features: ['Ausstattung A'], applications: [], hero_image_url: '', offer_image_url: '',
  },
  writes: [] as Array<{ table: string; patch: Record<string, unknown> }>,
  roles: ['Admin'],
  push: vi.fn(),
  session: { user: { id: 'test-employee' } } as unknown,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ roles: fixture.roles, hasRole: (role: string) => fixture.roles.includes(role) }) }));
vi.mock('@/components/producthub/CommerceSwitch', () => ({ CommerceSwitch: () => null }));
vi.mock('@/lib/producthub/globalRelease', () => ({ pushGlobalProduct: fixture.push }));
vi.mock('@/lib/producthub/useChannels', () => ({
  usePhChannels: () => ({ channels: [{ code: 'beautyco', label: 'alix-beauty.com', short: 'Beauty', is_active: true }] }),
  phIsActiveOn: (_product: unknown, _code: unknown, row: any) => row?.status === 'published' && !row?.hold,
}));
vi.mock('@/components/producthub/AiFieldButton', () => ({ AiFieldButton: () => null }));
vi.mock('@/components/producthub/WebPreviewButton', () => ({ WebPreviewButton: () => null }));
vi.mock('@/components/producthub/ProductGroupsDialog', () => ({ useProductGroupNames: () => [] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'test-employee' } } }), getSession: async () => ({ data: { session: fixture.session } }) },
  from: (table: string) => {
    let single = false;
    const result = () => ({ data: table === 'ph_products' ? (single ? { ...fixture.product } : [fixture.product])
      : table === 'ph_media' ? [{ id: 'test-image', url: '/test-image.png', media_type: 'image', title: 'Testbild' }]
        : table === 'ph_product_channels' ? [{ channel_code: 'beautyco', status: 'draft', hold: true }]
        : single ? null : [], error: null });
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'in']) chain[method] = () => chain;
    chain.maybeSingle = () => { single = true; return chain; };
    chain.update = (patch: Record<string, unknown>) => {
      fixture.writes.push({ table, patch });
      if (table === 'ph_products') Object.assign(fixture.product, patch);
      return chain;
    };
    chain.upsert = (patch: Record<string, unknown>) => { fixture.writes.push({ table, patch }); return chain; };
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
    return chain;
  },
} }));

import ProductHubEditor from './ProductEditor';

describe('device editing across content areas', () => {
  beforeEach(() => {
    fixture.product.name = 'Testgerät';
    fixture.product.hero_image_url = '';
    fixture.product.offer_image_url = '';
    fixture.writes.length = 0;
    fixture.roles = ['Admin'];
    fixture.product.status = 'draft';
    fixture.push.mockReset().mockResolvedValue({ ok: true });
    fixture.session = { user: { id: 'test-employee' } };
  });

  it('keeps name and image selection staged across tabs and saves the same device explicitly', async () => {
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    const name = await screen.findByLabelText('Produktname');
    fireEvent.change(name, { target: { value: 'Geänderter Name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bilder & Medien · 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Als Hauptbild' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gerätedaten' }));
    expect((screen.getByLabelText('Produktname') as HTMLInputElement).value).toBe('Geänderter Name');
    expect(fixture.writes).toEqual([]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Gerät speichern' })[0]);
    await waitFor(() => expect(fixture.writes.find(write => write.table === 'ph_products')?.patch).toMatchObject({
      name: 'Geänderter Name', hero_image_url: '/test-image.png', updated_by: 'test-employee',
    }));
    expect(fixture.product.id).toBe('test-device');
    expect(fixture.product.name).toBe('Geänderter Name');
  });

  it('speichert nichts, wenn die Anmeldung abgelaufen ist', async () => {
    fixture.session = null;
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('Produktname'), { target: { value: 'Geänderter Name' } });
    const saveButton = screen.getAllByRole('button', { name: 'Gerät speichern' })[0];
    fireEvent.click(saveButton);
    await waitFor(() => expect((saveButton as HTMLButtonElement).disabled).toBe(false));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fixture.writes).toEqual([]);
    expect(fixture.product.name).toBe('Testgerät');
  });

  it('veröffentlicht ein zurückgehaltenes Entwurfsgerät mit einem Klick und sendet nur einmal', async () => {
    fixture.roles = ['Super Admin'];
    const confirm = vi.spyOn(window, 'confirm');
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device?tab=webseiten']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    const site = (await screen.findByText('alix-beauty.com', { selector: 'div.font-medium' })).parentElement!;
    fireEvent.click(within(site).getByRole('button', { name: /^Veröffentlichen$/ }));
    await waitFor(() => expect(fixture.push).toHaveBeenCalledTimes(1));
    expect(fixture.push).toHaveBeenCalledWith('test-device', 'beautyco');
    expect(fixture.writes.find(write => write.table === 'ph_products')?.patch.status).toBe('published');
    expect(fixture.writes.some(write => write.table === 'ph_product_channels' && write.patch.hold === false && write.patch.status === 'published')).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('zeigt eine Webseitenablehnung getrennt von der gespeicherten Freigabe', async () => {
    fixture.roles = ['Super Admin'];
    fixture.push.mockRejectedValue(new Error('DEVICE_NOT_ALLOWED'));
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device?tab=webseiten']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    const site = (await screen.findByText('alix-beauty.com', { selector: 'div.font-medium' })).parentElement!;
    fireEvent.click(within(site).getByRole('button', { name: /^Veröffentlichen$/ }));
    expect(await screen.findByRole('listitem')).toHaveTextContent('In AlixWork freigegeben; Übertragung nicht bestätigt: DEVICE_NOT_ALLOWED');
    expect(fixture.product.status).toBe('published');
    expect(fixture.push).toHaveBeenCalledTimes(1);
  });

  it('veröffentlicht die ausgewählte Webseite über den Hauptbutton ohne zweite Bestätigung', async () => {
    fixture.roles = ['Super Admin'];
    const confirm = vi.spyOn(window, 'confirm');
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device?tab=webseiten']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    const site = (await screen.findByText('alix-beauty.com', { selector: 'div.font-medium' })).parentElement!;
    fireEvent.click(within(site).getByRole('switch'));
    const headerPublish = screen.getAllByRole('button', { name: /^Veröffentlichen$/ }).find(button => !site.contains(button))!;
    fireEvent.click(headerPublish);
    await waitFor(() => expect(fixture.push).toHaveBeenCalledTimes(1));
    expect(fixture.product.status).toBe('published');
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('bietet normalen Administratoren keine Veröffentlichungsaktion an', async () => {
    render(<MemoryRouter initialEntries={['/product-hub/geraete/test-device?tab=webseiten']}><Routes><Route path="/product-hub/geraete/:id" element={<ProductHubEditor />} /></Routes></MemoryRouter>);
    await screen.findByText('alix-beauty.com', { selector: 'div.font-medium' });
    expect(screen.queryByRole('button', { name: /^Veröffentlichen$/ })).not.toBeInTheDocument();
    expect(fixture.push).not.toHaveBeenCalled();
  });
});