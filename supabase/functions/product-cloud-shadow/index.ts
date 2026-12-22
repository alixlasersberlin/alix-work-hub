// ALIX Product Cloud – Shadow-Sync-Lauf (Stufe 2).
// Liest den Product Hub NUR lesend und schreibt ausschließlich unter shadow/ in den R2-Speicher.
// Keine Schreibzugriffe auf die Datenbank, keine Änderung an dem, was Webseiten heute lesen.
// Aufruf: POST {mode:'check'|'run', limit?} mit CRON_SECRET oder als aktiver Super Admin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { requireJobAccess } from '../_shared/job-auth.ts';
import { PRODUCT_FIELDS, TRANSLATION_FIELDS } from '../_shared/product-cloud/fields.ts';
import { R2_SECRET_NAMES, shadowStore } from '../_shared/product-cloud/r2.ts';
import { runShadow } from '../_shared/product-cloud/run.ts';
import { PRIVATE_BUCKET } from '../_shared/product-cloud/shadow.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const Body = z.object({ mode: z.enum(['check', 'run']).default('check'), limit: z.number().int().min(1).max(80).default(25) }).strict();

type Row = Record<string, any>;


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const denied = await requireJobAccess(req, corsHeaders, ['Super Admin']);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json(400, { error: 'invalid_request', fields: parsed.error.flatten().fieldErrors });
  const { mode, limit } = parsed.data;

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
    const report = await runShadow({ products, links, channels, translations, media, documents }, {
      store, projectUrl, masterKey: master, env: (name) => Deno.env.get(name) ?? '', fetcher: fetch,
      readPrivate: async (path) => {
        const { data, error } = await db.storage.from(PRIVATE_BUCKET).download(path);
        return error || !data ? null : { bytes: new Uint8Array(await data.arrayBuffer()), type: data.type || null };
      },
    }, { mode, limit, budgetMs: 45_000 });
    return json(200, report);
  } catch (e) {
    console.error('product-cloud-shadow failed:', (e as Error).message);
    return json(500, { error: 'shadow_run_failed', reason: (e as Error).message.slice(0, 200) });
  }
});
