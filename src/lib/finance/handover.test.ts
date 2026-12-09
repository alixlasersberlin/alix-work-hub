import { describe, expect, it } from 'vitest';
import {
  excludeHandedOver, handoverBlockReason, isHandedOver, legalKindToHandover,
  validateHandover, zohoInvoiceIdFromReference,
} from './handover';

describe('Forderung abgegeben', () => {
  it('leeres Feld bedeutet nicht abgegeben', () => {
    expect(isHandedOver({ handed_over_to: null })).toBe(false);
    expect(isHandedOver({})).toBe(false);
    expect(isHandedOver({ handed_over_to: 'inkasso' })).toBe(true);
  });

  it('Abgabedatum ist Pflicht, sobald "Abgegeben an" gesetzt ist', () => {
    expect(validateHandover('inkasso', null)).toBe('Abgabedatum fehlt');
    expect(validateHandover('inkasso', '2026-12-09')).toBeNull();
    expect(validateHandover(null, null)).toBeNull();
    expect(validateHandover('Inkasso Intern', '2026-12-09')).not.toBeNull();
  });

  it('Versand ist mit Hinweis auf den Partner gesperrt', () => {
    expect(handoverBlockReason([{ handed_over_to: 'inkasso', handed_over_partner: 'Coface' }, {}]))
      .toBe('Forderung ist an Coface abgegeben');
    expect(handoverBlockReason([{ handed_over_to: 'anwalt', handed_over_partner: ' ' }]))
      .toBe('Forderung ist an Anwalt abgegeben');
    expect(handoverBlockReason([{}, { handed_over_to: null }])).toBeNull();
  });

  it('Mahn-Engine überspringt nur die abgegebene Rechnung, nicht die übrigen des Kunden', () => {
    const txs = [
      { id: 'a', reference: 'zoho:invoice:zoho_eu_1:111' },
      { id: 'b', reference: 'zoho:invoice:zoho_eu_1:222' },
      { id: 'c', reference: null },
    ];
    expect(excludeHandedOver(txs, new Set(['111'])).map((t) => t.id)).toEqual(['b', 'c']);
    expect(excludeHandedOver(txs, new Set()).length).toBe(3);
  });

  it('liest die Rechnungs-ID aus der Finance-Referenz', () => {
    expect(zohoInvoiceIdFromReference('zoho:invoice:zoho_eu_1:59807700000793720')).toBe('59807700000793720');
    expect(zohoInvoiceIdFromReference('bank:123')).toBeNull();
  });

  it('ordnet Rechtsfall-Arten dem Rechnungsfeld zu', () => {
    expect(legalKindToHandover('inkasso')).toBe('inkasso');
    expect(legalKindToHandover('klage')).toBe('anwalt');
    expect(legalKindToHandover('insolvenz')).toBe('insolvenzverwalter');
  });
});
