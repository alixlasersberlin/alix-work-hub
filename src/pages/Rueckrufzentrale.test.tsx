import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Rueckrufzentrale from './Rueckrufzentrale';

const row = (over: Record<string, unknown>) => ({
  id: 'real-1', conversation_id: 'conv_synthetic1', caller_name: 'Erika Beispiel', phone_e164: '+493023125007', concern: 'Frage zum Liefertermin', department: 'technik',
  status: 'new', is_test: false, handled_by: null, handled_at: null, internal_note: null, customer_id: null, customer_name: null, handler_name: null, notified_at: null,
  escalated_at: null, history: [], created_at: '2026-12-23T04:38:00Z', updated_at: '2026-12-23T04:38:00Z', due_at: '2026-12-23T11:00:00Z', overdue: false, ...over,
});
const calls: any[] = [];
let canConfigure = false;
let deleted = false;
let departments = ['technik'];
beforeEach(() => {
  canConfigure = false;
  deleted = false;
  departments = ['technik'];
  calls.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
vi.mock('@/lib/voice-connect/api', () => ({
  voiceAdmin: vi.fn(async (body: any) => {
    calls.push(body);
    if (body.action === 'callback_delete') deleted = true;
    if (body.action !== 'callbacks_list') return { success: true };
    return {
      callbacks: [row({}), row({ id: 'test-1', is_test: true, caller_name: 'Testperson Konsole', conversation_id: 'test_konsole-1' })].filter((r) => !deleted || r.id !== 'real-1'),
      calls: [{ id: 'call-1', conversation_id: 'conv_plaincall1', created_at: '2026-12-28T04:00:00Z', is_test: false, duration_seconds: null, known: true, customer_id: 'cust-1', customer_name: 'Studio Beispiel' },
        { id: 'call-2', conversation_id: 'conv_plaincall2', created_at: '2026-12-27T09:00:00Z', is_test: false, duration_seconds: null, known: false, phone_e164: '+493023125009', customer_id: null, customer_name: null }],
      config: { notify_enabled: false, recipients: {}, deadline_hours: 2, business_start: '10:00', business_end: '17:00', business_days: [1, 2, 3, 4, 5], escalation_enabled: false, escalation_recipients: [], escalation_since: null },
      config_confirmed: false, staff: [{ id: 'u1', name: 'Mitarbeiter Eins' }], departments, can_configure: canConfigure, can_delete: canConfigure, me: 'u1', loaded_at: '2026-12-23T05:00:00Z',
    };
  }),
}));

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/operation/rueckrufzentrale']}><Rueckrufzentrale /></MemoryRouter>
  </QueryClientProvider>,
);

describe('Seite Rückrufzentrale', () => {
  it('löscht für Super Admin erst nach Bestätigung und entfernt den Eintrag aus der Liste', async () => {
    canConfigure = true;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Anruf Erika Beispiel löschen' }));
    let dialog = await screen.findByRole('dialog', { name: 'Anruf endgültig löschen?' });
    expect(calls.some((c) => c.action === 'callback_delete')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(calls.some((c) => c.action === 'callback_delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Anruf Erika Beispiel löschen' }));
    dialog = await screen.findByRole('dialog', { name: 'Anruf endgültig löschen?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(screen.queryByText('Erika Beispiel')).not.toBeInTheDocument());
    expect(calls.filter((c) => c.action === 'callback_delete')).toEqual([{ action: 'callback_delete', id: 'real-1', expected_updated_at: '2026-12-23T04:38:00Z', confirmed: true }]);
  });

  it('bietet Super Admin die getrennte Abteilungszuordnung an, ohne automatisch Benachrichtigungen einzuschalten', async () => {
    canConfigure = true;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Regeln & Empfänger' }));
    const dialog = await screen.findByRole('dialog');
    const group = within(dialog).getByRole('group', { name: 'Zugriff · Technik' });
    fireEvent.click(within(group).getByRole('checkbox', { name: 'Mitarbeiter Eins' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => c.action === 'callback_config_save' && c.config.department_members?.technik?.includes('u1') && c.config.notify_enabled === false)).toBe(true));
    canConfigure = false;
  });
  it('blendet Testeinträge aus, weist auf fehlende Empfänger hin und öffnet die Details mit Telefon- und Gesprächslink', async () => {
    show();
    expect(await screen.findByText('Erika Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Testperson Konsole')).not.toBeInTheDocument();
    expect(screen.getByText('Automatische Benachrichtigung ist aus')).toBeInTheDocument();
    expect(screen.getByText('Frist noch nicht bestätigt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Regeln & Empfänger' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anruf Erika Beispiel löschen' })).not.toBeInTheDocument();
    expect(screen.getByText(/Ihr Zugriff: Technik/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Testeinträge anzeigen' }));
    expect(await screen.findByText('Testperson Konsole')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rückruf Erika Beispiel öffnen' }));
    const detail = await screen.findByRole('dialog');
    expect(within(detail).queryByRole('button', { name: 'Anruf löschen' })).not.toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: /\+493023125007/ })).toHaveAttribute('href', 'tel:+493023125007');
    expect(within(detail).getByRole('link', { name: /Bei ElevenLabs öffnen/ })).toHaveAttribute('href', 'https://elevenlabs.io/app/agents/history/conv_synthetic1');
    expect(within(detail).getByText('23.12.2026, 05:38 Uhr')).toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: /Übernehmen/ }));
    await waitFor(() => expect(calls.some((c) => c.action === 'callback_update' && c.take_over === true && c.id === 'real-1' && c.expected_updated_at === '2026-12-23T04:38:00Z')).toBe(true));
  });
  it('zeigt Anrufe ohne Rückrufwunsch nur mit Zugriff auf Allgemein, nicht ohne diesen Zugriff', async () => {
    show();
    await screen.findByText('Erika Beispiel');
    expect(screen.queryByRole('tab', { name: /Anrufe ohne Rückrufwunsch/ })).not.toBeInTheDocument();
  });
  it('listet für Allgemein-Zugriff jeden Anruf ohne Rückrufwunsch', async () => {
    departments = ['technik', 'allgemein'];
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/operation/rueckrufzentrale?status=anrufe']}><Rueckrufzentrale /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('tab', { name: 'Anrufe ohne Rückrufwunsch (2)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Studio Beispiel' })).toHaveAttribute('href', '/kunden/cust-1');
    expect(screen.getByText('Unbekannter Anrufer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+493023125009' })).toHaveAttribute('href', 'tel:+493023125009');
    expect(screen.getByText('nicht gespeichert')).toBeInTheDocument();
    expect(screen.queryByText('Erika Beispiel')).not.toBeInTheDocument();
  });
});
