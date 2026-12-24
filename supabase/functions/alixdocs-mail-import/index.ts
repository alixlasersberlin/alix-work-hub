import { requireDocumentAccess, tenantForSource } from '../_shared/document-access.ts';
// AlixDocs — Mail attachment -> AlixDocs
// Body: { mail_attachment_id: string, category_code?: string, order_id?: string, customer_id?: string, title?: string }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const BUCKET = 'alixdocs-private';
const MAIL_BUCKET = 'order-invoices';
function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
async function sha256(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const access = await requireDocumentAccess(req,corsHeaders);
  if ('response' in access) return access.response;
  const userClient = access.client, u = { user: access.user };
  const url = Deno.env.get('SUPABASE_URL')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  let body: any; try { body = await req.json(); } catch { return json(400, { error: 'invalid_json' }); }
  const attId = String(body?.mail_attachment_id || '');
  if (!attId) return json(400, { error: 'missing_attachment' });

  const isUuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
  if (!isUuid(attId)) return json(400, { error: 'missing_attachment' });
  const admin = createClient(url, service);
  // The attachment is read with the caller's own rights: only mail the caller may access can be imported.
  const { data: att, error: attErr } = await userClient.from('mail_attachments').select('*').eq('id', attId).maybeSingle();
  if (attErr || !att) return json(404, { error: 'attachment_not_found' });
  // Attachment rows are editable by mail users, so the stored location is only trusted for the mail bucket
  // and without path tricks; other private buckets can never be copied through this import.
  if (att.storage_bucket !== MAIL_BUCKET || typeof att.storage_path !== 'string' || !att.storage_path
    || att.storage_path.startsWith('/') || att.storage_path.includes('..') || att.storage_path.length > 1024) {
    return json(403, { error: 'forbidden' });
  }
  const orderId = body?.order_id ?? att.order_id ?? null;
  const customerId = body?.customer_id ?? att.customer_id ?? null;
  let tenantId: string | null = null;
  for (const [table,id] of [['orders',orderId],['customers',customerId]]) {
    if (!id) continue;
    if (!isUuid(id)) return json(400,{ error: 'invalid_parent' });
    const { data: parent, error } = await userClient.from(table).select(table === 'orders' ? 'id,source_system,customer_id' : 'id,source_system').eq('id',id).maybeSingle();
    const company = tenantForSource(access.tenants,parent?.source_system);
    if (error || !parent || !company || (tenantId && company.id !== tenantId) || (table === 'orders' && customerId && parent.customer_id !== customerId)) return json(403,{ error: 'parent_company_denied' });
    tenantId = company.id;
  }
  if (!tenantId) return json(403,{ error: 'document_company_unconfirmed' });

  const { data: blob, error: dlErr } = await userClient.storage.from(att.storage_bucket).download(att.storage_path);
  if (dlErr || !blob) return json(500, { error: 'download_failed', detail: dlErr?.message });
  const ab = await blob.arrayBuffer();
  const hash = await sha256(ab);

  // Category resolution
  const catCode = typeof body?.category_code === 'string' && /^[a-z0-9_-]{1,60}$/i.test(body.category_code) ? body.category_code : 'sonstiges';
  const { data: cat } = await admin.from('alixdocs_categories').select('id, code').eq('code', catCode).maybeSingle();

  // Storage path in alixdocs bucket
  const safeName = (att.file_name || 'anhang').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const { data: doc, error: docErr } = await userClient.from('alixdocs_documents').insert({
    title: (typeof body?.title === 'string' ? body.title.slice(0, 250) : '') || att.file_name || 'Mailanhang',
    original_filename: att.file_name,
    mime_type: att.mime_type || 'application/octet-stream',
    file_size: att.file_size ?? ab.byteLength,
    content_hash: hash,
    current_version: 1,
    status: 'entwurf',
    confidentiality_level: 'normal',
    category_id: cat?.id ?? null,
    order_id: orderId, tenant_id: tenantId,
    customer_id: customerId,
    uploaded_by: u.user.id,
    source: 'mail_attachment',
  }).select().single();
  if (docErr || !doc) return json(403,{ error: 'document_insert_denied' });
  const path = `docs/${doc.id}/v1/${safeName || 'anhang'}`;
  const up = await admin.storage.from(BUCKET).upload(path,new Uint8Array(ab),{ contentType: att.mime_type || 'application/octet-stream',upsert:false });
  if (up.error) return json(500,{ error: 'upload_failed' });

  const { error: versionError } = await userClient.from('alixdocs_versions').insert({
    document_id: doc.id, version_number: 1, storage_bucket: BUCKET, storage_path: path,
    file_size: att.file_size ?? ab.byteLength, mime_type: att.mime_type, file_hash: hash,
    uploaded_by: u.user.id, change_note: 'Import aus MailCenter',
  });
  if (versionError) return json(500,{ error: 'document_version_not_saved' });
  await admin.from('alixdocs_audit_log').insert({
    document_id: doc.id, action: 'import_mail', user_id: u.user.id,
    metadata: { mail_attachment_id: attId, message_id: att.message_id },
  });

  return json(200, { document_id: doc.id });
});
