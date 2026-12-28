import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), upsert: vi.fn(),
  read: vi.fn(), write: vi.fn(), toast: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-a' } }) }));
vi.mock('sonner', () => ({ toast: { error: mocks.toast } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
import { useKiWatchPreference } from './useKiWatchPreference';
import { usePageUsageTracker, useTopPages } from './usePageUsage';

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ data: { ki_watch_enabled: true }, error: null });
  mocks.write.mockResolvedValue({ data: { ki_watch_enabled: false }, error: null });
  mocks.upsert.mockReturnValue({ select: () => ({ single: mocks.write }) });
  mocks.from.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
    upsert: mocks.upsert,
  });
  mocks.rpc.mockResolvedValue({ data: [], error: null });
});
describe('KI WATCH persönliche Auswahl', () => {
  it('erfasst vor dem Laden der persönlichen Auswahl keine Nutzung', async () => {
    const { result } = renderHook(useKiWatchPreference, { wrapper: wrapper() });
    expect(result.current.enabled).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.enabled).toBe(true);
  });
  it('speichert nur die Auswahl des angemeldeten Benutzers, ohne andere Menüwerte zu überschreiben', async () => {
    const { result } = renderHook(useKiWatchPreference, { wrapper: wrapper() });
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setEnabled(false));
    await waitFor(() => expect(result.current.enabled).toBe(false));
    expect(mocks.upsert).toHaveBeenCalledWith({ user_id: 'user-a', ki_watch_enabled: false }, { onConflict: 'user_id' });
  });
  it('übernimmt die gespeicherte Deaktivierung beim Laden', async () => {
    mocks.read.mockResolvedValue({ data: { ki_watch_enabled: false }, error: null });
    const { result } = renderHook(useKiWatchPreference, { wrapper: wrapper() });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.enabled).toBe(false);
  });
  it('behält bei fehlgeschlagener Speicherung die bestätigte Auswahl und zeigt einen Fehler', async () => {
    mocks.write.mockResolvedValue({ data: null, error: new Error('failed') });
    const { result } = renderHook(useKiWatchPreference, { wrapper: wrapper() });
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setEnabled(false));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(result.current.enabled).toBe(true);
  });
  it('ruft bei Nicht nutzen weder Zählung noch meistgenutzte Seiten ab', async () => {
    const { result } = renderHook(() => ({ track: usePageUsageTracker(false), top: useTopPages(30, false) }));
    act(() => result.current.track('/auftraege', 'Aufträge'));
    await act(async () => { await result.current.top.reload(); });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(result.current.top.pages).toEqual([]);
  });
  it('nimmt bei Nutzen die Zählung wieder auf', () => {
    const { result, rerender } = renderHook(({ enabled }) => usePageUsageTracker(enabled), { initialProps: { enabled: false } });
    act(() => result.current('/auftraege', 'Aufträge'));
    expect(mocks.rpc).not.toHaveBeenCalled();
    rerender({ enabled: true });
    act(() => result.current('/auftraege', 'Aufträge'));
    expect(mocks.rpc).toHaveBeenCalledWith('page_usage_track', expect.objectContaining({ _path: '/auftraege' }));
  });
});