// ALIX Product Cloud – Ablauf eines Shadow-Sync-Laufs (Bilder → Snapshot → Rücklesen → Zeiger).
// Ein- und Ausgabe kommen von außen (io), damit derselbe Ablauf in der Serverfunktion und in Prüfungen läuft.
// Schreibt ausschließlich über den übergebenen Speicher und damit nur in dessen Bereich (shadow/ oder Echtbereich).
import { buildMarketManifest } from './market.ts';
import { CLOUD_CHANNELS, CLOUD_LOCALES, type CloudChannel } from './fields.ts';
import type { shadowStore } from './r2.ts';
import { SNAPSHOT_CONTRACT } from './fields.ts';
import {
  buildPointer, buildSnapshot, canonical, contentHash, type Entry, rejectReasons, sha256Hex, type Snapshot,
} from './snapshot.ts';
import {
  buildEntry, type Copy, galleryFor, imageExt, markerKey, mediaSource, type MediaSource, offlineNote, onlineIn,
  OPTIONAL_SIGNING_ENV, SIGNING_ENV, usableTranslation,
} from './shadow.ts';

type Row = Record<string, any>;
export type MasterData = { products: Row[]; links: Row[]; channels: Row[]; translations: Row[]; media: Row[]; documents: Row[]; marketReleases?: Row[]; marketRevision?: string };
export type ShadowIo = {
  store: ReturnType<typeof shadowStore>; projectUrl: string; masterKey: string;
  env: (name: string) => string; fetcher: typeof fetch;
  verifyMarket?: (revision: string) => Promise<boolean>;
  claimMarket?: () => Promise<string | null>;
  releaseMarket?: (token: string) => Promise<void>;
  readPrivate: (path: string) => Promise<{ bytes: Uint8Array; type: string | null } | null>;
};

const MAX_BYTES = 25 * 1024 * 1024;
const dec = new TextDecoder(), enc = new TextEncoder();

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await work(items[i++]);
  }));
}

export async function runShadow(data: MasterData, io: ShadowIo, opts: { mode: 'check' | 'run'; limit: number; budgetMs: number; marketOnly?: boolean }) {
  const { mode, limit } = opts, { store, projectUrl } = io, paths = store.paths;
  const { products, links, channels, translations, media, documents } = data;
  const started = Date.now(), timeLeft = () => opts.budgetMs - (Date.now() - started);
  if (!products.length) throw new Error('read_failed:ph_products_empty');
  if (products.some((p) => typeof p.alix_product_id !== 'string' || !p.alix_product_id)) throw new Error('product_without_identifier');

  const channelActive = new Set(channels.filter((c) => c.is_active).map((c) => c.code));
  const link = new Map(links.map((l) => [`${l.product_id}|${l.channel_code}`, l]));
  const tr = new Map(translations.filter(usableTranslation).map((t) => [`${t.product_id}|${t.locale}`, t]));
  const group = (rows: Row[]) => rows.reduce((m, r) => (m.get(r.product_id)?.push(r) ?? m.set(r.product_id, [r]), m), new Map<string, Row[]>());
  const mediaBy = group([...media].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id)));
  const docsBy = group(documents);
  const online = Object.fromEntries(CLOUD_CHANNELS.map((c) =>
    [c, products.filter((p) => onlineIn(c, p, link.get(`${p.id}|${c}`), channelActive.has(c)))])) as Record<CloudChannel, Row[]>;

  // 2. Bilder: private zuerst; kopiert wird nur, was noch keinen Kopiernachweis hat.
  const sources = new Map<string, MediaSource>(), unusable: string[] = [];
  const want = (p: Row, url: unknown, sp: unknown, what: string) => {
    const s = mediaSource(url, sp, projectUrl);
    if (s) sources.set(s.identity, s); else unusable.push(`${p.alix_product_id}:${what}`);
  };
  for (const c of CLOUD_CHANNELS) for (const p of online[c]) {
    if (p.hero_image_url) want(p, p.hero_image_url, null, 'hero');
    for (const m of galleryFor(c, mediaBy.get(p.id) ?? [])) want(p, m.url, m.storage_path, `media#${m.sort_order ?? 0}`);
  }
  const copies = new Map<string, Copy>(), failed: string[] = [];
  let copied = 0, pending = 0, bytesCopied = 0, attempts = 0;
  const list = [...sources.values()].sort((a, b) => (a.kind === b.kind ? a.identity.localeCompare(b.identity) : a.kind === 'storage' ? -1 : 1));
  if (mode === 'run') await pool(list, 6, async (s) => {
    const key = await markerKey(s.identity, paths.marker);
    const known = await store.read(key);
    if (known) { copies.set(s.identity, JSON.parse(dec.decode(known)) as Copy); return; }
    if (attempts >= limit || timeLeft() < 12_000) { pending++; return; }
    attempts++; // Platz sofort belegen, damit parallele Kopien die Grenze nicht überschreiten
    const label = s.kind === 'storage' ? `privat:${s.path.split('/').slice(-2).join('/')}` : s.url;
    try {
      let bytes: Uint8Array, type: string | null;
      if (s.kind === 'storage') {
        const file = await io.readPrivate(s.path);
        if (!file) throw new Error('source_missing');
        bytes = file.bytes; type = file.type;
      } else {
        const r = await io.fetcher(s.url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
        if (!r.ok) { await r.body?.cancel(); throw new Error(`source_status_${r.status}`); }
        if (Number(r.headers.get('content-length') ?? 0) > MAX_BYTES) { await r.body?.cancel(); throw new Error('too_large'); }
        bytes = new Uint8Array(await r.arrayBuffer()); type = r.headers.get('content-type');
      }
      if (!bytes.length) throw new Error('empty_file');
      if (bytes.length > MAX_BYTES) throw new Error('too_large');
      const kind = imageExt(type, s.kind === 'storage' ? s.path : new URL(s.url).pathname);
      if (!kind) throw new Error('not_an_image');
      const sha256 = await sha256Hex(bytes), path = paths.media(sha256, kind.ext);
      await store.writeOnce(path, bytes, kind.contentType);
      const copy: Copy = { sha256, path, bytes: bytes.length, content_type: kind.contentType };
      await store.writeOnce(key, enc.encode(JSON.stringify(copy)), 'application/json');
      copies.set(s.identity, copy); copied++; bytesCopied += bytes.length;
    } catch (e) { failed.push(`${label} (${(e as Error).message.slice(0, 60)})`); }
  });
  const mediaReport = { sources: list.length, available: copies.size, copied_now: copied, bytes_copied_now: bytesCopied, pending, failed, unusable };
  if (mode === 'run' && pending > 0 && data.marketReleases === undefined) return { status: 'media_pending', media: mediaReport, elapsed_ms: Date.now() - started };

  // 3. Snapshots je Kanal und Sprache; im Prüfmodus wird nichts gelesen oder geschrieben außer dem Master.
  const now = new Date().toISOString();
  const targets = CLOUD_CHANNELS.flatMap((channel) => CLOUD_LOCALES.map((locale) => ({ channel, locale }))).filter(t => !opts.marketOnly || (t.channel==='commerce'&&t.locale==='de'));
  const results: Row[] = [];
  await pool(targets, 5, async ({ channel, locale }) => {
    const result: Row = { channel, locale };
    results.push(result);
    const marketTarget = channel==='commerce'&&locale==='de'&&data.marketReleases!==undefined;
    if(pending>0&&!marketTarget){result.status='media_pending';return;}
    let lease:string|null=null,pinned=false;
    try {
      if(mode==='run'&&marketTarget&&io.claimMarket){lease=await io.claimMarket();if(!lease){result.status='market_sync_busy';return;}}
      let previous: Snapshot | null = null, current: Record<string, any> | null = null;
      const env = SIGNING_ENV[channel];
      const signingKey = async () => {
        const optional = OPTIONAL_SIGNING_ENV[channel];
        const secret = env ? io.env(env)
          : (optional && io.env(optional)) || await sha256Hex(`alix-product-cloud/1/pointer/${channel}/${io.masterKey}`);
        if (!secret) throw new Error('signing_key_missing');
        return secret;
      };
      if (mode === 'run') {
        const raw = await store.read(paths.pointer(channel, locale));
        if (raw) {
          const pointer = JSON.parse(dec.decode(raw));
          // Festgehaltener Stand (Rückkehr auf eine Vorversion): der Lauf setzt den Zeiger nicht wieder vor.
          if (pointer.pinned === true && !marketTarget) { result.status = 'pinned'; result.seq = pointer.seq; return; }
          pinned=pointer.pinned===true;
          const file = await store.read(pointer.path);
          if (!file || await sha256Hex(file) !== pointer.sha256) throw new Error('previous_snapshot_unreadable');
          previous = JSON.parse(dec.decode(file)) as Snapshot;
          current = pointer;
        }
      }
      const before = new Map((previous?.products ?? []).map((e) => [e.alix_product_id, e]));
      const entries: Entry[] = [], heroKept: string[] = [], heroMissing: string[] = [];
      let mediaMissing = 0;
      for (const p of online[channel]) {
        const built = await buildEntry({
          channel, locale, product: p, translation: tr.get(`${p.id}|${locale}`), copies, projectUrl,
          media: mediaBy.get(p.id) ?? [], documents: docsBy.get(p.id) ?? [],
        });
        mediaMissing += built.mediaMissing;
        const old = before.get(p.alix_product_id);
        // Hauptbild nicht kopierbar: der Eintrag der Vorversion bleibt bestehen.
        if (built.heroMissing && old) { entries.push(old); heroKept.push(p.alix_product_id); continue; }
        if (built.heroMissing) heroMissing.push(p.alix_product_id);
        entries.push(built.entry);
      }
      const onlineIds = new Set(online[channel].map((p) => p.id));
      const marketManifest=marketTarget ? buildMarketManifest(data.marketReleases!,products,now) : undefined;
      const next = buildSnapshot({
        channel, locale, seq: (previous?.seq ?? 0) + 1, generatedAt: now, complete: true, products: pinned&&marketTarget ? previous!.products : entries,
        offline: pinned&&marketTarget ? previous!.offline : products.filter((p) => !onlineIds.has(p.id)).map(offlineNote), blocked: pinned&&marketTarget ? previous!.blocked : [], marketManifest,
      });
      Object.assign(result, { online: next.counts.online, offline: next.counts.offline, media: next.counts.media,
        media_missing: mediaMissing, hero_missing: heroMissing, hero_kept: heroKept });
      const reasons = rejectReasons(next, previous);
      if (reasons.length) { result.status = 'rejected'; result.reasons = reasons.slice(0, 20); return; }
      if (previous && await contentHash(previous) === await contentHash(next)) {
        result.status = 'unchanged'; result.seq = previous.seq;
        // Schlüsselwechsel eines Kanals: derselbe Stand mit derselben Laufnummer, nur der Zeiger wird neu signiert.
        if (current && typeof current.issued_at === 'string') {
          const same = await buildPointer(previous, current.sha256, current.path, current.issued_at, current.previous_seq ?? null, await signingKey());
          if (same.signature !== current.signature) {
            const fresh = await buildPointer(previous, current.sha256, current.path, now, current.previous_seq ?? null, await signingKey());
            await store.writePointer(paths.pointer(channel, locale), JSON.stringify(fresh));
            result.resigned = true;
          }
        }
        return;
      }
      if (mode === 'check') { result.status = 'would_write'; return; }

      const secret = await signingKey();
      const text = canonical(next), bytes = enc.encode(text), sha256 = await sha256Hex(bytes);
      const path = paths.snapshot(channel, locale, next.seq, sha256);
      await store.writeOnce(path, bytes, 'application/json');
      const back = await store.read(path);
      if (!back || await sha256Hex(back) !== sha256) throw new Error('readback_mismatch');
      if(marketTarget&&io.verifyMarket&&!(await io.verifyMarket(data.marketRevision??''))) throw Error('market_source_changed');
      const currentRaw=marketTarget ? await store.read(paths.pointer(channel,locale)) : null;
      if(marketTarget&&currentRaw){const latest=JSON.parse(dec.decode(currentRaw));if(latest.seq!==current?.seq||latest.sha256!==current?.sha256)throw Error('market_pointer_changed');}
      const pointer = await buildPointer(next, sha256, path, now, previous?.seq ?? null, secret);
      await store.writePointer(paths.pointer(channel, locale), JSON.stringify(pinned&&marketTarget?{...pointer,pinned:true}:pointer));
      Object.assign(result, { status: 'written', seq: next.seq, sha256, path, bytes: bytes.length, provisional_signature: !env });
    } catch (e) { result.status = 'failed'; result.reasons = [(e as Error).message.slice(0, 120)]; } finally {if(lease&&io.releaseMarket)await io.releaseMarket(lease);}
  });
  results.sort((a, b) => `${a.channel}/${a.locale}`.localeCompare(`${b.channel}/${b.locale}`));
  const report = { status: mode === 'run' ? 'done' : 'checked', mode, area: store.area, generated_at: now, products_read: products.length, media: mediaReport, targets: results };
  if (mode === 'run') await store.writeOnce(paths.run(now.replace(/[-:.]/g, '').toLowerCase()), enc.encode(JSON.stringify(report)), 'application/json');
  return { ...report, elapsed_ms: Date.now() - started };
}

/**
 * Rückkehr auf eine frühere Version: setzt den Zeiger des Speicherbereichs auf einen vorhandenen, geprüften Snapshot und hält ihn
 * fest (pinned), damit der nächste Lauf ihn nicht wieder vorsetzt. Mit pinned=false wird der Zeiger wieder freigegeben.
 */
export async function rollbackShadow(store: ReturnType<typeof shadowStore>, input: {
  channel: CloudChannel; locale: string; path: string; secret: string; now: string; pinned?: boolean;
}) {
  const { channel, locale, path } = input, paths = store.paths;
  if (!path.startsWith(`${paths.root}snapshots/${channel}/${locale}/`)) throw new Error('rollback_wrong_target');
  const file = await store.read(path);
  if (!file) throw new Error('rollback_snapshot_missing');
  const sha256 = await sha256Hex(file);
  let s: Snapshot;
  try { s = JSON.parse(dec.decode(file)) as Snapshot; } catch { throw new Error('rollback_snapshot_unreadable'); }
  if (path !== paths.snapshot(channel, locale, s.seq, sha256)) throw new Error('rollback_hash_mismatch');
  if (s.contract !== SNAPSHOT_CONTRACT || s.channel !== channel || s.locale !== locale || s.complete !== true) throw new Error('rollback_wrong_target');
  const pointer = { ...await buildPointer(s, sha256, path, input.now, null, input.secret), pinned: input.pinned !== false };
  await store.writePointer(paths.pointer(channel, locale), JSON.stringify(pointer));
  return pointer;
}
