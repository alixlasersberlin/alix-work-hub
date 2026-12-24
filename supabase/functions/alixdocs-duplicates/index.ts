import { requireDocumentAccess, scopeDocuments } from '../_shared/document-access.ts';
// AlixDocs Duplicates — findet Dubletten anhand content_hash / duplicate_of
// sowie fuzzy nach Titel + Kunde. Admin only.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (s: number, b: unknown) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function normTitle(t: string): string {
  return (t || '').toLowerCase().replace(/\.(pdf|jpg|jpeg|png|docx?|xlsx?)$/i, '')
    .replace(/[^a-z0-9äöüß]+/g, ' ').trim();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const access = await requireDocumentAccess(req, corsHeaders, ['Admin','Super Admin']);
  if ('response' in access) return access.response;
  const admin = access.client;
  const { data: docs, error } = await scopeDocuments(admin.from('alixdocs_documents').select('id, title, customer_id, content_hash, file_size, created_at, duplicate_of'),access)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) return json(500, { error: error.message });

  // Group by content_hash
  const byHash = new Map<string, any[]>();
  const byTitle = new Map<string, any[]>();
  for (const d of docs ?? []) {
    if (d.content_hash) {
      const k = d.content_hash;
      if (!byHash.has(k)) byHash.set(k, []);
      byHash.get(k)!.push(d);
    }
    const nt = normTitle(d.title);
    if (nt && d.customer_id) {
      const k = `${d.customer_id}::${nt}`;
      if (!byTitle.has(k)) byTitle.set(k, []);
      byTitle.get(k)!.push(d);
    }
  }

  const groups: any[] = [];
  for (const [k, arr] of byHash) {
    if (arr.length > 1) groups.push({ type: 'hash', key: k, count: arr.length, documents: arr });
  }
  for (const [k, arr] of byTitle) {
    if (arr.length > 1) {
      // nur wenn nicht schon per Hash gefasst
      const ids = new Set(arr.map((x) => x.id));
      const alreadyByHash = groups.some((g) => g.type === 'hash' && g.documents.some((d: any) => ids.has(d.id)));
      if (!alreadyByHash) groups.push({ type: 'title', key: k, count: arr.length, documents: arr });
    }
  }

  groups.sort((a, b) => b.count - a.count);
  return json(200, { ok: true, groups: groups.slice(0, 100), total_groups: groups.length });
});
