import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import NeueAnfrage from './NeueAnfrage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('replaces the obsolete wizard with the exact Premium destination and a fallback link', () => {
  const replace = vi.fn();
  const originalWindow = window;
  vi.stubGlobal('window', new Proxy(originalWindow, {
    get(target, property) {
      if (property === 'location') return { replace };
      return Reflect.get(target, property);
    },
  }));
  render(<NeueAnfrage />);
  const destination = 'https://ticket.alix-operation.de/beratung/premium';
  expect(replace).toHaveBeenCalledExactlyOnceWith(destination);
  expect(screen.getByRole('link', { name: 'Premium-Beratung öffnen' })).toHaveAttribute('href', destination);
  expect(screen.queryByText('AI Sales Wizard')).not.toBeInTheDocument();
});