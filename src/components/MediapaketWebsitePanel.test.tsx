import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MediapaketWebsitePanel from './MediapaketWebsitePanel';
import { buildBrief, completeness, emptyState } from '@/lib/mediapaket/website';
import { toast } from 'sonner';

const api = vi.fn();
vi.mock('@/lib/mediapaket/website-api', async (orig) => ({ ...(await orig<any>()), websiteApi: (b: any) => api(b), websiteCall: (b: any) => api(b) }));
vi.mock('@/integrations/supabase/client', () => {
  const q: any = { select: () => q, eq: () => q, in: () => Promise.resolve({ data: [{ id: 'u1', full_name: 'Dummy Bearbeiter' }] }), maybeSingle: () => Promise.resolve({ data: null }) };
  return { supabase: { from: () => q } };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const sections = { studio: { company_name_website: 'Dummy Studio' }, contact: { email: 'a@dummy.example', street: 'Weg', house_number: '1', postal_code: '10115', city: 'Berlin' }, branding: { studio_description: 'Text' }, treatments: [{ treatment_name: 'Test' }], hours: [], prices: [], team: [], files: [] };
const brief = buildBrief({ root: {}, ...sections });
const view = (o: any = {}) => ({ billing: o.billing, connection: o.connection, state: { ...emptyState(), ...o.state }, brief, completeness: completeness(brief), versions: o.versions ?? [],
  config: { ai_available: true, lovable_connected: false, workspace_id: 'w', workspace_name: 'Alix Kunden Projekte', billing_active: false, billing_blockers: ['Steuerbasis offen'], ...o.config } });
const show = () => render(<MemoryRouter><MediapaketWebsitePanel mpId="mp-1" customerId={null} sections={sections} root={{}} /></MemoryRouter>);

describe('Mediapaket Website-Bereich', () => {
  beforeEach(() => { api.mockReset(); });
  it('erklärt fehlende Behandlungen oder Preise und sendet beim Klick keinen KI-Auftrag', async () => {
    const incomplete = buildBrief({ root: {}, ...sections, treatments: [] });
    api.mockResolvedValue({ ...view({ versions: [{ version: 1, prompt: 'P'.repeat(80), extras: '', source: 'fallback' }] }), brief: incomplete, completeness: completeness(incomplete) });
    show();
    const button = await screen.findByRole('button', { name: 'Prompt neu generieren' });
    expect(screen.getByRole('status')).toHaveTextContent('Bitte Behandlungen oder Preisliste im Mediapaket ergänzen');
    fireEvent.click(button);
    expect(toast.error).toHaveBeenCalledWith('Prompt noch nicht möglich: Bitte Behandlungen oder Preisliste im Mediapaket ergänzen.');
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'generate' }));
  });
  it('generiert bei vollständigen Angaben eine neue Version mit den aktuellen Wünschen', async () => {
    const old = { version: 1, prompt: 'Alter Entwurf '.repeat(30), extras: '', source: 'fallback' };
    api.mockResolvedValueOnce(view({ versions: [old] })).mockResolvedValueOnce(view({ versions: [old, { version: 2, prompt: 'Neuer KI-Prompt '.repeat(30), extras: 'Schwarz und Gold', source: 'ai' }] }));
    show();
    const button = await screen.findByRole('button', { name: 'Prompt neu generieren' });
    fireEvent.change(screen.getByLabelText('2 · Zusätzliche Wünsche vor Prompt-Erstellung (optional)'), { target: { value: 'Schwarz und Gold' } });
    fireEvent.click(button);
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'generate', extras: 'Schwarz und Gold', mp_id: 'mp-1' }));
    expect(await screen.findByText('3 · Lovable-Prompt · Version 2 (KI)')).toBeInTheDocument();
    expect(screen.getByLabelText('3 · Lovable-Prompt · Version 2 (KI)')).toHaveValue('Neuer KI-Prompt '.repeat(30));
  });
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
  it('aktive Abrechnung: ohne bestätigte Fertigstellung keine Rechnung, Sperrgrund sichtbar', async () => {
    api.mockResolvedValue(view({ config: { billing_active: true, billing_blockers: [] }, billing: { contract: null, invoices: [] }, state: { status: 'built', billing: { status: 'blocked', blockers: ['Kunde außerhalb Deutschlands'] } } }));
    show();
    expect(await screen.findByText(/genau einmal die Erstrechnung und der Jahresvertrag/)).toBeInTheDocument();
    expect(screen.getByText(/Noch keine Rechnung: Kunde außerhalb Deutschlands/)).toBeInTheDocument();
    expect(screen.queryByText(/Nicht aktiv – es wird keine Rechnung/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrechnung erneut prüfen' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'billing_retry', mp_id: 'mp-1' }));
  });
  it('zeigt Jahresvertrag mit Rechnungen, nächster Erzeugung und Fälligkeit; Pause nur mit Berechtigung und Bestätigung', async () => {
    const billing = { contract: { id: 'c1', media_package_id: 'mp-1', customer_id: 'k', status: 'active', service_start: '2026-12-25', net_amount: 29.95, tax_rate: 19, billed_cycles: [0], next_generate_on: '2027-12-15', next_due_date: '2027-12-25', project_id: 'p', last_error: null, ended_on: null },
      invoices: [{ id: 'i1', invoice_number: 'RE-2026-12-0030', invoice_date: '2026-12-25', due_date: '2026-12-25', total: 35.64, balance: 35.64, payment_status: 'Offen', cycle: 0 }] };
    api.mockResolvedValue(view({ config: { billing_active: true, billing_blockers: [], can_change_billing: false }, billing, state: { status: 'built', billing: { status: 'active', blockers: [] } } }));
    const first = show();
    expect(await screen.findByText('Jahresvertrag: Aktiv')).toBeInTheDocument();
    expect(screen.getByText(/Nächste Rechnung wird am 15\.12\.2027 erzeugt, fällig am 25\.12\.2027/)).toBeInTheDocument();
    expect(screen.getByText(/RE-2026-12-0030 · Erstrechnung/)).toBeInTheDocument();
    expect(screen.getByText(/35,64 € · Offen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pausieren' })).not.toBeInTheDocument();
    first.unmount();
    api.mockResolvedValue(view({ config: { billing_active: true, billing_blockers: [], can_change_billing: true }, billing, state: { status: 'built', billing: { status: 'active', blockers: [] } } }));
    show();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Pausieren' }));
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'billing_status' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pausieren' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'billing_status', status: 'paused', confirm: true, mp_id: 'mp-1' }));
    confirm.mockRestore();
  });
  it('zeigt eine reservierte Adresse als nicht verbunden, ohne aktive Adresse, mit Kopierfunktion und Projektlink', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.mockResolvedValue(view({ state: { project: { id: 'proj-synthetic', name: 'Dummy', created_at: '2026-12-25T10:00:00Z' }, domain: { label: 'dummy-studio-berlin', host: 'dummy-studio-berlin.alix-web.com', reserved_at: '2026-12-25T10:00:00Z', status: 'reserved', active_url: null, last_error: 'Die Adresse ist reserviert, aber noch nicht mit dem Projekt verbunden.' } } }));
    show();
    expect(await screen.findByTestId('mpw-domain-host')).toHaveTextContent('dummy-studio-berlin.alix-web.com');
    expect(screen.getByText('Reserviert – noch nicht verbunden')).toBeInTheDocument();
    expect(screen.getByTestId('mpw-domain-active')).toHaveTextContent('Noch keine');
    expect(screen.queryByText('Live – bestätigt')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Projekt in Lovable öffnen/ })).toHaveAttribute('href', 'https://lovable.dev/projects/proj-synthetic');
    expect(screen.getByText(/keine automatische Schnittstelle/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Adresse kopieren' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('dummy-studio-berlin.alix-web.com'));
    fireEvent.click(screen.getByRole('button', { name: 'Adressstatus prüfen' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'domain_check', mp_id: 'mp-1' }));
  });
  it('ändert eine Domain nur nach Bestätigung und zeigt die neue Adresse nicht als live', async () => {
    const domain = { label: 'dummy', host: 'dummy.alix-web.com', status: 'live', active_url: 'https://dummy.alix-web.com', reserved_at: '2026-12-25T10:00:00Z' };
    api.mockResolvedValueOnce(view({ state: { domain } })).mockResolvedValueOnce(view({ state: { domain: { ...domain, host: 'hairlessone.de', status: 'reserved', active_url: null } } }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Domain ändern' }));
    fireEvent.change(screen.getByLabelText('Neue Domain'), { target: { value: 'hairlessone.de' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Domain speichern' }));
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'domain_change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Domain speichern' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'domain_change', host: 'hairlessone.de', expected_host: 'dummy.alix-web.com', confirm: true, mp_id: 'mp-1' }));
    expect(await screen.findByTestId('mpw-domain-host')).toHaveTextContent('hairlessone.de');
    expect(screen.getByTestId('mpw-domain-active')).toHaveTextContent('Noch keine');
    expect(screen.queryByText('Live – bestätigt')).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it('zeigt die aktive Adresse nur beim bestätigten Stand und reserviert auf Wunsch von Hand', async () => {
    api.mockResolvedValueOnce(view()).mockResolvedValueOnce(view({ state: { domain: { label: 'dummy-studio-berlin', host: 'dummy-studio-berlin.alix-web.com', reserved_at: '2026-12-25T10:00:00Z', status: 'live', active_url: 'https://dummy-studio-berlin.alix-web.com' } } }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Adresse reservieren' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith({ action: 'domain_reserve', mp_id: 'mp-1' }));
    expect(await screen.findByText('Live – bestätigt')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://dummy-studio-berlin.alix-web.com' })).toBeInTheDocument();
    expect(screen.queryByText(/keine automatische Schnittstelle/)).not.toBeInTheDocument();
  });
});
