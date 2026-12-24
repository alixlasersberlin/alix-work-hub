import { requireDocumentAccess, scopeDocuments, validStoredVersion } from '../_shared/document-access.ts';
// AlixDocs — DSGVO / Kunden-Komplettexport als ZIP
// Body: { customer_id: string }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import JSZip from 'npm:jszip@3.10.1';
import { getTenantScope, customerInScope } from '../_shared/tenant-scope.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const BUCKET = 'alixdocs-private';
function json(s: number, b: unknown) { return new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }); }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const access = await requireDocumentAccess(req, corsHeaders);
  if ('response' in access) return access.response;
  const userClient = access.client;
  const u = { user: access.user };
  const url = Deno.env.get('SUPABASE_URL')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const b = await req.json().catch(() => ({}));
  const customerId = String(b?.customer_id || '');
  if (!customerId) return json(400, { error: 'missing_customer_id' });

  const admin = createClient(url, service);
  const { data: cust } = await userClient.from('customers').select('id, company_name, contact_name, customer_number').eq('id', customerId).maybeSingle();
  if (!cust) return json(404, { error: 'customer_not_found' });

  const { data: docs } = await scopeDocuments(userClient.from('alixdocs_documents').select('id, title, original_filename, current_version, mime_type, created_at, category_id, order_id, status'),access)
    .eq('customer_id', customerId).is('deleted_at', null);

  const { data: cats } = await admin.from('alixdocs_categories').select('id, code, name');
  const catMap = new Map((cats || []).map(c => [c.id, c]));

  const zip = new JSZip();
  const idx: any[] = [];
  const used = new Set<string>();

  for (const d of docs || []) {
    const { data: v } = await userClient.from('alixdocs_versions').select('storage_bucket,storage_path')
      .eq('document_id', d.id).eq('version_number', d.current_version).maybeSingle();
    if (!validStoredVersion(d.id,d.current_version,v)) return json(403, { error: 'file_scope_denied' });
    const { data: blob } = await admin.storage.from(BUCKET).download(v.storage_path);
    if (!blob) continue;
    const cat = d.category_id ? catMap.get(d.category_id) : null;
    const folder = cat?.name ? cat.name.replace(/[\\/:*?"<>|]/g, '_') : 'Sonstiges';
    let base = (d.original_filename || `${d.title}.pdf`).replace(/[\\/:*?"<>|]/g, '_');
    let path = `${folder}/${base}`; let n = 1;
    while (used.has(path)) { const dot = base.lastIndexOf('.'); path = `${folder}/${dot > 0 ? base.slice(0, dot) + '_' + n + base.slice(dot) : base + '_' + n}`; n++; }
    used.add(path);
    zip.file(path, new Uint8Array(await blob.arrayBuffer()));
    idx.push({ path, title: d.title, category: cat?.name, order_id: d.order_id, created_at: d.created_at, status: d.status });
  }

  zip.file('INDEX.json', JSON.stringify({
    customer: { id: cust.id, name: cust.company_name || cust.contact_name, customer_number: cust.customer_number },
    exported_at: new Date().toISOString(), exported_by: u.user.email,
    document_count: idx.length, documents: idx,
  }, null, 2));

  const out = await zip.generateAsync({ type: 'uint8array' });
  const fname = `alixdocs_kunde_${(cust.customer_number || cust.id).slice(0,20)}.zip`;
  return new Response(new Uint8Array(out).buffer, {
    headers: { ...corsHeaders, 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${fname}"` },
  });
});
