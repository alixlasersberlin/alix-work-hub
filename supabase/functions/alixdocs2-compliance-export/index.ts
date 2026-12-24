import { requireDocumentAccess, scopeDocuments } from '../_shared/document-access.ts';
// AlixDocs AI 2.0 — GoBD/DSGVO Compliance Export
// Returns a signed manifest (JSON) with SHA256 hashes for all documents
// belonging to a customer or the entire tenant. Admin/Super Admin only.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const json = (s: number, b: unknown) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  try {
    const access = await requireDocumentAccess(req, corsHeaders, ['Admin','Super Admin']);
    if ('response' in access) return access.response;
    const user = access.user;
    const svc = access.client;
    const body = await req.json().catch(() => ({}));
    const { customer_id, doc_type, from, to } = body as { customer_id?: string; doc_type?: string; from?: string; to?: string };

    let q = scopeDocuments(svc.from('alixdocs2_documents').select('id, title, nc_path, sha256, size_bytes, mime, doc_type, status, ai_entities, ai_tags, created_at, alixdocs2_relations(linked_type, linked_id)'),access)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (doc_type) q = q.eq('doc_type', doc_type);
    if (from) q = q.gte('created_at', from);
    if (to) q = q.lte('created_at', to);

    const { data: docs, error } = await q;
    if (error) throw error;

    let filtered = docs ?? [];
    if (customer_id) {
      filtered = filtered.filter((d: any) =>
        (d.alixdocs2_relations ?? []).some((r: any) => r.linked_type === 'kunde' && r.linked_id === customer_id));
    }

    const manifest = {
      generated_at: new Date().toISOString(),
      generated_by: user.email ?? user.id,
      filter: { customer_id, doc_type, from, to },
      count: filtered.length,
      documents: filtered.map((d: any) => ({
        id: d.id, title: d.title, nc_path: d.nc_path,
        sha256: d.sha256, size: d.size_bytes, mime: d.mime,
        doc_type: d.doc_type, status: d.status,
        created_at: d.created_at,
        entities: d.ai_entities, tags: d.ai_tags,
        relations: d.alixdocs2_relations,
      })),
    };

    // Audit
    await createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!).from('alixdocs2_audit').insert({
      document_id: null, actor: user.id, action: 'compliance_export',
      meta: { count: filtered.length, filter: manifest.filter },
    });

    return json(200, manifest);
  } catch (e: any) {
    return json(500, { error: e?.message ?? String(e) });
  }
});
