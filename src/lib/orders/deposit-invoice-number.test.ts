import { describe, expect, it } from 'vitest';
import { isDepositInvoiceNumber } from './deposit-invoice-number';

describe('isDepositInvoiceNumber', () => {
  it('erkennt Anzahlungsrechnungen am Nummernanfang', () => {
    expect(isDepositInvoiceNumber('AZ-AB-2026-04697')).toBe(true);
    expect(isDepositInvoiceNumber('az-123')).toBe(true);
    expect(isDepositInvoiceNumber('Anzahlung 1')).toBe(true);
  });
  it('behandelt normale Rechnungen und leere Werte nicht als Anzahlung', () => {
    expect(isDepositInvoiceNumber('INV-12628')).toBe(false);
    expect(isDepositInvoiceNumber('RE-AZ-1')).toBe(false);
    expect(isDepositInvoiceNumber(null)).toBe(false);
  });
});
