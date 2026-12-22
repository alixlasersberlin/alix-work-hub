import { assertEquals, assertRejects, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildPointer, buildSnapshot, canonical, contentHash, type Entry, type Note, rejectReasons, shadowPaths } from './snapshot.ts';
import { assertShadowKey, shadowStore, signR2 } from './r2.ts';

const dev = (n: number): Entry => ({ alix_product_id: `ALX-${String(n).padStart(2, '0')}`, product: { name: `Gerät ${n}`, slug: `geraet-${n}` }, media: [] });
const note = (n: number, reason = 'switched_off'): Note => ({ alix_product_id: dev(n).alix_product_id, slug: `geraet-${n}`, product_version: 'v1', reason });
const snap = (seq: number, online: number[], offline: Note[] = [], blocked: Note[] = [], complete = true) =>
  buildSnapshot({ channel: 'de', locale: 'de', seq, generatedAt: '2026-12-22T03:00:00Z', complete, products: online.map(dev), offline, blocked });
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

Deno.test('leerer oder unvollständig gelesener Export wird nie geschrieben', () => {
  const prev = snap(1, range(15));
  assertEquals(rejectReasons(snap(2, []), prev).includes('empty_snapshot'), true);
  assertEquals(rejectReasons(snap(2, range(15), [], [], false), prev), ['incomplete_read']);
});

Deno.test('ein fehlendes Gerät ohne Vermerk blockiert den Snapshot (Fehlen ist nie Löschen)', () => {
  assertEquals(rejectReasons(snap(2, range(14)), snap(1, range(15))), ['missing_without_note:1']);
  assertEquals(rejectReasons(snap(2, range(14), [note(15)]), snap(1, range(15))), []);
});

Deno.test('Massenabschaltung über 20 % bzw. über 5 Geräte nur mit Super-Admin-Bestätigung', () => {
  const prev = snap(1, range(15));
  const three = snap(2, range(12), [note(13), note(14), note(15)]); // 3 von 15 = 20 % → noch zulässig
  assertEquals(rejectReasons(three, prev), []);
  const four = snap(2, range(11), [note(12), note(13), note(14), note(15)]); // 26,7 %
  assertEquals(rejectReasons(four, prev), ['mass_switch_off_needs_super_admin:4']);
  assertEquals(rejectReasons(four, prev, { massOffConfirmed: true }), []);
  const big = snap(1, range(100));
  const six = snap(2, range(94), [95, 96, 97, 98, 99, 100].map((n) => note(n))); // 6 % aber mehr als 5 Geräte
  assertEquals(rejectReasons(six, big), ['mass_switch_off_needs_super_admin:6']);
});

Deno.test('Sperrvermerke haben Vorrang und brauchen keine Mengenbestätigung', () => {
  const blocked = range(6).map((n) => note(n + 9, 'regulatory_hold'));
  assertEquals(rejectReasons(snap(2, range(9), [], blocked), snap(1, range(15))), []);
});

Deno.test('verbotene Schlüssel, fehlende Pflichtfelder, Dubletten und alte Laufnummern werden abgelehnt', () => {
  const leak = snap(2, [1]); (leak.products[0].product as Record<string, unknown>).vk_min = 1;
  assertEquals(rejectReasons(leak, null), ['forbidden_key:$.products[0].product.vk_min']);
  const nameless = snap(2, [1]); nameless.products[0].product.name = ' ';
  assertEquals(rejectReasons(nameless, null), ['missing_field:ALX-01']);
  assertEquals(rejectReasons(snap(2, [1, 1]), null), ['duplicate_product:ALX-01']);
  assertEquals(rejectReasons(snap(1, [1]), snap(1, [1])), ['seq_not_increasing']);
});

Deno.test('gleicher Inhalt ergibt denselben Hash, unabhängig von Reihenfolge, Laufnummer und Zeit', async () => {
  assertEquals(canonical({ b: 1, a: [{ d: 2, c: 3 }] }), '{"a":[{"c":3,"d":2}],"b":1}');
  assertEquals(await contentHash(snap(1, [1, 2, 3])), await contentHash(snap(7, [3, 1, 2])));
  assertEquals(await contentHash(snap(1, [1, 2])) === await contentHash(snap(1, [1, 2, 3])), false);
});

Deno.test('Zeiger ist signiert und ändert sich mit dem Schlüssel', async () => {
  const s = snap(4, [1]);
  const p = await buildPointer(s, 'ab'.repeat(32), shadowPaths.snapshot('de', 'de', 4, 'ab'.repeat(32)), '2026-12-22T03:00:04Z', 3, 'k1');
  assertEquals(p.path, 'shadow/snapshots/de/de/4-abababababababab.json');
  assertEquals(p.previous_seq, 3);
  assertEquals(/^sha256=[0-9a-f]{64}$/.test(p.signature), true);
  const other = await buildPointer(s, 'ab'.repeat(32), p.path, '2026-12-22T03:00:04Z', 3, 'k2');
  assertEquals(p.signature === other.signature, false);
});

Deno.test('Speicherzugriff ist auf den Schattenbereich beschränkt', async () => {
  for (const key of ['media/a.png', 'current/de/de.json', 'snapshots/de/de/1.json', 'shadow/../current/de/de.json', '/shadow/a', 'shadow//a'])
    assertThrows(() => assertShadowKey(key), Error, 'r2_key_outside_shadow');
  assertEquals(assertShadowKey(shadowPaths.media('ab'.repeat(32), 'PNG')), `shadow/media/${'ab'.repeat(32)}.png`);
  let calls = 0;
  const store = shadowStore({ accessKeyId: 'id', secretAccessKey: 'secret' }, (() => { calls++; return Promise.resolve(new Response(null, { status: 200 })); }) as typeof fetch);
  await assertRejects(() => store.writeOnce('media/a.png', new Uint8Array([1]), 'image/png'), Error, 'r2_key_outside_shadow');
  await assertRejects(() => store.writePointer('shadow/media/a.json', '{}'), Error, 'r2_not_a_shadow_pointer');
  assertEquals(calls, 0);
});

Deno.test('unveränderliche Dateien werden nie überschrieben', async () => {
  const seen: Record<string, string>[] = [];
  const fake = (status: number) => ((_u: string, init: RequestInit) => { seen.push(init.headers as Record<string, string>); return Promise.resolve(new Response(null, { status })); }) as unknown as typeof fetch;
  const cred = { accessKeyId: 'id', secretAccessKey: 'secret' };
  assertEquals(await shadowStore(cred, fake(200)).writeOnce('shadow/media/a.png', new Uint8Array([1]), 'image/png'), 'created');
  assertEquals(await shadowStore(cred, fake(412)).writeOnce('shadow/media/a.png', new Uint8Array([1]), 'image/png'), 'kept');
  assertEquals(seen[0]['if-none-match'], '*');
  await assertRejects(() => shadowStore(cred, fake(403)).writeOnce('shadow/media/a.png', new Uint8Array([1]), 'image/png'), Error, 'r2_put_failed:403');
});

Deno.test('Signatur ist für gleiche Eingaben stabil und enthält den Schlüssel nicht', async () => {
  const at = new Date('2026-12-22T03:00:00Z'), cred = { accessKeyId: 'AKID', secretAccessKey: 'geheim' };
  const a = await signR2('HEAD', 'shadow/current/de/de.json', new Uint8Array(), cred, at);
  const b = await signR2('HEAD', 'shadow/current/de/de.json', new Uint8Array(), cred, at);
  assertEquals(a, b);
  assertEquals(a.url, 'https://4b2fae4703684816cad89b386a0187d9.r2.cloudflarestorage.com/alix-product-cloud/shadow/current/de/de.json');
  assertEquals(a.headers.authorization.includes('geheim'), false);
  assertEquals(a.headers.authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKID/20261222/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature='), true);
});
