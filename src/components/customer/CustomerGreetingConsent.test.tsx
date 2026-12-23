import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CustomerGreetingConsent from './CustomerGreetingConsent';

const voiceAdmin = vi.fn();
vi.mock('@/lib/voice-connect/api', () => ({ voiceAdmin: (body: unknown) => voiceAdmin(body) }));
const base = { active: false, can_grant: true, can_revoke: false, salutation: null, first_name: '', last_name: '', consent_note: '', granted_at: null, revoked_at: null, greeting: null };
const show = () => render(<QueryClientProvider client={new QueryClient()}><CustomerGreetingConsent customerId="c-1" /></QueryClientProvider>);

describe('Namensansprache am Telefon', () => {
  beforeEach(() => voiceAdmin.mockReset());

  it('ist standardmäßig aus und speichert erst mit Name und Nachweis', async () => {
    voiceAdmin.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, active: true, can_revoke: true, first_name: 'Max', last_name: 'Beispiel', granted_at: '2026-12-23T07:00:00Z', greeting: 'Guten Tag, Max Beispiel.' });
    show();
    expect(await screen.findByText('Status: Nicht freigegeben')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Freigabe speichern' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Vorname'), { target: { value: 'Max' } });
    fireEvent.change(screen.getByLabelText('Nachname'), { target: { value: 'Beispiel' } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Nachweis der Zustimmung/), { target: { value: 'Telefonisch am 23.12.2026 zugestimmt.' } });
    fireEvent.click(save);
    await waitFor(() => expect(voiceAdmin).toHaveBeenLastCalledWith({ action: 'greeting_consent_grant', customer_id: 'c-1', salutation: null, first_name: 'Max', last_name: 'Beispiel', consent_note: 'Telefonisch am 23.12.2026 zugestimmt.' }));
    expect(await screen.findByRole('button', { name: 'Freigabe widerrufen' })).toBeInTheDocument();
  });

  it('zeigt Mitarbeitern ohne Freigaberecht nur den Widerruf und Externen nichts', async () => {
    voiceAdmin.mockResolvedValueOnce({ ...base, active: true, can_grant: false, can_revoke: true, granted_at: '2026-12-23T07:00:00Z', greeting: 'Guten Tag.' });
    const first = show();
    expect(await screen.findByRole('button', { name: 'Freigabe widerrufen' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Vorname')).toBeNull();
    first.unmount();
    voiceAdmin.mockRejectedValueOnce(new Error('Kein aktiver interner Mandantenzugang.'));
    const { container } = show();
    await waitFor(() => expect(voiceAdmin).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
