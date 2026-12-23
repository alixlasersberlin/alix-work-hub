import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CustomerCalls from './CustomerCalls';

const state = vi.hoisted(() => ({ insert: vi.fn(), allowed: true, permission: true }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'staff' } }) }));
vi.mock('@/lib/voice-connect/api', () => ({ voiceAdmin: async (body: any) => body.action === 'callback_access' ? { allowed: state.allowed } : { callbacks: [{ id: 'cb', conversation_id: 'conv_confirmed', department: 'technik', status: 'new', concern: 'Synthetischer Rückruf', phone_e164: '+493023125000', created_at: '2026-12-23T10:00:00Z' }], events: [] } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  rpc: async () => ({ data: state.permission, error: null }),
  from: () => { const q: any = { select: () => q, eq: () => q, contains: () => q, order: () => q, range: async () => ({ data: [], error: null }), insert: state.insert }; return q; },
} }));
beforeEach(() => { state.allowed = true; state.permission = true; state.insert.mockReset().mockResolvedValue({ error: null }); });
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><CustomerCalls customerId="customer" /></MemoryRouter></QueryClientProvider>);

it('zeigt zugeordnete Rückrufe und speichert Telefonnotiz als aktuellen Autor ohne Anrufauslösung', async () => {
  show(); fireEvent.click(screen.getByRole('button', { name: /Anrufe/ }));
  expect(await screen.findByText('Synthetischer Rückruf')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Rückruf öffnen' })).toHaveAttribute('href', '/operation/rueckrufzentrale?id=cb');
  fireEvent.change(screen.getByLabelText('Anliegen'), { target: { value: 'Telefonisch besprochen' } });
  fireEvent.change(screen.getByLabelText('Ergebnis (optional)'), { target: { value: 'Erledigt' } });
  fireEvent.click(screen.getByRole('button', { name: 'Telefonnotiz speichern' }));
  expect(await screen.findByText('Telefonnotiz gespeichert.')).toBeInTheDocument();
  expect(state.insert).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 'customer', author_id: 'staff', note: 'Telefonisch besprochen', metadata: expect.objectContaining({ kind: 'phone_call', result: 'Erledigt' }) }));
});
it('erhält Eingaben bei fehlgeschlagener Speicherung', async () => {
  state.insert.mockResolvedValue({ error: new Error('denied') }); show();
  fireEvent.click(screen.getByRole('button', { name: /Anrufe/ }));
  await screen.findByText('Telefonnotiz erfassen');
  fireEvent.change(screen.getByLabelText('Anliegen'), { target: { value: 'Nicht verlieren' } });
  fireEvent.click(screen.getByRole('button', { name: 'Telefonnotiz speichern' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ihre Eingabe bleibt erhalten');
  expect(screen.getByLabelText('Anliegen')).toHaveValue('Nicht verlieren');
});
it('bietet ohne Notizrecht keinen Schreibzugriff und ohne Abteilung keine Voice-Daten', async () => {
  state.permission = false; state.allowed = false; show(); fireEvent.click(screen.getByRole('button', { name: /Anrufe/ }));
  expect(await screen.findByText(/Keine freigegebene Rückruf-Abteilung/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Telefonnotiz speichern' })).not.toBeInTheDocument();
  expect(screen.queryByText('Synthetischer Rückruf')).not.toBeInTheDocument();
});