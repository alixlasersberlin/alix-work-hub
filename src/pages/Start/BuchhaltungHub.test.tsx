import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const access = vi.hoisted(() => ({ roles: ['Buchhaltung EU'] as string[], limits: { grants: null as Set<string> | null, atOnly: false }, ready: true }));
const calls = vi.hoisted(() => ({ rpc: [] as string[], from: [] as string[] }));
vi.mock('@/hooks/useMenuAccess', () => ({ useMenuAccess: () => access }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: any = { select: () => chain, order: () => chain, limit: () => Promise.resolve({ data: [{ booking_date: '2026-12-17' }], error: null }) };
  return { supabase: {
    rpc: (name: string) => { calls.rpc.push(name); const p: any = Promise.resolve({ data: [], error: null }); p.range = () => Promise.resolve({ data: [], error: null }); return p; },
    from: (t: string) => { calls.from.push(t); return chain; },
  } };
});

import BuchhaltungHub from './BuchhaltungHub';

const show = (hub: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/bereich/buchhaltung/${hub}`]}>
      <Routes><Route path="/bereich/buchhaltung/:hub" element={<BuchhaltungHub />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);

describe('Buchhaltungsbereiche – Daten nur bei freigegebenem Menü', () => {
  beforeEach(() => { calls.rpc = []; calls.from = []; access.roles = ['Buchhaltung EU']; access.limits = { grants: null, atOnly: false }; access.ready = true; });

  it('lädt offene Rechnungen für Buchhaltung ohne Einzelfreigaben', async () => {
    show('offene-rechnungen');
    await waitFor(() => expect(calls.rpc).toContain('fibu_light_open_items'));
  });

  it('lädt keine Rechnungsdaten, wenn die Einzelfreigaben keine Funktion des Bereichs enthalten', async () => {
    access.limits = { grants: new Set(['/esc/kalender']), atOnly: false };
    show('offene-rechnungen');
    expect(await screen.findByRole('alert')).toHaveTextContent('keine Funktion freigegeben');
    expect(calls.rpc).toEqual([]);
    expect(calls.from).toEqual([]);
  });

  it('lädt nichts, solange Rollen oder Freigaben noch nicht sicher geladen sind', () => {
    access.ready = false;
    show('mahnwesen');
    expect(screen.getByText('Berechtigungen werden geprüft …')).toBeInTheDocument();
    expect(calls.rpc).toEqual([]);
    expect(calls.from).toEqual([]);
  });

  it('lädt für eine Rolle ohne Buchhaltungsmenü nichts', async () => {
    access.roles = ['Read Only'];
    show('inkasso');
    await waitFor(() => expect(screen.queryByText('Berechtigungen werden geprüft …')).toBeNull());
    expect(calls.rpc).toEqual([]);
  });
});
