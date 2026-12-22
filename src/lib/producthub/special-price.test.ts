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

describe('Preisfreigabe je Webseite', () => {
  const beauty = { price_public: false, price_uvp: 13900, price_countries: {
    de: { public: false, currency: 'EUR', input_mode: 'net', vat_rate: 19, uvp: 13900 },
    beautyco: { public: true, currency: 'EUR', input_mode: 'net', vat_rate: 19, uvp: 10900 } } };
  it('schaltet Beauty-Preise trotz gespeicherter Länderfreigabe ab', () => {
    const out = prices(beauty, 'beautyco');
    expect(out.price_public).toBe(false);
    expect(out.prices).toEqual({});
    expect(out.price_uvp).toBeUndefined();
  });
  it('entfernt auch bei allgemeiner Freigabe alle Beauty-Preisfelder', () => {
    const input = { ...beauty, price_public: true, vk_min_value: 9500, promo_name: 'Aktion' };
    const out = prices(input, 'beautyco');
    expect(out.price_public).toBe(false);
    expect(out.prices).toEqual({});
    expect(out.price_countries).toBeUndefined();
    expect(out.price_uvp).toBeUndefined();
    expect(out.vk_min_value).toBeUndefined();
    expect(out.promo_name).toBeUndefined();
    expect(input.price_countries.beautyco.uvp).toBe(10900);
  });
  it('unterdrückt Beauty auch im kanalübergreifenden Abruf, nicht Deutschland', () => {
    const out = stripPrices({ ...row({}), price_countries: { ...row({}).price_countries, ...beauty.price_countries, de: row({}).price_countries.de } });
    expect((out as any).prices.beautyco).toBeUndefined();
    expect((out as any).prices.de.display_price.net).toBe(4950);
  });
  it('kennzeichnet preisfreie Beauty-Abrufe ausdrücklich als nicht freigegeben', () => {
    const out = prices(beauty, 'beautyco', true);
    expect(out.price_public).toBe(false);
    expect(out.prices).toEqual({});
  });
  it('gibt Deutschland dadurch nicht frei', () => {
    const out = prices(beauty, 'de');
    expect(out.price_public).toBe(false);
    expect(out.prices).toEqual({});
    expect(out.price_uvp).toBeUndefined();
  });
  it('bleibt ohne Beauty-Freigabe geschlossen', () => {
    const out = prices({ ...beauty, price_countries: { ...beauty.price_countries, beautyco: { ...beauty.price_countries.beautyco, public: false } } }, 'beautyco');
    expect(out.price_public).toBe(false);
    expect(out.prices).toEqual({});
  });
  it('gibt interne Verkaufsgrenzen und den Aktionsnamen nie aus, auch bei freigegebenem Preis', () => {
    const input = {
      price_public: true, price_uvp: 10000, vk_min_mode: 'percent', vk_min_value: -30, vk_max_mode: 'fixed', vk_max_value: 9000, promo_name: 'Aktion',
      price_countries: { de: { public: true, currency: 'EUR', vat_rate: 19, input_mode: 'net', uvp: 10000, vk_min_mode: 'percent', vk_min_value: -30, vk_max_mode: 'fixed', vk_max_value: 9000, promo_active: true, promo_name: 'Aktion' } },
    };
    const out: any = stripPrices(input, 'de');
    expect(out.prices.de.display_price.net).toBe(10000);
    expect(JSON.stringify(out)).not.toMatch(/vk_m|promo_name|7000|9000/);
  });
});
