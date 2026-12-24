import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ProductHubWorkspace } from './ProductHubWorkspace';

afterEach(cleanup);

describe('Product Hub Commerce navigation', () => {
  it('links directly to the existing Commerce page from Webseiten', () => {
    render(<MemoryRouter initialEntries={['/product-hub/webseiten']}><ProductHubWorkspace /></MemoryRouter>);
    const nav = within(screen.getByRole('navigation', { name: 'Product Hub' }));
    expect(nav.getByRole('link', { name: 'ALIX Commerce' })).toHaveAttribute('href', '/product-hub/commerce');
    expect(nav.getByRole('link', { name: 'ALIX Commerce' })).not.toHaveAttribute('aria-current');
    expect(nav.getByRole('link', { name: 'Webseiten' })).toHaveAttribute('aria-current', 'page');
  });

  it('marks Commerce as the current section on its page', () => {
    render(<MemoryRouter initialEntries={['/product-hub/commerce']}><ProductHubWorkspace /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'ALIX Commerce' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Übersicht' })).not.toHaveAttribute('aria-current');
  });
});