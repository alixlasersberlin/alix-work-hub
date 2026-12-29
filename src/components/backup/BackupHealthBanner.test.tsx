import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({ admin: true, health: null as unknown, lastSuccess: new Date().toISOString(), rpcCalls: 0 }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: state.admin }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (name: string) => { state.rpcCalls++; return Promise.resolve(name === 'backup_health' ? { data: state.health, error: null } : { data: null, error: { message: 'unbekannt' } }); },
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [{ completed_at: state.lastSuccess }], error: null }) }) }) }) }) }),
  },
}));
import { BackupHealthBanner } from './BackupHealthBanner';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><BackupHealthBanner /></MemoryRouter>
  </QueryClientProvider>,
);
const fresh = new Date().toISOString();

describe('Dashboard-Warnung zur Hetzner-Sicherung', () => {
  beforeEach(() => { state.admin = true; state.rpcCalls = 0; state.lastSuccess = fresh; });

  it('zeigt Admins eine rote Warnung ohne geprüfte Sicherung', async () => {
    state.health = { last_verified_at: null, last_restore: null, active: null, level: 'critical', alerts: [{ kind: 'no_verified_backup', message: 'Es gibt noch keine vollständig geprüfte Hetzner-Sicherung.', created_at: fresh }] };
    show();
    const box = await screen.findByTestId('hetzner-warning');
    expect(box).toHaveTextContent('Keine geprüfte Hetzner-Sicherung in den letzten 24 Stunden');
    expect(box).toHaveTextContent('Es gibt noch keine vollständig geprüfte Hetzner-Sicherung.');
  });

  it('zeigt bei Stillstand oder Fehler die Meldung, auch mit frischem Lauf', async () => {
    state.health = { last_verified_at: fresh, last_restore: { run_id: 'r', status: 'failed', finished_at: fresh }, active: null, level: 'critical', alerts: [{ kind: 'restore_failed', message: 'Wiederherstellungstest der Hetzner-Sicherung nicht bestanden.', created_at: fresh }] };
    show();
    expect(await screen.findByTestId('hetzner-warning')).toHaveTextContent('Wiederherstellungstest der Hetzner-Sicherung nicht bestanden.');
  });

  it('bleibt still, wenn die Sicherung geprüft und der Test bestanden ist', async () => {
    state.health = { last_verified_at: fresh, last_restore: { run_id: 'r', status: 'passed', finished_at: fresh }, active: null, level: 'ok', alerts: [] };
    show();
    await waitFor(() => expect(state.rpcCalls).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('hetzner-warning')).toBeNull();
  });

  it('fragt für andere Rollen nichts ab und zeigt nichts', async () => {
    state.admin = false; state.health = { last_verified_at: null, last_restore: null, active: null, level: 'critical', alerts: [] };
    show();
    await new Promise((r) => setTimeout(r, 20));
    expect(state.rpcCalls).toBe(0);
    expect(screen.queryByTestId('hetzner-warning')).toBeNull();
  });
});
