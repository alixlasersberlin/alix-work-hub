import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  DOCUMENT_FIELDS, FORBIDDEN_KEYS, MEDIA_FIELDS, PRICE_FIELDS, PRODUCT_FIELDS, TRANSLATION_FIELDS,
  dropForbidden, forbiddenPaths, publicMedia, publicPrice, publicProduct,
} from './fields.ts';

const master = {
  id: 'uuid-1', alix_product_id: 'ALX-O2', name: 'Alix O2', internal_name: 'O2 intern', slug: 'alix-o2',
  notes: 'nur intern', created_by: 'user-1', active_de: true, active_dubai: false, hero_image_url: 'https://x/a.png',
  price_uvp: 16900, vk_min_mode: 'percent', vk_min_value: -30, vk_max_value: 0, updated_at: '2026-12-20T10:00:00Z',
  price_countries: {
    de: { public: true, currency: 'EUR', vat_rate: 19, input_mode: 'net', uvp: 10000, vk_min_mode: 'percent', vk_min_value: -30, vk_max_value: 12000 },
    dubai: { public: false, currency: 'AED', vat_rate: 5, uvp: 50000 },
  },
};

Deno.test('keine Positivliste enthält einen verbotenen Schlüssel', () => {
  for (const f of [...PRODUCT_FIELDS, ...TRANSLATION_FIELDS, ...MEDIA_FIELDS, ...DOCUMENT_FIELDS, ...PRICE_FIELDS])
    assertEquals(FORBIDDEN_KEYS.has(f), false, f);
});

Deno.test('Gerät: nur öffentliche Felder, keine internen Angaben und keine Schalter anderer Kanäle', () => {
  const out = publicProduct(master, 'de') as Record<string, unknown>;
  assertEquals(out.name, 'Alix O2');
  assertEquals(out.alix_product_id, 'ALX-O2');
  for (const k of ['id', 'internal_name', 'notes', 'created_by', 'active_de', 'active_dubai', 'price_uvp', 'vk_min_value', 'price_countries'])
    assertEquals(k in out, false, k);
  assertEquals(forbiddenPaths(out), []);
});

Deno.test('Preis: nur bei freigegebenem Land, ohne interne Verkaufsgrenzen', () => {
  const de = publicPrice(master.price_countries, 'de')!;
  assertEquals(de.uvp, { net: 10000, gross: 11900 });
  assertEquals(de.price_label, 'UVP');
  assertEquals(Object.keys(de).sort(), [...PRICE_FIELDS].sort());
  assertEquals(publicPrice(master.price_countries, 'dubai'), null); // Land nicht freigegeben
  assertEquals(publicProduct(master, 'dubai').price_public, false);
});

Deno.test('Sonderpreis ersetzt die UVP', () => {
  const p = publicPrice({ de: { public: true, currency: 'EUR', vat_rate: 19, input_mode: 'gross', uvp: 11900, special_price: 9520 } }, 'com')!;
  assertEquals(p.uvp, null);
  assertEquals(p.special_price, { gross: 9520, net: 8000 });
  assertEquals(p.price_label, 'Sonderpreis');
});

Deno.test('Beauty und Commerce erhalten nie einen Preis; fehlender Betrag ergibt keinen Preis', () => {
  const all = { de: { public: true, uvp: 100 }, beautyco: { public: true, uvp: 100 } };
  assertEquals(publicPrice(all, 'beautyco'), null);
  assertEquals(publicPrice(all, 'commerce'), null);
  assertEquals(publicPrice({ de: { public: true, uvp: 0 } }, 'de'), null);
  assertEquals(publicPrice(null, 'de'), null);
});

Deno.test('Medien: keine Speicherpfade oder Herkunftsangaben', () => {
  assertEquals(publicMedia({ id: 'm1', product_id: 'p1', storage_path: 'images/p1/a.png', source_ref: 'shopify', alt_text: 'Gerät', is_primary: true }),
    { alt_text: 'Gerät', is_primary: true });
});

Deno.test('Prüfung findet verbotene Schlüssel auf jeder Ebene', () => {
  assertEquals(forbiddenPaths({ products: [{ name: 'A', price: { uvp: 1, vk_min: 2 } }, { notes: 'x' }] }),
    ['$.products[0].price.vk_min', '$.products[1].notes']);
  assertEquals(forbiddenPaths({ products: [{ name: 'A', price: null }] }), []);
});

Deno.test('verschachtelte Angaben: Redaktionsnotizen und Importherkunft werden entfernt, öffentliche Inhalte bleiben', () => {
  const out = publicProduct({ ...master, smart_ki: { features: ['Fernwartung'], notes: 'nicht bewerben' },
    tech_specs: { Leistung: '2000 W', source_hash: 'abc', source_project: 'x', Details: [{ Wert: 1, created_by: 'u' }] } }, 'de') as Record<string, any>;
  assertEquals(out.smart_ki, { features: ['Fernwartung'] });
  assertEquals(out.tech_specs, { Leistung: '2000 W', Details: [{ Wert: 1 }] });
  assertEquals(forbiddenPaths(out), []);
  assertEquals(dropForbidden(['a', { notes: 'x', b: 1 }]), ['a', { b: 1 }]);
});
