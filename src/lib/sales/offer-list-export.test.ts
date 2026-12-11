import { describe, expect, it } from 'vitest';
import { offerExportRows, offerHasNisv, selectedVisibleOffers } from './offer-list-export';
import { csvTable } from './lead-list-export';

const offer = (n: string, extra: any = {}) => ({ offerNumber: n, offerDate: '2026-12-11', customer: { company_name: 'Studio A', email: 'a@example.com' }, totals: { net: 10000, tax: 1900, gross: 11900 }, salesAdvisor: 'L. Scheidler', ...extra });

describe('offer list export', () => {
  it('marks an offer as NISV when a position names it in name, article number or description', () => {
    expect(offerHasNisv([{ name: 'Blue Ice' }, { name: 'NiSV Ausbildung' }])).toBe(true);
    expect(offerHasNisv([{ name: '', sku: 'NISVSET' }])).toBe(true);
    expect(offerHasNisv([{ name: '', description: 'Gutschein NISV Fachkunde' }])).toBe(true);
    expect(offerHasNisv([{ name: 'Blue Ice 3000W', description: 'Laser' }])).toBe(false);
    expect(offerHasNisv(undefined)).toBe(false);
  });

  it('exports phone, e-mail, position count, NISV flag, price and contained VAT', () => {
    const rows = offerExportRows([offer('ANG-1'), offer('ANG-2')], {
      'ANG-1': { phone: '+49 157 1', lines: [{ name: 'Gerät' }, { name: 'NISV Fachkunde Ausbildung' }] },
      'ANG-2': { phone: null, lines: [{ name: 'Gerät' }] },
    });
    expect(rows[0]).toEqual(['ANG-1', '11.12.2026', 'Studio A', 'a@example.com', '+49 157 1', 'L. Scheidler', '2', 'Ja', '11.900,00 €', '1.900,00 €']);
    expect(rows[1].slice(4, 8)).toEqual(['', 'L. Scheidler', '1', 'Nein']);
  });

  it('exports only marked offers that are in the current list', () => {
    const list = [offer('ANG-1'), offer('ANG-2')];
    expect(selectedVisibleOffers(list, new Set(['ANG-2', 'ANG-HIDDEN'])).map(o => o.offerNumber)).toEqual(['ANG-2']);
  });

  it('neutralises formula-like cells in the CSV', () => {
    expect(csvTable(['A'], [['=1+1']])).toContain(`"'=1+1"`);
  });
});
