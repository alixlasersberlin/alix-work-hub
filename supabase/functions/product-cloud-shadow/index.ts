// ALIX Product Cloud – Abgleichlauf. area 'shadow' (Vorgabe) schreibt nur unter shadow/, area 'live' in den Echtbereich,
// den die Webseiten lesen (Stufe 4, freigegeben 22.12.2026). Liest den Product Hub NUR lesend.
// Keine Schreibzugriffe auf die Datenbank, keine Änderung an dem, was Webseiten heute lesen.
// Aufruf: POST {mode:'check'|'run', area?:'shadow'|'live', limit?} mit CRON_SECRET oder als aktiver Super Admin.
// mode:'status' prüft nur lesend den letzten signierten Commerce/de-Abgleich im Echtbereich (kein Lauf, kein Schreiben).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { requireJobAccess } from '../_shared/job-auth.ts';
import { PRODUCT_FIELDS, TRANSLATION_FIELDS } from '../_shared/product-cloud/fields.ts';
import { cloudStore, R2_SECRET_NAMES } from '../_shared/product-cloud/r2.ts';
import { runShadow } from '../_shared/product-cloud/run.ts';
import { PRIVATE_BUCKET } from '../_shared/product-cloud/shadow.ts';
import { HEALTH_KEY, healthStatus, LIVE_HEALTH_KEY, runHealth } from '../_shared/product-cloud/health.ts';
import { marketSyncStatus } from '../_shared/product-cloud/status.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const Body = z.object({ mode: z.enum(['check', 'run', 'status']).default('check'), area: z.enum(['shadow', 'live']).default('shadow'), limit: z.number().int().min(1).max(80).default(25), market_only:z.boolean().default(false) }).strict();

type Row = Record<string, any>;


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  // Absichtlich öffentlich: ausschließlich Status, keine Produkte, Kunden, Schlüssel oder Laufdetails.
  // Liest R2 direkt; benötigt weder Datenbank noch eine Mitarbeiter-Sitzung.
  if (req.method === 'GET' && new URL(req.url).pathname.endsWith('/health')) {
    try {
      const [accessKeyId, secretAccessKey] = R2_SECRET_NAMES.map((n) => Deno.env.get(n) ?? '');
      if (!accessKeyId || !secretAccessKey) throw new Error('not_configured');
      // Gesund ist, wer im Echtbereich oder (bis zur Umstellung des Zeitplans) im Schattenbereich frisch bestätigt ist.
      const cred = { accessKeyId, secretAccessKey };
      let status = healthStatus(await cloudStore(cred, 'live').read(LIVE_HEALTH_KEY));
      if (status !== 200) status = healthStatus(await cloudStore(cred, 'shadow').read(HEALTH_KEY));
      return new Response(JSON.stringify({ status: status === 200 ? 'ok' : 'unavailable' }), {
        status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    } catch {
      return new Response('{"status":"unavailable"}', { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
  }
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const denied = await requireJobAccess(req, corsHeaders, ['Super Admin']);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json(400, { error: 'invalid_request', fields: parsed.error.flatten().fieldErrors });
  const { mode, limit, area, market_only } = parsed.data;

  const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const [accessKeyId, secretAccessKey] = R2_SECRET_NAMES.map((n) => Deno.env.get(n) ?? '');
  const master = Deno.env.get('CRON_SECRET') ?? '';
  if (!projectUrl || !accessKeyId || !secretAccessKey || !master) return json(503, { error: 'not_configured' });
  if (mode === 'status') {
    try {
      return json(200, await marketSyncStatus(cloudStore({ accessKeyId, secretAccessKey }, 'live'), { env: (name) => Deno.env.get(name) ?? '', masterKey: master, now: Date.now() }));
    } catch (e) {
      console.error('product-cloud-shadow status failed:', (e as Error).message);
      return json(502, { error: 'status_unavailable' });
    }
  }
  const db = createClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
  const store = cloudStore({ accessKeyId, secretAccessKey }, area);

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
      readAll('ph_products', `id,status,active_de,active_com,active_dubai,price_public,price_countries,${PRODUCT_FIELDS.join(',')}`, undefined, 100),
      readAll('ph_product_channels', 'id,product_id,channel_code,status,publish_state,hold', undefined, 1000),
      readAll('ph_channels', 'id,code,is_active'),
      readAll('ph_product_translations', `id,product_id,locale,status,approved_at,${TRANSLATION_FIELDS.join(',')}`,
        (q) => q.in('status', ['approved', 'published', 'outdated']), 200),
      readAll('ph_media', 'id,product_id,url,storage_path,kind,media_type,title,alt_text,channels,sort_order,is_primary', undefined, 1000),
      readAll('ph_documents', 'id,product_id,title,doc_type,language,version,url,channels', (q) => q.eq('visibility', 'website'), 1000),
    ]);
    const {data:market,error:marketError}=await db.rpc('ph_market_release_snapshot');
    if(marketError||!market||!Array.isArray(market.releases)||typeof market.revision!=='string')throw Error('market_read_failed');
    const report = await runShadow({ products, links, channels, translations, media, documents,marketReleases:market.releases,marketRevision:market.revision }, {
      verifyMarket:async revision=>{const {data:current,error}=await db.rpc('ph_market_release_snapshot');return !error&&current?.revision===revision;},
      claimMarket:async()=>{const {data,error}=await db.rpc('ph_market_sync_claim');if(error)throw Error('market_lock_failed');return data;},
      releaseMarket:async token=>{const {error}=await db.rpc('ph_market_sync_release',{p_token:token});if(error)console.error('market_lock_release_failed');},
      store, projectUrl, masterKey: master, env: (name) => Deno.env.get(name) ?? '', fetcher: fetch,
      readPrivate: async (path) => {
        const { data, error } = await db.storage.from(PRIVATE_BUCKET).download(path);
        return error || !data ? null : { bytes: new Uint8Array(await data.arrayBuffer()), type: data.type || null };
      },
    }, { mode, limit, budgetMs: 45_000,marketOnly:market_only });
    if (mode === 'run' && !market_only) await store.writeHealth(JSON.stringify(runHealth(report, new Date().toISOString())));
    return json(200, report);
  } catch (e) {
    if (mode === 'run' && !market_only) {
      try { await store.writeHealth(JSON.stringify(runHealth({}, new Date().toISOString()))); }
      catch { /* R2-Ausfall: der letzte Nachweis läuft ab; externer Monitor prüft unabhängig. */ }
    }
    console.error('product-cloud-shadow failed:', (e as Error).message);
    return json(500, { error: 'shadow_run_failed', reason: (e as Error).message.slice(0, 200) });
  }
});
