import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const id = '00000000-0000-0000-0000-000000000001';
let handler: (req: Request) => Promise<Response>;
async function load() {
  if (handler) return handler;
  Deno.env.set('SUPABASE_URL', 'https://isolated-archive.example.test'); Deno.env.set('SUPABASE_ANON_KEY', 'public'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'private');
  const original = Deno.serve;
  Deno.serve = ((fn: typeof handler) => { handler = fn; return {}; }) as typeof Deno.serve;
  try { await import('./index.ts'); } finally { Deno.serve = original; }
  return handler;
}
function auth(url: URL) {
  if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id });
  if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: true, account_status: 'active', invitation_status: 'accepted', password_reset_required: false });
  if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: 'Finance' } }]);
  if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: id }]);
  if (url.pathname.endsWith('/tenants')) return Response.json([{ id, code: 'DE', zoho_source_system: 'zoho_eu_1' }]);
  return null;
}
const request = (body: unknown) => new Request('https://app.example.test', { method: 'POST', headers: { Authorization: 'Bearer staff' }, body: JSON.stringify(body) });
Deno.test('original archive denies an invoice hidden by caller policies', async () => {
  const invoke = await load(); const original = fetch; let storage = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const identity = auth(url); if (identity) return identity;
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json(null);
    storage++; throw new Error('No storage access allowed');
  };
  try { const response = await invoke(request({ invoice_id: id, table: 'zoho_invoices' })); assertEquals(response.status, 403); await response.body?.cancel(); assertEquals(storage, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('legacy invoice cannot receive a fabricated original PDF', async () => {
  const invoke = await load(); const original = fetch; let storage = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const identity = auth(url); if (identity) return identity;
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json({ id, raw_data: {} });
    storage++; throw new Error('No storage access allowed');
  };
  try { const response = await invoke(request({ invoice_id: id, table: 'zoho_invoices', pdf_base64: btoa('%PDF-1.7\nnew') })); assertEquals(response.status, 403); await response.body?.cancel(); assertEquals(storage, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('original archive returns exact stored bytes after caller-scoped read', async () => {
  const invoke = await load(); const original = fetch; const bytes = '%PDF-1.7\nunchanged issued document';
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const identity = auth(url); if (identity) return identity;
    if (url.pathname.endsWith('/zoho_invoices')) { assertEquals(new Headers(init?.headers).get('authorization'), 'Bearer staff'); return Response.json({ id, raw_data: { invoice_pdf_archive_version: 1 } }); }
    assertEquals(url.pathname, `/storage/v1/object/order-invoices/invoice-archive/zoho_invoices/${id}/original.pdf`);
    return new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
  };
  try { const response = await invoke(request({ invoice_id: id, table: 'zoho_invoices' })); assertEquals(response.status, 200); assertEquals((await response.json()).pdf_base64, btoa(bytes)); }
  finally { globalThis.fetch = original; }
});
Deno.test('draft invoice is not frozen as an issued original', async () => {
  const invoke = await load(); const original = fetch; let storage = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const identity = auth(url); if (identity) return identity;
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json({ id, status: 'draft', raw_data: { invoice_pdf_archive_version: 1 } });
    storage++; throw new Error('No storage access allowed');
  };
  try { const response = await invoke(request({ invoice_id: id, table: 'zoho_invoices', pdf_base64: btoa('%PDF-1.7\ndraft') })); assertEquals(response.status, 409); await response.body?.cancel(); assertEquals(storage, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('unsent Monatslauf document is created once at its own path and returned', async () => {
  const invoke = await load(); const original = fetch; const path = `/storage/v1/object/order-invoices/monatslauf/2026-12-15/ml-x-2026-12-15.pdf`; let uploads = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const identity = auth(url); if (identity) return identity;
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json({ id, status: 'sent', invoice_date: '2026-12-15', zoho_invoice_id: 'ml-x-2026-12-15', invoice_number: 'RA-2026-12-0105', customer_name: 'Test', total: 513.33, reference_number: 'SO-4091', raw_data: { created_from: 'monatslauf', document_type: 'ratenabrechnung', pdf_path: 'monatslauf/2026-12-15/ml-x-2026-12-15.pdf', subtotal: 513.33, tax_amount: 0 } });
    if (url.pathname === path) { if ((init?.method ?? 'GET') === 'GET') return Response.json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, { status: 400 }); uploads++; return Response.json({ Key: 'ok' }); }
    return new Response(null, { status: 404 }); // logo unavailable: text wordmark fallback
  };
  try { const response = await invoke(request({ invoice_id: id, table: 'zoho_invoices' })); assertEquals(response.status, 200); assertEquals(atob((await response.json()).pdf_base64).slice(0, 5), '%PDF-'); assertEquals(uploads, 1); }
  finally { globalThis.fetch = original; }
});
