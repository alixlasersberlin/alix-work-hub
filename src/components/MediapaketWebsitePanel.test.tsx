import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import MediapaketWebsitePanel from './MediapaketWebsitePanel';
import { buildBrief, completeness, emptyState } from '@/lib/mediapaket/website';

const api = vi.fn();
vi.mock('@/lib/mediapaket/website-api', async (orig) => ({ ...(await orig<any>()), websiteApi: (b: any) => api(b) }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = { select: () => q, eq: () => q, in: () => Promise.resolve({ data: [{ id: 'u1', full_name: 'Dummy Bearbeiter' }] }), maybeSingle: () => Promise.resolve({ data: null }) };
  return { supabase: { from: () => q } };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const sections = { studio: { company_name_website: 'Dummy Studio' }, contact: { email: 'a@dummy.example', street: 'Weg', house_number: '1', postal_code: '10115', city: 'Berlin' }, branding: { studio_description: 'Text' }, treatments: [{ treatment_name: 'Test' }], hours: [], prices: [], team: [], files: [] };
const brief = buildBrief({ root: {}, ...sections });
const view = (o: any = {}) => ({ state: { ...emptyState(), ...o.state }, brief, completeness: completeness(brief), versions: o.versions ?? [],
  config: { ai_available: true, lovable_connected: false, workspace_id: 'w', workspace_name: 'Alix Kunden Projekte', billing_active: false, billing_blockers: ['Steuerbasis offen'], ...o.config } });
const show = () => render(<MediapaketWebsitePanel mpId="mp-1" customerId={null} sections={sections} root={{}} />);

describe('Mediapaket Website-Bereich', () => {
  beforeEach(() => { api.mockReset(); });
  it('zeigt ohne bereitgestellte Serverfunktion Datenprüfung und klaren Hinweis, keinen Erfolg', async () => {
    api.mockImplementation(() => Promise.reject(Object.assign(new Error('Die Serverfunktion ist noch nicht bereitgestellt.'), { code: 'not_deployed' })));
    show();
    expect(await screen.findByText(/noch nicht bereitgestellt/)).toBeInTheDocument();
    expect(screen.getByText('Alle Pflichtdaten vorhanden')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prompt generieren' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Website erstellen' })).not.toBeInTheDocument();
  });
  it('kennzeichnet fehlende Lovable-Verbindung und sperrt die automatische Anlage', async () => {
    api.mockResolvedValue(view({ versions: [{ version: 1, prompt: 'P'.repeat(80), extras: 'ruhig', change_request: '', source: 'ai', user_id: 'u1', created_at: '2026-12-25T10:00:00Z' }] }));
    show();
    expect(await screen.findByText('Lovable-Verbindung erforderlich')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Website erstellen' })).toBeDisabled();
    expect(screen.getByText(/automatische Projektanlage ist noch nicht aktiv/)).toBeInTheDocument();
    expect(await screen.findByText(/Dummy Bearbeiter/)).toBeInTheDocument();
    expect(screen.getByText(/Nicht aktiv – es wird keine Rechnung/)).toBeInTheDocument();
    expect(screen.getByText(/29,95 € netto zzgl\. MwSt\. \(bei 19 %: 35,64 € brutto\)/)).toBeInTheDocument();
  });
  it('sendet bei bestehendem Projekt an dasselbe Projekt und zeigt den Abrechnungsplan nur als Vorschau', async () => {
    api.mockResolvedValue(view({ config: { lovable_connected: true }, versions: [{ version: 2, prompt: 'P'.repeat(80), extras: '', change_request: '', source: 'manual', based_on: 1 }],
      state: { status: 'built', project: { id: 'proj-1', name: 'Dummy · MP-1', editor_url: 'https://lovable.dev/projects/proj-1', created_at: '2026-12-25T10:00:00Z' }, billing: { status: 'blocked', blockers: [], service_start: '2026-12-25' } } }));
    show();
    const send = await screen.findByRole('button', { name: /Version 2 an bestehendes Projekt senden/ });
    expect(screen.getByRole('link', { name: /In Lovable öffnen/ })).toHaveAttribute('href', 'https://lovable.dev/projects/proj-1');
    expect(screen.getByText(/Folgerechnung wird am 15\.12\.2027 erzeugt und ist am 25\.12\.2027 fällig/)).toBeInTheDocument();
    fireEvent.click(send);
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'start', version: 2, mp_id: 'mp-1' }));
  });
  it('bestätigt Verbindung erst nach erfolgreicher Prüfung und erlaubt erneuten Verbindungscheck', async () => {
    api.mockResolvedValue(view({ config: { connection_error: 'Der Workspace-Zugang konnte nicht bestätigt werden.' } }));
    show();
    expect(await screen.findByText(/Workspace-Zugang konnte nicht bestätigt/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verknüpfen' })).toBeDisabled();
    api.mockResolvedValue(view({ config: { lovable_connected: true } }));
    fireEvent.click(screen.getByRole('button', { name: 'Verbindung prüfen' }));
    expect(await screen.findByText('Lovable verbunden · Alix Kunden Projekte')).toBeInTheDocument();
  });
});
