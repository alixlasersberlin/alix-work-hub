import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MediapaketWebsites from './MediapaketWebsites';

const call = vi.fn();
vi.mock('@/lib/mediapaket/website-api', () => ({ websiteCall: (b: any) => call(b) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const connection = (o: any = {}) => ({ method: null, connected: false, verified_at: null, last_checked_at: null, last_error: null, oauth_configured: false, oauth_authorized: false, authorized_at: null, can_check: true, can_manage: true, redirect_uri: 'https://example.test/functions/v1/mediapaket-website/oauth/callback', ...o });
const contract = { id: 'c1', media_package_id: 'mp-1', customer_id: 'k1', customer_name: 'Dummy Studio', order_id: 'o1', status: 'active', service_start: '2026-12-25', net_amount: 29.95, tax_rate: 19, billed_cycles: [0], next_generate_on: '2027-12-15', next_due_date: '2027-12-25', project_id: 'p', last_error: null, ended_on: null };
const overview = (o: any = {}) => ({ contracts: [], can_change: true, workspace_name: 'Alix Kunden Projekte', ...o, connection: connection(o.connection) });
const show = (path = '/mediapaket/websites') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><MediapaketWebsites /></MemoryRouter></QueryClientProvider>);

describe('Mediapaket-Websites', () => {
  beforeEach(() => { call.mockReset(); });
  it('zeigt ohne geprüfte Verbindung keinen Erfolg, sondern die Einrichtungsschritte ohne Geheimnisse', async () => {
    call.mockResolvedValue(overview());
    show();
    expect(await screen.findByText('Nicht verbunden')).toBeInTheDocument();
    expect(screen.getByText('https://example.test/functions/v1/mediapaket-website/oauth/callback')).toBeInTheDocument();
    expect(screen.getByText('MEDIAPAKET_LOVABLE_OAUTH_CLIENT_SECRET')).toBeInTheDocument();
    expect(screen.getByText('Noch nicht hinterlegt.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autorisierung vorbereiten' })).not.toBeInTheDocument();
    expect(screen.queryByText('Verbunden und geprüft')).not.toBeInTheDocument();
  });
  it('bietet die Freigabe erst nach hinterlegtem Client an und öffnet nur die vom Server gelieferte Lovable-Adresse', async () => {
    call.mockImplementation((b: any) => Promise.resolve(b.action === 'oauth_start' ? { authorize_url: 'https://lovable.dev/oauth/authorize?state=abc' } : overview({ connection: { oauth_configured: true } })));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Autorisierung vorbereiten' }));
    expect(await screen.findByRole('link', { name: /Bei Lovable anmelden und freigeben/ })).toHaveAttribute('href', 'https://lovable.dev/oauth/authorize?state=abc');
  });
  it('Mitarbeiter ohne Super-Admin-Recht sehen weder Einrichtung noch Freigabe', async () => {
    call.mockResolvedValue(overview({ can_change: false, connection: { can_manage: false, can_check: false, redirect_uri: null, oauth_configured: true }, contracts: [contract] }));
    show();
    expect(await screen.findByText('Dummy Studio')).toBeInTheDocument();
    expect(screen.queryByText(/Einmalige Einrichtung/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autorisierung vorbereiten' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kündigen' })).not.toBeInTheDocument();
  });
  it('zeigt Vertrag mit nächster Erzeugung und Fälligkeit; Kündigung nur nach Bestätigung', async () => {
    call.mockResolvedValue(overview({ contracts: [contract], connection: { connected: true, method: 'oauth', oauth_configured: true, oauth_authorized: true } }));
    show('/mediapaket/websites?lovable=connected');
    expect(await screen.findByText('Verbunden und geprüft')).toBeInTheDocument();
    expect(screen.getByText(/autorisiert und die Verbindung zum Workspace ist geprüft/)).toBeInTheDocument();
    expect(screen.getByText('15.12.2027')).toBeInTheDocument(); expect(screen.getByText('25.12.2027')).toBeInTheDocument();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Kündigen' }));
    expect(call).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'billing_status' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kündigen' }));
    await waitFor(() => expect(call).toHaveBeenCalledWith({ action: 'billing_status', mp_id: 'mp-1', status: 'cancelled', confirm: true }));
    confirm.mockRestore();
  });
});
