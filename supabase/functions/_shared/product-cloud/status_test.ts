import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { cloudStore } from './r2.ts';
import { buildMarketManifest } from './market.ts';
import { buildPointer, buildSnapshot, canonical, sha256Hex } from './snapshot.ts';
import { marketSyncStatus, pointerSecret } from './status.ts';

const id = '00000000-0000-4000-8000-000000000010', other = '00000000-0000-4000-8000-000000000011';
const now = '2026-12-24T12:00:00.000Z', from = '2026-12-24T00:00:00.000Z', nowMs = Date.parse(now);
const enc = new TextEncoder();
const price = { public: true, currency: 'EUR', vat_rate: 19, input_mode: 'net', vk_min_mode: 'fixed', vk_max_mode: 'fixed', vk_min_value: 100, vk_max_value: 100 };
const release = (product_id: string, over = {}) => ({ product_id, country_code: 'DE', status: 'granted', valid_from: from, valid_until: null, gate_open: true, price_public: false, price_verified: false, price_valid_from: null, price_valid_until: null, price_country: price, ...over });

function memory() {
  const files = new Map<string, Uint8Array>();
  const fetcher = (async (url: string, init: RequestInit) => {
    const key = decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
    if (init.method === 'PUT') { files.set(key, new Uint8Array(init.body as Uint8Array)); return new Response(null, { status: 200 }); }
    const f = files.get(key);
    return f ? new Response(f as BodyInit, { status: 200 }) : new Response(null, { status: 404 });
  }) as typeof fetch;
  return { files, store: cloudStore({ accessKeyId: 'a', secretAccessKey: 'b' }, 'live', fetcher) };
}
const io = { env: () => '', masterKey: 'synthetic-master', now: nowMs };

async function seed(m: ReturnType<typeof memory>, opts: { secret?: string; pinned?: boolean; health?: unknown } = {}) {
  const products = [{ id }, { id: other }];
  const manifest = buildMarketManifest([release(id, { price_public: true, price_verified: true, price_valid_from: from }), release(other), release('00000000-0000-4000-8000-000000000012', { status: 'blocked' })], [...products, { id: '00000000-0000-4000-8000-000000000012' }], now);
  const snapshot = buildSnapshot({ channel: 'commerce', locale: 'de', seq: 7, generatedAt: now, complete: true, offline: [], blocked: [], marketManifest: manifest,
    products: [{ alix_product_id: 'ALX-1', product: { name: 'Synthetisch', slug: 'synthetisch' } }] });
  const bytes = enc.encode(canonical(snapshot)), sha256 = await sha256Hex(bytes), path = m.store.paths.snapshot('commerce', 'de', 7, sha256);
  m.files.set(path, bytes);
  const secret = opts.secret ?? (await pointerSecret(io.env, io.masterKey)).secret;
  const pointer = await buildPointer(snapshot, sha256, path, now, 6, secret);
  m.files.set(m.store.paths.pointer('commerce', 'de'), enc.encode(JSON.stringify(opts.pinned ? { ...pointer, pinned: true } : pointer)));
  m.files.set(m.store.paths.health, enc.encode(JSON.stringify(opts.health ?? { version: 1, checked_at: now, healthy: true })));
  return { path, pointer };
}

Deno.test('status confirms a signed, hash-checked manifest and lists only granted DE releases', async () => {
  const m = memory(); await seed(m);
  const s = await marketSyncStatus(m.store, io);
  assertEquals([s.status, s.seq, s.previous_seq, s.hash_ok, s.signature_ok, s.contract_ok, s.manifest_ok], ['valid', 7, 6, true, true, true, true]);
  assertEquals(s.de, [{ id, price: true, uvp: false, beauty_excluded: false, valid_until: null }, { id: other, price: false, uvp: false, beauty_excluded: false, valid_until: null }]);
  assertEquals([s.with_uvp, s.beauty_excluded], [0, 0]);
  assertEquals([s.releases_de, s.with_price, s.products, s.provisional_signature, s.health.fresh], [2, 1, 1, true, true]);
  assertEquals(/evidence|net_minor|gross_minor|amount_minor|secret|"signature"|sha256=/.test(JSON.stringify(s)), false);
});
Deno.test('status reports nothing as current when no pointer exists', async () => {
  const s = await marketSyncStatus(memory().store, io);
  assertEquals([s.status, s.seq, s.de.length, s.health.fresh], ['missing', null, 0, false]);
});
Deno.test('status rejects a tampered snapshot and never lists its releases', async () => {
  const m = memory(); const { path } = await seed(m);
  m.files.set(path, enc.encode('{"contract":"x"}'));
  const s = await marketSyncStatus(m.store, io);
  assertEquals([s.status, s.hash_ok, s.de.length, s.releases_de], ['invalid', false, 0, 0]);
});
Deno.test('status rejects a pointer signed with another key or pointing outside its target', async () => {
  const m = memory(); await seed(m, { secret: 'foreign-key' });
  const s = await marketSyncStatus(m.store, io);
  assertEquals([s.status, s.signature_ok, s.hash_ok], ['invalid', false, true]);
  const n = memory(); const { pointer } = await seed(n);
  n.files.set(n.store.paths.pointer('commerce', 'de'), enc.encode(JSON.stringify({ ...pointer, path: 'media/x.json' })));
  assertEquals((await marketSyncStatus(n.store, io)).status, 'invalid');
});
Deno.test('status uses the configured channel key and marks stale or failed automatic runs', async () => {
  const env = (name: string) => (name === 'PRODUCT_CLOUD_SIGNING_KEY_COMMERCE' ? 'own-key' : '');
  const m = memory(); await seed(m, { secret: 'own-key', pinned: true, health: { version: 1, checked_at: '2026-12-24T11:00:00.000Z', healthy: true } });
  const s = await marketSyncStatus(m.store, { ...io, env });
  assertEquals([s.status, s.provisional_signature, s.pinned, s.health.healthy, s.health.fresh], ['valid', false, true, true, false]);
  assertEquals((await marketSyncStatus(m.store, io)).signature_ok, false);
});
