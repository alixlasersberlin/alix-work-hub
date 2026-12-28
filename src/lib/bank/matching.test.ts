import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { needsFreshSuggestions, preferInvoicesOverOrders, scoreColor, scoreInvoices, type OpenInvoice } from './matching';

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

  it('berechnet nur für noch offene Zahlungseingänge neu', () => {
    const inc = (o: Record<string, unknown> = {}) => ({ amount: 100, currency: 'EUR', transaction_type: 'eingang', ...o });
    expect(needsFreshSuggestions(inc({ status: 'sicher' }))).toBe(true);
    expect(needsFreshSuggestions(inc({ status: 'offen' }))).toBe(true);
    expect(needsFreshSuggestions(inc({ status: 'zurueckgestellt' }))).toBe(true);
    expect(needsFreshSuggestions(inc({ status: 'verbucht' }))).toBe(false);
    expect(needsFreshSuggestions(inc({ status: 'ignoriert' }))).toBe(false);
    expect(needsFreshSuggestions(inc({ status: 'offen', is_duplicate: true }))).toBe(false);
    expect(needsFreshSuggestions(inc({ status: 'offen', is_return_debit: true }))).toBe(false);
    expect(needsFreshSuggestions(inc({ status: 'sicher', amount: -100, transaction_type: 'ausgang' }))).toBe(false);
    expect(needsFreshSuggestions({ status: 'offen' })).toBe(false);
  });
});

/** Unit-Tests der echten Vorschlagsbewertung des Bankabgleichs (scoreInvoices) mit erfundenen Daten. */
describe('Zuordnungsvorschläge – Sicherheit der Bewertung', () => {
  const inv = (o: Partial<OpenInvoice>): OpenInvoice => ({
    id: 'x', invoice_number: 'RE-2026-0100', reference_number: null, customer_id: 'c9', customer_name: 'Studio Beispiel',
    invoice_date: '2020-01-01', due_date: null, currency: 'EUR', total: 500, balance: 500, status: 'sent', payment_status: 'unpaid', source: 'zoho', ...o,
  });
  const pay = (o: Record<string, unknown> = {}) => ({ amount: 500, currency: 'EUR', sender_receiver_name: 'Studio Beispiel', purpose: 'Rechnung RE-2026-0100', ...o });

  it('stuft Rechnungsnummer, exakten offenen Betrag und Kundennamen als sicher ein', () => {
    const [best] = scoreInvoices(pay(), [inv({})]);
    expect(scoreColor(best.score)).toBe('gruen');
  });

  it('schlägt Rechnungen in anderer Währung nie vor', () => {
    expect(scoreInvoices(pay({ currency: 'CHF' }), [inv({})])).toEqual([]);
  });

  it('stuft eine Teilzahlung ohne Rechnungsnummer nicht als sicher ein', () => {
    const [best] = scoreInvoices(pay({ amount: 200, purpose: 'Abschlag' }), [inv({})]);
    expect(scoreColor(best.score)).toBe('rot');
    expect(best.reasons).toContain('Teilzahlung möglich');
  });

  it('kennzeichnet eine Überzahlung und stuft sie ohne Rechnungsnummer nicht als sicher ein', () => {
    const [best] = scoreInvoices(pay({ amount: 650, purpose: 'Zahlung' }), [inv({})]);
    expect(best.reasons).toContain('Überzahlung möglich');
    expect(scoreColor(best.score)).not.toBe('gruen');
  });

  it('stuft eine falsche Rechnungsnummer trotz passendem Betrag nicht als sicher ein', () => {
    const [best] = scoreInvoices(pay({ purpose: 'Rechnung RE-2026-0999', sender_receiver_name: 'Unbekannt GmbH' }), [inv({})]);
    expect(scoreColor(best.score)).toBe('rot');
  });

  it('stuft zwei gleich hohe offene Rechnungen desselben Kunden ohne Rechnungsnummer nicht als sicher ein', () => {
    const list = scoreInvoices(pay({ purpose: 'Zahlung' }), [inv({ id: 'a', invoice_number: 'RE-2026-0100' }), inv({ id: 'b', invoice_number: 'RE-2026-0101' })]);
    expect(list).toHaveLength(2);
    expect(list.every(c => scoreColor(c.score) !== 'gruen')).toBe(true);
    expect(list[0].score).toBe(list[1].score);
  });

  it('stuft eine Sammelzahlung über zwei Rechnungen bei keiner Einzelrechnung als sicher ein', () => {
    const list = scoreInvoices(pay({ amount: 800, purpose: 'Sammelzahlung', sender_receiver_name: 'Zahlstelle' }),
      [inv({ id: 'a', total: 500, balance: 500 }), inv({ id: 'b', invoice_number: 'RE-2026-0101', total: 300, balance: 300 })]);
    expect(list.every(c => scoreColor(c.score) === 'rot')).toBe(true);
  });
});
