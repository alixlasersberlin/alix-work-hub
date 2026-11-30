import { describe, expect, it } from 'vitest';
import { canEditOrderAfterInvoice } from './order-invoice-edit-access';

describe('Auftragsänderung nach Rechnungsversand', () => {
  it('sperrt eine bisher berechtigte Fachrolle nach Anzahlungsrechnungsversand', () => {
    expect(canEditOrderAfterInvoice(true, '2026-11-30T03:07:00Z', false)).toBe(false);
  });
  it('sperrt auch nach Versand einer anderen Rechnung', () => {
    expect(canEditOrderAfterInvoice(true, '2026-11-29T10:00:00Z', false)).toBe(false);
  });
  it.each(['Admin', 'Super Admin'])('behält die Änderungserlaubnis für %s', () => {
    expect(canEditOrderAfterInvoice(true, '2026-11-30T03:07:00Z', true)).toBe(true);
  });
  it('behält bestehende Rechte vor Rechnungsversand bei', () => {
    expect(canEditOrderAfterInvoice(true, null, false)).toBe(true);
  });
  it('erteilt keine neuen Rechte', () => {
    expect(canEditOrderAfterInvoice(false, null, false)).toBe(false);
    expect(canEditOrderAfterInvoice(false, '2026-11-30T03:07:00Z', true)).toBe(false);
  });
});