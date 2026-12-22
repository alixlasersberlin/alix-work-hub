// ALIX Product Cloud – Stufe 3: die zehn Ausfalltests.
// Echter Ablauf (runShadow) gegen einen Speicher im Arbeitsspeicher mit dem Verhalten von R2 und eingespielten Störungen.
// Erwartung in jedem Fall: der letzte gültige Stand bleibt lesbar, nichts Gültiges wird überschrieben.
import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { shadowStore } from './r2.ts';
import { type MasterData, rollbackShadow, runShadow, type ShadowIo } from './run.ts';
import { rejectReasons, sha256Hex, type Snapshot } from './snapshot.ts';

const P = 'https://xmrmkgfgpoundfwhnxfs.supabase.co';
const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const dec = new TextDecoder();
type Fault = (method: string, key: string) => Response | undefined;

function memory() {
  const files = new Map<string, Uint8Array>();
  const state: { fault?: Fault; tamper?: (key: string) => boolean } = {};
  const fetcher = (async (url: string, init: RequestInit) => {
    const key = decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
    const broken = state.fault?.(init.method ?? 'GET', key);
    if (broken) return broken;
    const h = init.headers as Record<string, string>;
    if (init.method === 'PUT') {
      if (h['if-none-match'] === '*' && files.has(key)) return new Response(null, { status: 412 });
      files.set(key, new Uint8Array(init.body as Uint8Array));
      return new Response(null, { status: 200 });
    }
    const f = files.get(key);
    if (!f) return new Response(null, { status: 404 });
    if (init.method === 'HEAD') return new Response(null, { status: 200 });
    return new Response((state.tamper?.(key) ? new Uint8Array([...f, 32]) : f) as BodyInit, { status: 200 });
  }) as typeof fetch;
  return { files, state, store: shadowStore({ accessKeyId: 'a', secretAccessKey: 'b' }, fetcher) };
}
type Mem = ReturnType<typeof memory>;
const product = (n: number, extra = {}) => ({ id: `u${String(n).padStart(2, '0')}`, alix_product_id: `ALX-${String(n).padStart(2, '0')}`,
  name: `Gerät ${n}`, slug: `geraet-${n}`, status: 'published', updated_at: '2026-12-20T10:00:00Z', active_de: true, active_com: true,
  active_dubai: false, hero_image_url: `https://cdn.shopify.com/s/${n}.png`, price_countries: {}, ...extra });
const data = (change: (products: ReturnType<typeof product>[]) => void = () => {}): MasterData => {
  const products = Array.from({ length: 10 }, (_, i) => product(i + 1));
  change(products);
  return { products, links: [], channels: [], translations: [], media: [], documents: [] };
};
const io = (m: Mem, imagesDown = false): ShadowIo => ({
  store: m.store, projectUrl: P, masterKey: 'k', env: () => 'channel-key',
  fetcher: (async () => imagesDown ? new Response('x', { status: 503 }) : new Response(png, { headers: { 'content-type': 'image/png' } })) as typeof fetch,
  readPrivate: async () => imagesDown ? null : { bytes: new Uint8Array([9, 9, 9]), type: 'image/png' },
});
const opts = { mode: 'run' as const, limit: 80, budgetMs: 60_000 };
const POINTER = 'shadow/current/de/de.json';
const de = (out: any) => out.targets.find((t: any) => t.channel === 'de' && t.locale === 'de');
const pointer = (m: Mem) => JSON.parse(dec.decode(m.files.get(POINTER)!));
/** Was eine Webseite sähe: Zeiger lesen, Datei holen, Prüfsumme vergleichen. */
async function visible(m: Mem): Promise<Snapshot> {
  const p = pointer(m), file = m.files.get(p.path)!;
  assertEquals(await sha256Hex(file), p.sha256);
  return JSON.parse(dec.decode(file));
}
/** Alle Stände und Zeiger (ohne Laufberichte) – zum Nachweis, dass nichts überschrieben wurde. */
const frozen = (m: Mem, only = '') => JSON.stringify([...m.files.entries()].filter(([k]) => !k.startsWith('shadow/runs/') && k.includes(only)).sort(([a], [b]) => a.localeCompare(b))
  .map(([k, v]) => [k, Array.from(v)]));
async function baseline() {
  const m = memory();
  const first = de(await runShadow(data(), io(m), opts));
  assertEquals([first.status, first.seq, first.online], ['written', 1, 10]);
  return { m, first, before: frozen(m) };
}
const renamed = () => data((p) => { p[0] = product(1, { name: 'Neuer Name' }); });

Deno.test('1 Datenbank nicht erreichbar: Lauf bricht vor dem ersten Schreiben ab, Stand bleibt', async () => {
  const { m, before } = await baseline();
  await assertRejects(() => runShadow({ ...data(), products: [] }, io(m), opts), Error, 'read_failed');
  assertEquals(frozen(m), before);
  assertEquals((await visible(m)).products.length, 10);
});

Deno.test('2 Leere Antwort: Export ohne ein einziges aktives Gerät wird abgelehnt, Stand bleibt', async () => {
  const base = await baseline(), m = base.m;
  const out = de(await runShadow(data((p) => p.forEach((x) => { x.status = 'draft'; })), io(m), opts));
  assertEquals([out.status, out.reasons], ['rejected', ['mass_switch_off_needs_super_admin:10']]);
  assertEquals(frozen(m, '/de/de'), frozen(base.m, '/de/de'));
  assertEquals((await visible(m)).products.length, 10);
});

Deno.test('3 Abbruch mitten im Schreiben: alter Zeiger gilt weiter, der nächste Lauf holt sauber nach', async () => {
  const { m } = await baseline();
  const old = dec.decode(m.files.get(POINTER)!);
  m.state.fault = (method, key) => method === 'PUT' && key === POINTER ? new Response(null, { status: 500 }) : undefined;
  const out = de(await runShadow(renamed(), io(m), opts));
  assertEquals([out.status, out.reasons], ['failed', ['r2_pointer_failed:500']]);
  assertEquals(dec.decode(m.files.get(POINTER)!), old);
  assertEquals((await visible(m)).products[0].product.name, 'Gerät 1');
  m.state.fault = undefined;
  const again = de(await runShadow(renamed(), io(m), opts));
  assertEquals([again.status, again.seq], ['written', 2]);
  assertEquals((await visible(m)).products[0].product.name, 'Neuer Name');
  assertEquals(pointer(m).path, again.path); // die Datei des abgebrochenen Versuchs bleibt unreferenziert liegen
});

Deno.test('4 Falscher Hash: beschädigte neue oder alte Datei – der Zeiger wird nicht umgesetzt', async () => {
  const { m } = await baseline();
  const old = dec.decode(m.files.get(POINTER)!);
  m.state.tamper = (key) => key.startsWith('shadow/snapshots/de/de/2-');
  const out = de(await runShadow(renamed(), io(m), opts));
  assertEquals([out.status, out.reasons], ['failed', ['readback_mismatch']]);
  assertEquals(dec.decode(m.files.get(POINTER)!), old);
  m.state.tamper = (key) => key.startsWith('shadow/snapshots/de/de/1-');
  const base = de(await runShadow(renamed(), io(m), opts));
  assertEquals([base.status, base.reasons], ['failed', ['previous_snapshot_unreadable']]);
  assertEquals(dec.decode(m.files.get(POINTER)!), old);
});

Deno.test('5 Speicher nicht erreichbar: Lauf scheitert, nichts wird verändert', async () => {
  const { m, before } = await baseline();
  m.state.fault = () => new Response(null, { status: 503 });
  await assertRejects(() => runShadow(renamed(), io(m), opts), Error, 'r2_');
  m.state.fault = undefined;
  assertEquals(frozen(m), before);
});

Deno.test('6 Bildquelle fällt aus: Gerät mit neuem Bild behält seinen bisherigen Eintrag, übrige Geräte unberührt', async () => {
  const { m, before } = await baseline();
  const changed = data((p) => { p[0] = product(1, { name: 'Neuer Name', hero_image_url: 'https://cdn.shopify.com/s/neu.png' }); });
  const out = de(await runShadow(changed, io(m, true), opts));
  assertEquals([out.status, out.hero_kept], ['unchanged', ['ALX-01']]);
  assertEquals(frozen(m), before);
  assertEquals((await visible(m)).products.length, 10);
});

Deno.test('7 Doppelte oder veraltete Version: kein neuer Stand, vorhandene Datei bleibt, ältere Laufnummer wird abgelehnt', async () => {
  const { m, first, before } = await baseline();
  const again = de(await runShadow(data(), io(m), opts));
  assertEquals([again.status, again.seq], ['unchanged', 1]);
  assertEquals(frozen(m), before);
  assertEquals(await m.store.writeOnce(first.path, new Uint8Array([1, 2, 3]), 'application/json'), 'kept');
  assertEquals(frozen(m), before);
  const current = await visible(m);
  assertEquals(rejectReasons({ ...current }, current), ['seq_not_increasing']);
});

Deno.test('8 Massenabschaltung: 2 von 10 zulässig, 3 von 10 nur mit Bestätigung eines Super Admins', async () => {
  const ok = await baseline();
  const two = de(await runShadow(data((p) => { p[8].status = 'draft'; p[9].status = 'draft'; }), io(ok.m), opts));
  assertEquals([two.status, two.online, two.offline], ['written', 8, 2]);
  const { m } = await baseline(), old = frozen(m, '/de/de');
  const three = de(await runShadow(data((p) => { p[7].status = 'draft'; p[8].status = 'draft'; p[9].status = 'draft'; }), io(m), opts));
  assertEquals([three.status, three.reasons], ['rejected', ['mass_switch_off_needs_super_admin:3']]);
  assertEquals(frozen(m, '/de/de'), old);
});

Deno.test('9 Sperre während einer Störung: Abschaltung wirkt trotz Bildausfall; Sperrvermerke zählen nicht zur Schwelle', async () => {
  const { m } = await baseline();
  const changed = data((p) => { p[0] = product(1, { hero_image_url: 'https://cdn.shopify.com/s/neu.png' }); p[9].status = 'draft'; });
  const out = de(await runShadow(changed, io(m, true), opts));
  assertEquals([out.status, out.online, out.hero_kept], ['written', 9, ['ALX-01']]);
  const now = await visible(m);
  assertEquals(now.products.some((p) => p.alix_product_id === 'ALX-10'), false);
  assertEquals(now.offline.map((n) => n.alix_product_id), ['ALX-10']);
  // Vier gesperrte Geräte (über der Schwelle) gehen ohne Bestätigung durch – als Abschaltung nicht.
  const rest = now.products.slice(4), gone = now.products.slice(0, 4);
  const note = (p: typeof gone[number]) => ({ alix_product_id: p.alix_product_id, slug: 's', product_version: 'v', reason: 'blocked', priority: true });
  const next = { ...now, seq: now.seq + 1, products: rest };
  assertEquals(rejectReasons({ ...next, blocked: gone.map(note) }, now), []);
  assertEquals(rejectReasons({ ...next, offline: [...now.offline, ...gone.map(note)] }, now), ['mass_switch_off_needs_super_admin:4']);
});

Deno.test('10 Rückkehr auf die Vorversion: geprüfter alter Stand wird sichtbar und bleibt, bis er freigegeben wird', async () => {
  const { m, first } = await baseline();
  const second = de(await runShadow(renamed(), io(m), opts));
  assertEquals([second.status, second.seq], ['written', 2]);
  const args = { channel: 'de' as const, locale: 'de', secret: 'channel-key', now: '2026-12-22T02:00:00.000Z' };
  await assertRejects(() => rollbackShadow(m.store, { ...args, path: first.path.replace('/de/de/', '/com/de/') }), Error, 'rollback_wrong_target');
  await assertRejects(() => rollbackShadow(m.store, { ...args, path: 'shadow/snapshots/de/de/1-0000000000000000.json' }), Error, 'rollback_snapshot_missing');
  const back = await rollbackShadow(m.store, { ...args, path: first.path });
  assertEquals([back.seq, back.pinned, /^sha256=[0-9a-f]{64}$/.test(back.signature)], [1, true, true]);
  assertEquals((await visible(m)).products[0].product.name, 'Gerät 1');
  const held = de(await runShadow(renamed(), io(m), opts));
  assertEquals([held.status, held.seq], ['pinned', 1]);
  assertEquals((await visible(m)).products[0].product.name, 'Gerät 1');
  await rollbackShadow(m.store, { ...args, path: first.path, pinned: false });
  const forward = de(await runShadow(renamed(), io(m), opts));
  assertEquals([forward.status, forward.seq], ['written', 2]);
  assertEquals((await visible(m)).products[0].product.name, 'Neuer Name');
});
