import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const loCall = vi.fn();
vi.mock('@/lib/last-offer/api', () => ({ loCall: (...a: unknown[]) => loCall(...a) }));
import { AtTakeover } from './AtTakeover';

const base = { id: 'c1', original_offer_number: 'ANG-AT-1', at_customer_name: 'Studio Wien', de_customer_id: null, de_customer_name: null, authorized_entity: null, authorization_evidence: null, tax_rule: null, tax_rate: null, tax_confirmed_by: null, tax_evidence: null, case_evidence: null, note: null, status: 'draft', confirmed_at: null, cancel_reason: null };
const show = (c: Record<string, unknown>) => {
  loCall.mockImplementation(async (action: string) => (action === 'at_overview' ? { confirm_phrase: 'FALL BESTÄTIGEN', open_offers: [{ id: 'o1', number: 'ANG-AT-1', date: '2026-10-01', customer: 'Studio Wien', gross: 1000 }], cases: [c] } : { ok: true }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AtTakeover /></QueryClientProvider>);
};

describe('Alix Austria – Übernahmefall', () => {
  beforeEach(() => loCall.mockReset());
  it('lässt einen unvollständigen Fall auch mit richtigem Satz nicht bestätigen und belegt keinen Steuersatz vor', async () => {
    show({ ...base, missing: ['Bestätigter Steuersatz fehlt (wird nie vorbelegt)'] });
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    expect((screen.getByLabelText('Bestätigter Steuersatz in %') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Bestätigungssatz'), { target: { value: 'FALL BESTÄTIGEN' } });
    expect(screen.getByRole('button', { name: 'Fall bestätigen' })).toBeDisabled();
    expect(loCall.mock.calls.some((c) => c[0] === 'at_case_confirm')).toBe(false);
  });
  it('bestätigt einen vollständigen Fall erst nach dem exakten Satz', async () => {
    show({ ...base, de_customer_id: 'd1', de_customer_name: 'Studio Berlin', tax_rate: 19, missing: [] });
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    const btn = screen.getByRole('button', { name: 'Fall bestätigen' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bestätigungssatz'), { target: { value: 'fall bestätigen' } });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bestätigungssatz'), { target: { value: 'FALL BESTÄTIGEN' } });
    fireEvent.click(btn);
    await waitFor(() => expect(loCall).toHaveBeenCalledWith('at_case_confirm', { id: 'c1', confirm_phrase: 'FALL BESTÄTIGEN' }));
  });
});
