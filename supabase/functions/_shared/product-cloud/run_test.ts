import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { cloudStore, shadowStore } from './r2.ts';
import { type MasterData, runShadow, type ShadowIo } from './run.ts';

const P = 'https://xmrmkgfgpoundfwhnxfs.supabase.co';
const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

/** Speicher im Arbeitsspeicher mit dem Verhalten von R2 (HEAD/GET/PUT, if-none-match). */
function memory() {
  const files = new Map<string, Uint8Array>();
  const fetcher = (async (url: string, init: RequestInit) => {
    const key = decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
    const h = init.headers as Record<string, string>;
    if (init.method === 'PUT') {
      if (h['if-none-match'] === '*' && files.has(key)) return new Response(null, { status: 412 });
      files.set(key, new Uint8Array(init.body as Uint8Array));
      return new Response(null, { status: 200 });
    }
    const f = files.get(key);
    return f ? new Response(init.method === 'HEAD' ? null : f as BodyInit, { status: 200 }) : new Response(null, { status: 404 });
  }) as typeof fetch;
  return { files, store: Object.assign(shadowStore({ accessKeyId: 'a', secretAccessKey: 'b' }, fetcher), { fetcherForTest: fetcher }) };
}
const product = (n: number, extra = {}) => ({ id: `u${n}`, alix_product_id: `ALX-${n}`, name: `Gerät ${n}`, slug: `geraet-${n}`, status: 'published',
  updated_at: '2026-12-20T10:00:00Z', active_de: true, active_com: true, active_dubai: false, notes: 'intern',
  hero_image_url: `https://cdn.shopify.com/s/${n}.png`, price_countries: {}, ...extra });
const data = (): MasterData => ({
  products: [product(1), product(2), product(3, { status: 'draft' })], links: [], channels: [], translations: [],
  media: [{ id: 'm1', product_id: 'u1', url: `${P}/storage/v1/object/sign/product-hub-docs/images/u1/a.png?token=t`, storage_path: 'images/u1/a.png', media_type: 'image', channels: [], sort_order: 0 }],
  documents: [],
});
const io = (m: ReturnType<typeof memory>, broken: string[] = []): ShadowIo => ({
  store: m.store, projectUrl: P, masterKey: 'k', env: () => 'channel-key',
  fetcher: (async (url: string) => broken.some((b) => String(url).includes(b))
    ? new Response('x', { status: 400 }) : new Response(png, { headers: { 'content-type': 'image/png' } })) as typeof fetch,
  readPrivate: async () => ({ bytes: new Uint8Array([9, 9, 9]), type: 'image/png' }),
});
const opts = { mode: 'run' as const, limit: 80, budgetMs: 60_000 };

Deno.test('Lauf schreibt nur unter shadow/, ist wiederholbar und meldet unveränderte Stände', async () => {
  const m = memory();
  const first = await runShadow(data(), io(m), opts) as any;
  assertEquals(first.status, 'done');
  const de = first.targets.find((t: any) => t.channel === 'de' && t.locale === 'de');
  assertEquals([de.status, de.seq, de.online, de.offline, de.media], ['written', 1, 2, 1, 1]);
  assertEquals(first.targets.find((t: any) => t.channel === 'dubai' && t.locale === 'de').online, 0);
  assertEquals([...m.files.keys()].every((k) => k.startsWith('shadow/')), true);
  const text = [...m.files.entries()].filter(([k]) => k.endsWith('.json')).map(([, v]) => new TextDecoder().decode(v)).join('\n');
  assertEquals(/token=|"notes"|intern/.test(text), false);
  const pointer = JSON.parse(new TextDecoder().decode(m.files.get('shadow/current/de/de.json')!));
  assertEquals(pointer.path, de.path);
  const before = m.files.size;
  const second = await runShadow(data(), io(m), opts) as any;
  assertEquals(second.targets.every((t: any) => t.status === 'unchanged'), true);
  assertEquals(m.files.size, before + 1); // nur der Laufbericht
});

Deno.test('Prüfmodus schreibt nichts', async () => {
  const m = memory();
  const out = await runShadow(data(), io(m), { ...opts, mode: 'check' }) as any;
  assertEquals(out.status, 'checked');
  assertEquals(m.files.size, 0);
});

Deno.test('offene Bilder: erst kopieren, dann Snapshot – kein Zeiger vorher', async () => {
  const m = memory();
  const out = await runShadow(data(), io(m), { ...opts, limit: 1 }) as any;
  assertEquals(out.status, 'media_pending');
  assertEquals([...m.files.keys()].some((k) => k.startsWith('shadow/current/') || k.startsWith('shadow/snapshots/')), false);
});

Deno.test('Hauptbild nicht kopierbar: Eintrag der Vorversion bleibt, verschwundenes Gerät wird abgelehnt', async () => {
  const m = memory();
  await runShadow(data(), io(m), opts);
  const changed = data();
  changed.products[0] = product(1, { name: 'Neuer Name', hero_image_url: 'https://cdn.shopify.com/s/kaputt.png' });
  const out = await runShadow(changed, io(m, ['kaputt']), opts) as any;
  const de = out.targets.find((t: any) => t.channel === 'de' && t.locale === 'de');
  assertEquals([de.status, de.hero_kept], ['unchanged', ['ALX-1']]);
  const gone = data();
  gone.products.splice(1, 1);
  const rejected = (await runShadow(gone, io(m), opts) as any).targets.find((t: any) => t.channel === 'de' && t.locale === 'de');
  assertEquals([rejected.status, rejected.reasons], ['rejected', ['missing_without_note:1']]);
});

Deno.test('Echtbereich: Lauf schreibt nur an die Ablageorte des Vertrags, nie unter shadow/', async () => {
  const m = memory();
  const live = cloudStore({ accessKeyId: 'a', secretAccessKey: 'b' }, 'live', (m.store as any).fetcherForTest);
  const out = await runShadow(data(), { ...io(m), store: live }, opts) as any;
  assertEquals([out.status, out.area], ['done', 'live']);
  const keys = [...m.files.keys()];
  assertEquals(keys.some((k) => k.startsWith('shadow/')), false);
  assertEquals(keys.every((k) => /^(media|media-src|snapshots|current|runs)\//.test(k)), true);
  const pointer = JSON.parse(new TextDecoder().decode(m.files.get('current/de/de.json')!));
  const snap = JSON.parse(new TextDecoder().decode(m.files.get(pointer.path)!));
  assertEquals(pointer.path.startsWith('snapshots/de/de/1-'), true);
  assertEquals(snap.products[0].hero_image.path.startsWith('media/'), true);
  await assertRejects(() => live.writeOnce('shadow/media/a.png', new Uint8Array([1]), 'image/png'), Error, 'r2_key_outside_live');
  await assertRejects(() => live.writeOnce('backup/a.png', new Uint8Array([1]), 'image/png'), Error, 'r2_key_outside_live');
  await assertRejects(() => live.writePointer('snapshots/de/de/1.json', '{}'), Error, 'r2_not_a_live_pointer');
  await assertRejects(() => m.store.writePointer('current/de/de.json', '{}'), Error, 'r2_not_a_shadow_pointer');
});

Deno.test('Schlüsselwechsel: unveränderter Stand behält Laufnummer und Datei, nur der Zeiger wird neu signiert', async () => {
  const m = memory();
  await runShadow(data(), io(m), opts);
  const read = () => JSON.parse(new TextDecoder().decode(m.files.get('shadow/current/de/de.json')!));
  const old = read();
  const second = await runShadow(data(), { ...io(m), env: () => 'new-channel-key' }, opts) as any;
  const de = second.targets.find((t: any) => t.channel === 'de' && t.locale === 'de');
  assertEquals([de.status, de.resigned, de.seq], ['unchanged', true, 1]);
  const fresh = read();
  assertEquals([fresh.seq, fresh.sha256, fresh.path], [old.seq, old.sha256, old.path]);
  assertEquals(fresh.signature === old.signature, false);
  const third = await runShadow(data(), { ...io(m), env: () => 'new-channel-key' }, opts) as any;
  assertEquals(third.targets.some((t: any) => t.resigned), false);
  assertEquals(read().signature, fresh.signature);
});

Deno.test('Commerce: ohne eigenen Schlüssel läuft der Abgleich weiter; mit Schlüssel wird nur der Zeiger neu signiert', async () => {
  const m = memory();
  const env = (key: string) => (n: string) => n === 'PRODUCT_CLOUD_SIGNING_KEY_COMMERCE' ? key : 'channel-key';
  const read = () => JSON.parse(new TextDecoder().decode(m.files.get('shadow/current/commerce/de.json')!));
  const first = await runShadow(data(), { ...io(m), env: env('') }, opts) as any;
  assertEquals(first.targets.some((t: any) => t.error), false);
  const old = read();
  const second = await runShadow(data(), { ...io(m), env: env('commerce-key') }, opts) as any;
  const c = second.targets.find((t: any) => t.channel === 'commerce' && t.locale === 'de');
  assertEquals([c.status, c.resigned], ['unchanged', true]);
  assertEquals([read().seq, read().sha256, read().signature === old.signature], [old.seq, old.sha256, false]);
  assertEquals(second.targets.filter((t: any) => t.resigned).every((t: any) => t.channel === 'commerce'), true);
});

const marketId='00000000-0000-4000-8000-000000000020';
function marketData():MasterData {
 const d=data();d.products[0].id=marketId;
 d.links=[{product_id:marketId,channel_code:'commerce',status:'published',publish_state:'published',hold:false}];
 d.marketReleases=[{product_id:marketId,country_code:'DE',status:'granted',gate_open:true,valid_from:new Date(Date.now()-86400000).toISOString(),valid_until:new Date(Date.now()+86400000).toISOString(),price_verified:false}];
 d.marketRevision='synthetic-revision';return d;
}
const marketSnapshot=(m:ReturnType<typeof memory>)=>{const ptr=JSON.parse(new TextDecoder().decode(m.files.get('shadow/current/commerce/de.json')!));return {ptr,snapshot:JSON.parse(new TextDecoder().decode(m.files.get(ptr.path)!))};};
Deno.test('market revoke updates manifest despite pending/missing hero; old hero never restores grants',async()=>{
 const m=memory();await runShadow(marketData(),io(m),opts);const old=marketSnapshot(m);assertEquals(old.snapshot.market_release_manifest.releases.length,1);
 const changed=marketData();changed.marketReleases![0].status='blocked';changed.products[0].hero_image_url='https://cdn.shopify.com/s/new-missing.png';
 const report=await runShadow(changed,io(m),{...opts,limit:0,marketOnly:true}) as any;
 const current=marketSnapshot(m);assertEquals(report.targets.length,1);assertEquals(report.targets[0].status,'written');assertEquals(current.snapshot.market_release_manifest.releases,[]);assertEquals(current.ptr.seq,old.ptr.seq+1);assertEquals(current.snapshot.products[0],old.snapshot.products[0]);
});
Deno.test('market empty is written on first sync, other targets keep old contract',async()=>{const m=memory(),d=marketData();d.marketReleases=[];await runShadow(d,io(m),opts);assertEquals(marketSnapshot(m).snapshot.market_release_manifest.releases,[]);for(const channel of ['de','com','beautyco','dubai']){const p=JSON.parse(new TextDecoder().decode(m.files.get(`shadow/current/${channel}/de.json`)!));const s=JSON.parse(new TextDecoder().decode(m.files.get(p.path)!));assertEquals('market_release_manifest'in s,false);}});
Deno.test('market lease conflict and changed source do not advance the signed pointer',async()=>{const m=memory();await runShadow(marketData(),io(m),opts);const before=marketSnapshot(m).ptr;const d=marketData();d.marketReleases![0].status='blocked';const busy=await runShadow(d,{...io(m),claimMarket:async()=>null},{...opts,marketOnly:true}) as any;assertEquals(busy.targets[0].status,'market_sync_busy');const changed=await runShadow(d,{...io(m),verifyMarket:async()=>false},{...opts,marketOnly:true}) as any;assertEquals(changed.targets[0].reasons,['market_source_changed']);assertEquals(marketSnapshot(m).ptr,before);});
Deno.test('market revocation refreshes pinned snapshot without changing pinned editorial products',async()=>{const m=memory();await runShadow(marketData(),io(m),opts);const old=marketSnapshot(m);m.files.set('shadow/current/commerce/de.json',new TextEncoder().encode(JSON.stringify({...old.ptr,pinned:true})));const d=marketData();d.products[0].name='Do not replace pinned name';d.marketReleases![0].status='blocked';await runShadow(d,io(m),{...opts,marketOnly:true});const next=marketSnapshot(m);assertEquals(next.ptr.pinned,true);assertEquals(next.snapshot.products,old.snapshot.products);assertEquals(next.snapshot.market_release_manifest.releases,[]);});
