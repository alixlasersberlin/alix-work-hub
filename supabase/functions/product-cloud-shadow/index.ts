// ALIX Product Cloud – Shadow-Sync-Lauf (Stufe 2).
// Liest den Product Hub NUR lesend und schreibt ausschließlich unter shadow/ in den R2-Speicher.
// Keine Schreibzugriffe auf die Datenbank, keine Änderung an dem, was Webseiten heute lesen.
// Aufruf: POST {mode:'check'|'run', limit?} mit CRON_SECRET oder als aktiver Super Admin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { requireJobAccess } from '../_shared/job-auth.ts';
import { CLOUD_CHANNELS, CLOUD_LOCALES, type CloudChannel, PRODUCT_FIELDS, TRANSLATION_FIELDS } from '../_shared/product-cloud/fields.ts';
import { R2_SECRET_NAMES, shadowStore } from '../_shared/product-cloud/r2.ts';
import {
  buildPointer, buildSnapshot, canonical, contentHash, type Entry, rejectReasons, sha256Hex, shadowPaths, type Snapshot,
} from '../_shared/product-cloud/snapshot.ts';
import {
  buildEntry, type Copy, galleryFor, imageExt, markerKey, mediaSource, type MediaSource, offlineNote, onlineIn,
  PRIVATE_BUCKET, SIGNING_ENV, usableTranslation,
} from '../_shared/product-cloud/shadow.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const Body = z.object({ mode: z.enum(['check', 'run']).default('check'), limit: z.number().int().min(1).max(80).default(25) }).strict();

const MAX_BYTES = 25 * 1024 * 1024;
const BUDGET_MS = 45_000;
const dec = new TextDecoder(), enc = new TextEncoder();
type Row = Record<string, any>;

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await work(items[i++]);
  }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const denied = await requireJobAccess(req, corsHeaders, ['Super Admin']);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json(400, { error: 'invalid_request', fields: parsed.error.flatten().fieldErrors });
  const { mode, limit } = parsed.data;
  const started = Date.now(), timeLeft = () => BUDGET_MS - (Date.now() - started);

  const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const [accessKeyId, secretAccessKey] = R2_SECRET_NAMES.map((n) => Deno.env.get(n) ?? '');
  const master = Deno.env.get('CRON_SECRET') ?? '';
  if (!projectUrl || !accessKeyId || !secretAccessKey || !master) return json(503, { error: 'not_configured' });
  const db = createClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
  const store = shadowStore({ accessKeyId, secretAccessKey });

  try {
    // 1. Master vollständig lesen; jeder Lesefehler bricht ab, bevor irgendetwas geschrieben wird.
    const readAll = async (table: string, cols: string, filter?: (q: any) => any, page = 500) => {
      const out: Row[] = [];
      for (let after: string | null = null;;) {
        let q = db.from(table).select(cols).order('id').limit(page);
        if (after) q = q.gt('id', after);
        if (filter) q = filter(q);
        const { data, error } = await q;
        if (error) throw new Error(`read_failed:${table}`);
        out.push(...(data as Row[] ?? []));
        if (!data || data.length < page) return out;
        after = (data[data.length - 1] as Row).id;
      }
    };
    const [products, links, channels, translations, media, documents] = await Promise.all([
      readAll('ph_products', `id,status,active_de,active_com,active_dubai,price_countries,${PRODUCT_FIELDS.join(',')}`, undefined, 100),
      readAll('ph_product_channels', 'id,product_id,channel_code,status,publish_state,hold', undefined, 1000),
      readAll('ph_channels', 'id,code,is_active'),
      readAll('ph_product_translations', `id,product_id,locale,status,approved_at,${TRANSLATION_FIELDS.join(',')}`,
        (q) => q.in('status', ['approved', 'published', 'outdated']), 200),
      readAll('ph_media', 'id,product_id,url,storage_path,kind,media_type,title,alt_text,channels,sort_order,is_primary', undefined, 1000),
      readAll('ph_documents', 'id,product_id,title,doc_type,language,version,url,channels', (q) => q.eq('visibility', 'website'), 1000),
    ]);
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
    let copied = 0, pending = 0, bytesCopied = 0;
    const list = [...sources.values()].sort((a, b) => (a.kind === b.kind ? a.identity.localeCompare(b.identity) : a.kind === 'storage' ? -1 : 1));
    if (mode === 'run') await pool(list, 6, async (s) => {
      const key = await markerKey(s.identity);
      const known = await store.read(key);
      if (known) { copies.set(s.identity, JSON.parse(dec.decode(known)) as Copy); return; }
      if (copied + failed.length >= limit || timeLeft() < 12_000) { pending++; return; }
      const label = s.kind === 'storage' ? `privat:${s.path.split('/').slice(-2).join('/')}` : s.url;
      try {
        let bytes: Uint8Array, type: string | null;
        if (s.kind === 'storage') {
          const { data, error } = await db.storage.from(PRIVATE_BUCKET).download(s.path);
          if (error || !data) throw new Error('source_missing');
          bytes = new Uint8Array(await data.arrayBuffer()); type = data.type || null;
        } else {
          const r = await fetch(s.url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
          if (!r.ok) { await r.body?.cancel(); throw new Error(`source_status_${r.status}`); }
          if (Number(r.headers.get('content-length') ?? 0) > MAX_BYTES) { await r.body?.cancel(); throw new Error('too_large'); }
          bytes = new Uint8Array(await r.arrayBuffer()); type = r.headers.get('content-type');
        }
        if (!bytes.length) throw new Error('empty_file');
        if (bytes.length > MAX_BYTES) throw new Error('too_large');
        const kind = imageExt(type, s.kind === 'storage' ? s.path : new URL(s.url).pathname);
        if (!kind) throw new Error('not_an_image');
        const sha256 = await sha256Hex(bytes), path = shadowPaths.media(sha256, kind.ext);
        await store.writeOnce(path, bytes, kind.contentType);
        const copy: Copy = { sha256, path, bytes: bytes.length, content_type: kind.contentType };
        await store.writeOnce(key, enc.encode(JSON.stringify(copy)), 'application/json');
        copies.set(s.identity, copy); copied++; bytesCopied += bytes.length;
      } catch (e) { failed.push(`${label} (${(e as Error).message.slice(0, 60)})`); }
    });
    const mediaReport = { sources: list.length, available: copies.size, copied_now: copied, bytes_copied_now: bytesCopied, pending, failed, unusable };
    if (mode === 'run' && pending > 0) return json(200, { status: 'media_pending', media: mediaReport, elapsed_ms: Date.now() - started });

    // 3. Snapshots je Kanal und Sprache; im Prüfmodus wird nichts gelesen oder geschrieben außer dem Master.
    const now = new Date().toISOString();
    const targets = CLOUD_CHANNELS.flatMap((channel) => CLOUD_LOCALES.map((locale) => ({ channel, locale })));
    const results: Row[] = [];
    await pool(targets, 5, async ({ channel, locale }) => {
      const result: Row = { channel, locale };
      results.push(result);
      try {
        let previous: Snapshot | null = null;
        if (mode === 'run') {
          const raw = await store.read(shadowPaths.pointer(channel, locale));
          if (raw) {
            const pointer = JSON.parse(dec.decode(raw));
            const file = await store.read(pointer.path);
            if (!file || await sha256Hex(file) !== pointer.sha256) throw new Error('previous_snapshot_unreadable');
            previous = JSON.parse(dec.decode(file)) as Snapshot;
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
        const next = buildSnapshot({
          channel, locale, seq: (previous?.seq ?? 0) + 1, generatedAt: now, complete: true, products: entries,
          offline: products.filter((p) => !onlineIds.has(p.id)).map(offlineNote), blocked: [],
        });
        Object.assign(result, { online: next.counts.online, offline: next.counts.offline, media: next.counts.media,
          media_missing: mediaMissing, hero_missing: heroMissing, hero_kept: heroKept });
        const reasons = rejectReasons(next, previous);
        if (reasons.length) { result.status = 'rejected'; result.reasons = reasons.slice(0, 20); return; }
        if (previous && await contentHash(previous) === await contentHash(next)) { result.status = 'unchanged'; result.seq = previous.seq; return; }
        if (mode === 'check') { result.status = 'would_write'; return; }

        const env = SIGNING_ENV[channel];
        const secret = env ? Deno.env.get(env) ?? '' : await sha256Hex(`alix-product-cloud/1/pointer/${channel}/${master}`);
        if (!secret) throw new Error('signing_key_missing');
        const text = canonical(next), bytes = enc.encode(text), sha256 = await sha256Hex(bytes);
        const path = shadowPaths.snapshot(channel, locale, next.seq, sha256);
        await store.writeOnce(path, bytes, 'application/json');
        const back = await store.read(path);
        if (!back || await sha256Hex(back) !== sha256) throw new Error('readback_mismatch');
        const pointer = await buildPointer(next, sha256, path, now, previous?.seq ?? null, secret);
        await store.writePointer(shadowPaths.pointer(channel, locale), JSON.stringify(pointer));
        Object.assign(result, { status: 'written', seq: next.seq, sha256, path, bytes: bytes.length, provisional_signature: !env });
      } catch (e) { result.status = 'failed'; result.reasons = [(e as Error).message.slice(0, 120)]; }
    });
    results.sort((a, b) => `${a.channel}/${a.locale}`.localeCompare(`${b.channel}/${b.locale}`));
    const report = { status: mode === 'run' ? 'done' : 'checked', mode, generated_at: now, products_read: products.length, media: mediaReport, targets: results };
    if (mode === 'run') await store.writeOnce(`shadow/runs/${now.replace(/[-:.]/g, '').toLowerCase()}.json`, enc.encode(JSON.stringify(report)), 'application/json');
    return json(200, { ...report, elapsed_ms: Date.now() - started });
  } catch (e) {
    console.error('product-cloud-shadow failed:', (e as Error).message);
    return json(500, { error: 'shadow_run_failed', reason: (e as Error).message.slice(0, 200) });
  }
});
