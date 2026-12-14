import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  product: {
    id: 'test-device', name: 'Testgerät', model: 'Modell A', status: 'draft',
    features: ['Ausstattung A'], applications: [], hero_image_url: '', offer_image_url: '',
  },
  writes: [] as Array<{ table: string; patch: Record<string, unknown> }>,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ roles: ['Admin'], hasRole: (role: string) => role === 'Admin' }) }));
vi.mock('@/components/producthub/AiFieldButton', () => ({ AiFieldButton: () => null }));
vi.mock('@/components/producthub/WebPreviewButton', () => ({ WebPreviewButton: () => null }));
vi.mock('@/components/producthub/ProductGroupsDialog', () => ({ useProductGroupNames: () => [] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'test-employee' } } }) },
  from: (table: string) => {
    let single = false;
    const result = () => ({ data: table === 'ph_products' ? (single ? { ...fixture.product } : [fixture.product])
      : table === 'ph_media' ? [{ id: 'test-image', url: '/test-image.png', media_type: 'image', title: 'Testbild' }]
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
});