import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { forbiddenPaths } from './fields.ts';
import { buildEntry, galleryFor, imageExt, localize, mediaSource, offlineNote, onlineIn, usableTranslation } from './shadow.ts';

const P = 'https://xmrmkgfgpoundfwhnxfs.supabase.co';
const base = { id: 'u1', alix_product_id: 'ALX-O2', name: 'Alix O2', slug: 'alix-o2', status: 'published', updated_at: '2026-12-20T10:00:00Z',
  active_de: true, active_com: false, active_dubai: false, notes: 'intern', vk_min_value: -30,
  short_description: 'kurz', hero_image_url: 'https://cdn.shopify.com/s/a.png?v=1',
  price_countries: { de: { public: true, currency: 'EUR', vat_rate: 19, input_mode: 'net', uvp: 10000, vk_min_value: -30, promo_name: 'x' } } };
const on = { status: 'published', publish_state: 'published', hold: false };

Deno.test('Sichtbarkeit je Kanal folgt der heutigen Live-Ausgabe', () => {
  assertEquals(onlineIn('de', base, null, true), true);
  assertEquals(onlineIn('com', base, null, true), false);
  assertEquals(onlineIn('de', { ...base, status: 'draft' }, null, true), false);
  assertEquals(onlineIn('beautyco', base, { status: 'published' }, true), true);
  assertEquals(onlineIn('beautyco', base, { status: 'inactive' }, true), false);
  assertEquals(onlineIn('beautyco', base, null, true), false);
  assertEquals(onlineIn('beautyco', base, { status: 'published' }, false), false);
});

Deno.test('Commerce: allein der Schalter entscheidet, auch bei Entwurfsgeräten', () => {
  assertEquals(onlineIn('commerce', { ...base, status: 'draft' }, on, true), true);
  assertEquals(onlineIn('commerce', base, { ...on, hold: true }, true), false);
  assertEquals(onlineIn('commerce', base, { ...on, publish_state: 'draft' }, true), false);
  assertEquals(onlineIn('commerce', base, null, true), false);
});

Deno.test('Abschaltvermerk unterscheidet abgeschaltet und nicht freigegeben', () => {
  assertEquals(offlineNote(base).reason, 'switched_off');
  assertEquals(offlineNote({ ...base, status: 'draft' }).reason, 'not_released');
});

Deno.test('Sprachfassung: nur freigegebene, sonst deutscher Rückfall mit benannten Feldern', () => {
  assertEquals(usableTranslation({ status: 'ai_draft' }), false);
  assertEquals(usableTranslation({ status: 'outdated', approved_at: null }), false);
  assertEquals(usableTranslation({ status: 'outdated', approved_at: 'x' }), true);
  const p = { name: 'Alix O2', short_description: 'kurz' };
  assertEquals(localize(p, null, 'de').locale_status, 'master');
  assertEquals(localize(p, null, 'en'), { product: p, locale_status: 'fallback', fallback_fields: ['name', 'short_description'], localized_slug: null });
  const en = localize(p, { status: 'approved', name: 'Alix O2 EN', slug: 'alix-o2-en', source_hash: 'h', approved_by: 'u' }, 'en');
  assertEquals(en.product.name, 'Alix O2 EN');
  assertEquals(en.product.short_description, 'kurz');
  assertEquals(en.fallback_fields, ['short_description']);
  assertEquals(en.locale_status, 'partial');
  assertEquals(en.localized_slug, 'alix-o2-en');
  assertEquals(forbiddenPaths(en), []);
});

Deno.test('Bildquellen: nur bekannte Adressen und der eigene private Speicher', () => {
  assertEquals(mediaSource('https://cdn.shopify.com/s/a.png?v=1#x', null, P)?.identity, 'https://cdn.shopify.com/s/a.png?v=1');
  assertEquals(mediaSource('https://evil.example/a.png', null, P), null);
  assertEquals(mediaSource('http://cdn.shopify.com/a.png', null, P), null);
  assertEquals(mediaSource('https://169.254.169.254/latest', null, P), null);
  assertEquals(mediaSource('https://cdn.shopify.com:8443/a.png', null, P), null);
  const signed = mediaSource(`${P}/storage/v1/object/sign/product-hub-docs/images/u1/a.png?token=abc`, null, P);
  assertEquals(signed, { kind: 'storage', path: 'images/u1/a.png', identity: 'storage:product-hub-docs/images/u1/a.png' });
  assertEquals(mediaSource(`${P}/storage/v1/object/sign/other-bucket/a.png?token=abc`, null, P), null);
  assertEquals(mediaSource('x', 'images/u1/../../secret.png', P), null);
  assertEquals(mediaSource('x', 'images/u1/b.png', P)?.kind, 'storage');
});

Deno.test('Dateityp: nur Rasterbilder, kein SVG und kein HTML', () => {
  assertEquals(imageExt('image/jpeg; charset=x'), { ext: 'jpg', contentType: 'image/jpeg' });
  assertEquals(imageExt('image/svg+xml', 'a.svg'), null);
  assertEquals(imageExt('text/html', 'a.png'), null);
  assertEquals(imageExt('application/octet-stream', 'images/a.PNG'), { ext: 'png', contentType: 'image/png' });
  assertEquals(imageExt(null, 'a.pdf'), null);
});

Deno.test('Commerce erhält nur das Hauptbild, andere Kanäle ihre Galerie', () => {
  const media = [{ media_type: 'image', channels: [] }, { media_type: 'image', channels: ['com'] }, { media_type: 'video', channels: [] }];
  assertEquals(galleryFor('commerce', media).length, 0);
  assertEquals(galleryFor('de', media).length, 1);
  assertEquals(galleryFor('com', media).length, 2);
});

Deno.test('Eintrag: keine internen Angaben, keine Quelladresse privater Bilder, fehlende Bilder werden gezählt', async () => {
  const copy = { sha256: 'a'.repeat(64), path: 'shadow/media/aa.png', bytes: 10, content_type: 'image/png' };
  const copies = new Map([['https://cdn.shopify.com/s/a.png?v=1', copy]]);
  const media = [
    { id: 'm1', product_id: 'u1', url: 'https://cdn.shopify.com/s/a.png?v=1', storage_path: null, media_type: 'image', kind: 'image', channels: [], alt_text: 'Alt', is_primary: true, sort_order: 0, source_ref: 'x', created_by: 'u' },
    { id: 'm2', product_id: 'u1', url: `${P}/storage/v1/object/sign/product-hub-docs/images/u1/b.png?token=t`, storage_path: 'images/u1/b.png', media_type: 'image', kind: 'product', channels: [], sort_order: 1 },
  ];
  const documents = [{ product_id: 'u1', title: 'Datenblatt', doc_type: 'datasheet', language: 'de', version: '1', url: 'https://alix-lasers.de/x', storage_path: 'p', channels: [] }];
  const a = await buildEntry({ channel: 'de', locale: 'de', product: base, translation: null, media, documents, copies, projectUrl: P });
  assertEquals(forbiddenPaths(a.entry), []);
  assertEquals(a.entry.media, [{ ...copy, kind: 'image', media_type: 'image', alt_text: 'Alt', sort_order: 0, is_primary: true }]);
  assertEquals(a.mediaMissing, 1);
  assertEquals(a.heroMissing, false);
  assertEquals(JSON.stringify(a.entry).includes('token='), false);
  assertEquals((a.entry.price as any).uvp, { net: 10000, gross: 11900 });
  assertEquals(a.entry.documents, [{ title: 'Datenblatt', doc_type: 'datasheet', language: 'de', version: '1', url: 'https://alix-lasers.de/x' }]);
  const b = await buildEntry({ channel: 'de', locale: 'de', product: base, translation: null, media, documents, copies, projectUrl: P });
  assertEquals(a.entry.content_sha256, b.entry.content_sha256);
  const priv = await buildEntry({ channel: 'de', locale: 'de', translation: null, media: [], documents: [], copies, projectUrl: P,
    product: { ...base, hero_image_url: `${P}/storage/v1/object/sign/product-hub-docs/images/u1/h.png?token=geheim` } });
  assertEquals((priv.entry.product as any).hero_image_url, null);
  assertEquals(JSON.stringify(priv.entry).includes('geheim'), false);
  assertEquals(priv.heroMissing, true);
  const c = await buildEntry({ channel: 'commerce', locale: 'de', product: base, translation: null, media, documents, copies: new Map(), projectUrl: P });
  assertEquals(c.entry.price, null);
  assertEquals(c.heroMissing, true);
  assertEquals(c.entry.media, []);
  // Gerätenummer nur im Commerce-Stand; kein verbotener Schlüssel entsteht.
  assertEquals(c.entry.commerce_hub_id, base.id);
  assertEquals('commerce_hub_id' in a.entry, false);
  assertEquals(forbiddenPaths(c.entry), []);
});
