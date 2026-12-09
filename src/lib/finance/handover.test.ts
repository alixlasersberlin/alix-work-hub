import { describe, expect, it } from 'vitest';
import {
  excludeHandedOver, handoverBlockReason, isHandedOver, legalKindToHandover,
  splitByHandover, validateHandover, zohoInvoiceIdFromReference,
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

describe('Abgabe wirkt auf allen Mahnwegen je Rechnung', () => {
  const hits = [
    { id: 'inv-1', invoice_number: 'INV-1', legal_invoice_number: 'RE-1', handed_over_to: 'inkasso', handed_over_partner: 'Coface' },
    { id: 'inv-9', invoice_number: 'INV-9', handed_over_to: null },
  ];

  it('Rücklastschrift nur auf abgegebene Rechnung: keine Gebühr, keine Gerätesperre, keine Mahnung', () => {
    const r = splitByHandover([{ invoice_id: 'inv-1', invoice_number: 'INV-1' }], hits);
    expect(r.allHanded).toBe(true);
    expect(r.partner).toBe('Coface');
    expect(r.active).toEqual([]);
  });

  it('andere Rechnungen desselben Kunden bleiben mahnbar', () => {
    const r = splitByHandover([{ invoice_id: 'inv-1' }, { invoice_id: 'inv-2', invoice_number: 'INV-2' }], hits);
    expect(r.allHanded).toBe(false);
    expect(r.active).toEqual([{ invoice_id: 'inv-2', invoice_number: 'INV-2' }]);
    expect(r.handed).toHaveLength(1);
  });

  it('ohne Rechnungs-ID zählt die Rechnungsnummer (auch die rechtliche Nummer)', () => {
    expect(splitByHandover([{ invoice_number: 'RE-1' }], hits).allHanded).toBe(true);
    expect(splitByHandover([{ invoice_number: 'INV-9' }], hits).allHanded).toBe(false);
  });

  it('leeres Feld und fehlender Bezug sperren nichts', () => {
    expect(splitByHandover([], hits).allHanded).toBe(false);
    expect(splitByHandover([{ invoice_id: 'inv-9' }], hits).allHanded).toBe(false);
  });
});
