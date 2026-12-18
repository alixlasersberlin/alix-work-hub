import { describe, expect, it } from 'vitest';
import { fillLockText, lockRecipients, smsPauseMs } from './recipients';

describe('lockRecipients', () => {
  it('fasst mehrere Sperren eines Kunden zu einem Empfänger zusammen', () => {
    const list = lockRecipients([
      { id: 'a', customer_number: '1', customer_name: 'Studio A', amount: 100, invoice_number: 'INV-1' },
      { id: 'b', customer_number: '1', customer_name: 'Studio A', amount: 50.5, invoice_number: 'INV-2' },
      { id: 'c', customer_number: '2', customer_name: 'Studio B', amount: 20, invoice_number: null },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ name: 'Studio A', total: 150.5, invoices: ['INV-1', 'INV-2'], ids: ['a', 'b'], checked: true });
    expect(list[1].invoices).toEqual([]);
  });

  it('setzt Platzhalter je Kunde ein', () => {
    const text = fillLockText('{kunde}: {betrag} ({rechnungen})', { name: 'Studio A', total: 150.5, invoices: ['INV-1'] }, (n) => `${n} EUR`);
    expect(text).toBe('Studio A: 150.5 EUR (INV-1)');
  });

  it('verteilt den SMS-Versand erst oberhalb von 20 Empfängern', () => {
    expect(smsPauseMs(20)).toBe(0);
    expect(smsPauseMs(21)).toBeGreaterThanOrEqual(3000);
  });
});
