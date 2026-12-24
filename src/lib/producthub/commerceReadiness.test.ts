import { describe, it, expect } from 'vitest';
import { buildCommerceRows, dePriceCheck, duplicateSkus, filterCommerceRows, summarizeCommerce, EMPTY_FILTERS, type CommerceData, type CommerceProduct } from './commerceReadiness';

const fixedDe = { currency: 'EUR', vat_rate: 19, public: true, input_mode: 'net', vk_min_mode: 'fixed', vk_min_value: 100, vk_max_mode: 'fixed', vk_max_value: 100 };
const product = (over: Partial<CommerceProduct> = {}): CommerceProduct => ({
  id: 'p1', name: 'Liege', sku: 'A-1', status: 'published', product_group: 'Liege',
  source_product_id: 'gid://shopify/Product/1', price_public: true, de_price: fixedDe, ...over,
});
const data = (over: Partial<CommerceData> = {}): CommerceData => ({
  products: [product()],
  channels: [{ product_id: 'p1', status: 'published', publish_state: 'published', hold: false }],
  compliance: [{ product_id: 'p1', approval_status: 'approved' }],
  variants: [], media: [], ...over,
});
const only = (d: CommerceData) => buildCommerceRows(d)[0];

describe('ALIX Commerce Freigabebereitschaft', () => {
  it('ist nur bereit bei Master veröffentlicht, Kanal veröffentlicht und ohne Hold', () => {
    const r = only(data());
    expect(r.ready).toBe(true);
    expect(r.salesMode).toBe('fixed_price');
  });
  it('sperrt bei aktivem Hold', () => {
    const r = only(data({ channels: [{ product_id: 'p1', status: 'published', publish_state: 'published', hold: true }] }));
    expect(r.ready).toBe(false);
    expect(r.salesMode).toBe('blocked');
    expect(r.blockers).toContain('Hold ist aktiv');
  });
  it('wertet einen unbestimmten Hold nicht als aufgehoben', () => {
    expect(only(data({ channels: [{ product_id: 'p1', status: 'published', publish_state: 'published', hold: null }] })).ready).toBe(false);
  });
  it('sperrt bei Master-Entwurf, unveröffentlichtem Kanal oder fehlendem Kanal-Eintrag', () => {
    expect(only(data({ products: [product({ status: 'draft' })] })).ready).toBe(false);
    expect(only(data({ channels: [{ product_id: 'p1', status: 'published', publish_state: 'draft', hold: false }] })).ready).toBe(false);
    expect(only(data({ channels: [{ product_id: 'p1', status: 'not_published', publish_state: 'published', hold: false }] })).ready).toBe(false);
    const none = only(data({ channels: [] }));
    expect(none.ready).toBe(false);
    expect(none.hold).toBeNull();
  });
  it('sperrt nicht wegen fehlender oder nicht genehmigter Compliance', () => {
    expect(only(data({ compliance: [] })).ready).toBe(true);
    expect(only(data({ compliance: [] })).blockers).toEqual([]);
    for (const s of ['not_checked', 'in_review', 'rejected', 'recheck_required', null]) {
      const r = only(data({ compliance: [{ product_id: 'p1', approval_status: s }] }));
      expect(r.ready).toBe(true);
      expect(r.blockers).toEqual([]);
      expect(r.complianceApproved).toBe(false);
    }
  });
});

describe('fester DE-Preis', () => {
  it('gilt nur mit öffentlichem Preis, EUR, MwSt.-Satz und eindeutigem festem VK', () => {
    expect(dePriceCheck(product()).fixedPriceEligible).toBe(true);
  });
  it.each([
    ['Produktpreis nicht öffentlich', { price_public: false }],
    ['DE nicht öffentlich', { de_price: { ...fixedDe, public: false } }],
    ['MwSt.-Satz fehlt', { de_price: { ...fixedDe, vat_rate: undefined } }],
    ['MwSt.-Satz als Text', { de_price: { ...fixedDe, vat_rate: '19' } }],
    ['andere Währung', { de_price: { ...fixedDe, currency: 'CHF' } }],
    ['Prozentmodus', { de_price: { ...fixedDe, vk_min_mode: 'percent', vk_min_value: 10 } }],
    ['abweichende VK-Werte', { de_price: { ...fixedDe, vk_max_value: 120 } }],
    ['VK 0', { de_price: { ...fixedDe, vk_min_value: 0, vk_max_value: 0 } }],
    ['kein DE-Preis', { de_price: null }],
  ])('%s → auf Anfrage, kein Kauf', (_name, over) => {
    const r = only(data({ products: [product(over as Partial<CommerceProduct>)] }));
    expect(r.price.fixedPriceEligible).toBe(false);
    expect(r.ready).toBe(true);
    expect(r.salesMode).toBe('on_request');
  });
  it('erkennt internen Entwurfspreis ohne MwSt. wie beim Shopify-Import', () => {
    const c = dePriceCheck(product({ price_public: false, de_price: { currency: 'EUR', input_mode: 'net', public: false, vk_min_mode: 'fixed', vk_min_value: 230.54, vk_max_mode: 'fixed', vk_max_value: 230.54 } }));
    expect(c.hasInternalPrice).toBe(true);
    expect(c.vatDocumented).toBe(false);
    expect(c.reasons).toEqual(['MwSt.-Satz fehlt', 'Preis nicht öffentlich freigegeben']);
  });
});

describe('doppelte Artikelnummern', () => {
  it('findet gleiche SKU über Produkte hinweg, ohne Groß-/Kleinschreibung und Leerzeichen', () => {
    const d = duplicateSkus([{ id: 'a', sku: 'X-1 ' }, { id: 'b', sku: 'x-1' }, { id: 'c', sku: 'Y' }, { id: 'd', sku: '' }, { id: 'e', sku: null }], []);
    expect([...d]).toEqual(['x-1']);
  });
  it('wertet die eigene Standardvariante nicht als Duplikat, zwei gleiche Varianten aber schon', () => {
    expect(duplicateSkus([{ id: 'a', sku: 'S' }], [{ product_id: 'a', sku: 'S' }]).size).toBe(0);
    expect(duplicateSkus([{ id: 'a', sku: 'S' }], [{ product_id: 'a', sku: 'V' }, { product_id: 'a', sku: 'V' }]).has('v')).toBe(true);
    expect(duplicateSkus([{ id: 'a', sku: 'S' }], [{ product_id: 'b', sku: 'S' }]).has('s')).toBe(true);
  });
});

describe('Filter und Kennzahlen', () => {
  const rows = buildCommerceRows({
    products: [
      product({ id: 'p1', sku: 'D' }),
      product({ id: 'p2', sku: 'd', status: 'draft', price_public: false, de_price: { currency: 'EUR', vk_min_mode: 'fixed', vk_min_value: 5, vk_max_mode: 'fixed', vk_max_value: 5 } }),
      product({ id: 'p3', sku: null, status: 'published', source_product_id: 'legacy-1', product_group: null, de_price: null, price_public: false }),
    ],
    channels: [
      { product_id: 'p1', status: 'published', publish_state: 'published', hold: false },
      { product_id: 'p2', status: 'not_published', publish_state: 'draft', hold: true },
    ],
    compliance: [{ product_id: 'p1', approval_status: 'approved' }, { product_id: 'p2', approval_status: 'in_review' }],
    variants: [],
    media: [{ product_id: 'p2', source_ref: 'gid://shopify/MediaImage/1' }, { product_id: 'p2', source_ref: null }],
  });
  const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterCommerceRows(rows, { ...EMPTY_FILTERS, ...f }).map(r => r.product.id);
  it('filtert nach Herkunft, Status, Hold, Compliance, Preis, MwSt., Bildern und SKU', () => {
    expect(ids({ quelle: 'shopify' })).toEqual(['p1', 'p2']);
    expect(ids({ quelle: 'bestand' })).toEqual(['p3']);
    expect(ids({ status: 'draft' })).toEqual(['p2']);
    expect(ids({ hold: 'ja' })).toEqual(['p2']);
    expect(ids({ hold: 'ohne' })).toEqual(['p3']);
    expect(ids({ compliance: 'fehlt' })).toEqual(['p3']);
    expect(ids({ compliance: 'in_review' })).toEqual(['p2']);
    expect(ids({ preis: 'nein' })).toEqual(['p3']);
    expect(ids({ mwst: 'fehlt' })).toEqual(['p2', 'p3']);
    expect(ids({ oeffentlich: 'ja' })).toEqual(['p1']);
    expect(ids({ bilder: 'ohne' })).toEqual(['p1', 'p3']);
    expect(ids({ bilder: 'ohne_original' })).toEqual(['p2']);
    expect(ids({ sku: 'doppelt' })).toEqual(['p1', 'p2']);
    expect(ids({ sku: 'fehlt' })).toEqual(['p3']);
    expect(ids({ bereit: 'ja' })).toEqual(['p1']);
  });
  it('zählt nur, was die Daten belegen', () => {
    expect(summarizeCommerce(rows)).toMatchObject({ total: 3, shopify: 2, bestand: 1, hold: 1, noChannel: 1, complianceApproved: 1, withPrice: 2, vatMissing: 2, duplicateSku: 2, ready: 1, fixedPrice: 1, onRequest: 0 });
  });
});
