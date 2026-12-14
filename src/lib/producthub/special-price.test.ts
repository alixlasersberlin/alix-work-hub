import { describe, expect, it } from 'vitest';
import { stripPrices } from '../../../supabase/functions/product-hub-api/prices';
import { PH_PRICE_COUNTRIES, readCountryPrice } from './countryPricing';

const row = (de: Record<string, unknown>) => ({ price_public: true, price_uvp: 4950, price_countries: { de: { public: true, currency: 'EUR', input_mode: 'net', vat_rate: 19, uvp: 4950, ...de } } });
const prices = (r: any, channel = 'de', noPrices = false): any => stripPrices(r, channel, noPrices);

describe('Sonderpreis auf Webseiten', () => {
  it('ersetzt die UVP inklusive alter Preisfelder und liefert Netto/Brutto', () => {
    const out = prices(row({ special_price: 3900 }));
    expect(out.prices.de.uvp).toBeNull();
    expect(out.price_uvp).toBeUndefined();
    expect(out.prices.de.display_price).toEqual({ net: 3900, gross: 4641 });
    expect(out.prices.de.price_label).toBe('Sonderpreis');
  });
  it('zeigt ohne Sonderpreis wieder die unveränderte UVP', () => {
    const out = prices(row({ special_price: null }));
    expect(out.prices.de.uvp).toEqual({ net: 4950, gross: 5890.5 });
    expect(out.prices.de.price_label).toBe('UVP');
  });
  it('umgeht weder Sichtbarkeit noch Kanalgrenzen noch preisfreie Abrufe', () => {
    expect(prices(row({ special_price: 3900, public: false })).prices).toEqual({});
    expect(prices(row({ special_price: 3900 }), 'at').prices).toEqual({});
    expect(prices(row({ special_price: 3900 }), 'de', true).prices).toEqual({});
  });
  it('rechnet Brutto-Sonderpreise korrekt in Netto um', () => {
    expect(prices(row({ special_price: 1190, input_mode: 'gross' })).prices.de.special_price).toEqual({ gross: 1190, net: 1000 });
  });
  it.each([0, -5, Infinity, '3900'])('aktiviert keinen ungültigen Sonderpreis %s', value => {
    expect(prices(row({ special_price: value })).prices.de.price_label).toBe('UVP');
    expect(readCountryPrice({ de: { special_price: value } }, PH_PRICE_COUNTRIES[0]).special_price).toBeNull();
  });
});