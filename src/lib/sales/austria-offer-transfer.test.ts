import { describe, it, expect } from 'vitest';
import { germanCustomerDraft } from './austria-offer-transfer';

describe('bewusste deutsche Kundenneuanlage', () => {
  it('übernimmt ausschließlich Kontakt und echte Adresse, nicht Austria-Identität oder Freigaben', () => {
    const customer = { id: 'at', source_system: 'zoho_eu_2', external_customer_id: 'AT-1', company_name: 'Beispiel', contact_name: 'Test Name', email: 'test@example.invalid', phone: '+430000', billing_address: { address: 'Testweg 1', street2: 'Haus A', zip: '1010', city: 'Wien', country: 'Österreich' }, consent: true, balance: 100 };
    const before = structuredClone(customer);
    expect(germanCustomerDraft(customer)).toEqual({ company_name: 'Beispiel', contact_name: 'Test Name', email: 'test@example.invalid', phone: '+430000', ba_address: 'Testweg 1', ba_street2: 'Haus A', ba_zip: '1010', ba_city: 'Wien', ba_country: 'Österreich' });
    expect(customer).toEqual(before);
  });
  it('erfindet keine deutsche Kundenadresse bei fehlenden Angaben', () => {
    expect(germanCustomerDraft({ source_system: 'zoho_eu_2' }).ba_country).toBe('');
  });
  it('weist andere Quellen zurück', () => {
    for (const source_system of ['manual', 'zoho_eu_1', undefined]) expect(() => germanCustomerDraft({ source_system })).toThrow();
  });
});