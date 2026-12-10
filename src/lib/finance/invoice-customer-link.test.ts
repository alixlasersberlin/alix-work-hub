import { describe, it, expect } from 'vitest';
import { invoiceCustomerLink } from './invoice-customer-link';

describe('invoiceCustomerLink', () => {
  it('nimmt die Kennung aus dem Quellsystem, wenn vorhanden', () => {
    expect(invoiceCustomerLink([null, '598077000000109011'], 'a1ea4d6d-80d9-4453-9132-3fd192676a5d')).toBe('598077000000109011');
  });
  it('fällt auf die interne Kundenkennung zurück, damit keine Rechnung ohne Kunde entsteht', () => {
    expect(invoiceCustomerLink([null, undefined, ' '], 'a1ea4d6d-80d9-4453-9132-3fd192676a5d')).toBe('a1ea4d6d-80d9-4453-9132-3fd192676a5d');
  });
  it('bleibt leer, wenn gar kein Kunde bekannt ist', () => {
    expect(invoiceCustomerLink([null], null)).toBeNull();
  });
});
