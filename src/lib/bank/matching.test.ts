import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { needsFreshSuggestions, preferInvoicesOverOrders, scoreInvoices, type OpenInvoice } from './matching';

const tx = {
  amount: 400, currency: 'EUR', sender_receiver_name: 'Alla Demchenko',
  purpose: 'RNR SO-4169 Datum 15.12.2026 Betrag 400,00 Kto. 10064 0',
};
const order: OpenInvoice = {
  id: 'o1', invoice_number: 'SO-4169', reference_number: 'SO-4169', customer_id: 'c1', customer_name: 'Alla Demchenko',
  invoice_date: '2026-10-01', due_date: null, currency: 'EUR', total: 28000, balance: 28000, status: 'overdue', payment_status: 'Auftrag', source: 'order',
};
const beleg: OpenInvoice = {
  id: 'i1', invoice_number: 'RA-2026-12-0192', reference_number: 'SO-4169', customer_id: 'c1', customer_name: 'Alla Demchenko',
  invoice_date: '2026-12-15', due_date: '2026-12-15', currency: 'EUR', total: 400, balance: 400, status: 'sent', payment_status: 'unpaid', source: 'zoho',
};

describe('Zuordnungsvorschläge beim Öffnen einer Bankbuchung', () => {
  it('stellt einen später angelegten Beleg vor den Auftrag, auf den er sich bezieht', () => {
    const scored = scoreInvoices(tx, [order, beleg]);
    expect(scored[0].invoice.id).toBe('o1'); // reine Punktzahl bevorzugt die Auftragsnummer im Verwendungszweck
    const list = preferInvoicesOverOrders(scored);
    expect(list.map(c => c.invoice.id)).toEqual(['i1', 'o1']);
  });

  it('lässt den Auftrag vorn, wenn keine offene Rechnung auf ihn verweist', () => {
    const other = { ...beleg, id: 'i2', reference_number: 'SO-9999' };
    const list = preferInvoicesOverOrders(scoreInvoices(tx, [order, other]));
    expect(list[0].invoice.id).toBe('o1');
  });

  it('berechnet nur für noch offene Buchungen neu', () => {
    expect(needsFreshSuggestions({ status: 'sicher' })).toBe(true);
    expect(needsFreshSuggestions({ status: 'offen' })).toBe(true);
    expect(needsFreshSuggestions({ status: 'zurueckgestellt' })).toBe(true);
    expect(needsFreshSuggestions({ status: 'verbucht' })).toBe(false);
    expect(needsFreshSuggestions({ status: 'ignoriert' })).toBe(false);
    expect(needsFreshSuggestions({ status: 'offen', is_duplicate: true })).toBe(false);
    expect(needsFreshSuggestions({ status: 'offen', is_return_debit: true })).toBe(false);
  });
});
