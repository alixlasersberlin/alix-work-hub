import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { approvedInvoiceCopies, InvoiceMailBody } from './security-v42-invoice.ts';
const id = '00000000-0000-0000-0000-000000000001';
type Handler = (request: Request) => Promise<Response>;
let handler: Handler | undefined;
async function load() {
  if (handler) return handler;
  Deno.env.set('SUPABASE_URL', 'https://isolated-invoice.example.test'); Deno.env.set('SUPABASE_ANON_KEY', 'public-invoice'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'private-invoice'); Deno.env.set('LOVABLE_API_KEY', 'synthetic'); Deno.env.set('RESEND_API_KEY', 'synthetic');
  const original = Deno.serve;
  Deno.serve = ((captured: Handler) => { handler = captured; return {}; }) as typeof Deno.serve;
  try { await import('../send-invoice-mail/index.ts'); } finally { Deno.serve = original; }
  if (!handler) throw new Error('Missing handler'); return handler;
}
function identity(url: URL, role = 'Finance', tenant: { id: string; code: string; zoho_source_system: string } = { id, code: 'DE', zoho_source_system: 'zoho_eu_1' }): Response | null {
  if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id });
  if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: true, account_status: 'active', invitation_status: 'accepted', password_reset_required: false });
  if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: role } }]);
  if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: tenant.id }]);
  if (url.pathname.endsWith('/tenants')) return Response.json([tenant]);
  return null;
}
const body = { to_email: 'customer@example.test', subject: 'Synthetic invoice', body_text: 'Synthetic test only', attachments: [{ filename: 'synthetic.pdf', content: btoa('%PDF-1.7\nsynthetic'), contentType: 'application/pdf' }] };
const request = (data: unknown = body, token = 'staff') => new Request('https://app.example.test', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(data) });
Deno.test('v4.2 invoice mail rejects forged and public credentials before provider or records', async () => {
  const invoke = await load(); const original = fetch; let business = 0;
  globalThis.fetch = async input => { const url = new URL(String(input instanceof Request ? input.url : input)); if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ message: 'invalid' }, { status: 401 }); business++; throw new Error('Unexpected business access'); };
  try { for (const token of ['', 'public-invoice', 'forged']) { const response = await invoke(request(body, token)); assertEquals(response.status, 401); await response.body?.cancel(); } assertEquals(business, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('v4.2 invoice mail denies an unrelated active role', async () => {
  const invoke = await load(); const original = fetch;
  globalThis.fetch = async input => { const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url, 'Read Only'); if (response) return response; throw new Error('Unexpected business access'); };
  try { const response = await invoke(request()); assertEquals(response.status, 403); await response.body?.cancel(); }
  finally { globalThis.fetch = original; }
});
Deno.test('v4.2 invoice mail denies an inaccessible recipient through caller-scoped company query', async () => {
  const invoke = await load(); const original = fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url); if (response) return response;
    assertEquals(url.hostname, 'isolated-invoice.example.test'); assertEquals(url.pathname, '/rest/v1/customers'); assertEquals(new Headers(init?.headers).get('authorization'), 'Bearer staff'); assertEquals(url.searchParams.get('email'), 'eq.customer@example.test');
    return Response.json([]);
  };
  try { const response = await invoke(request()); assertEquals(response.status, 403); await response.body?.cancel(); }
  finally { globalThis.fetch = original; }
});
Deno.test('invoice mail allows a manually created DE customer for DE staff', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url); if (response) return response;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'manual' }]);
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    if (url.hostname === 'connector-gateway.lovable.dev') { sends++; return Response.json({ id: 'synthetic-manual' }); }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  try { const response = await invoke(request()); assertEquals(response.status, 200); await response.body?.cancel(); assertEquals(sends, 1); }
  finally { globalThis.fetch = original; }
});
Deno.test('invoice mail denies a manual DE customer for AT-only staff', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  const atTenant = { id: '00000000-0000-0000-0000-000000000002', code: 'AT', zoho_source_system: 'zoho_eu_2' };
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url, 'Österreich', atTenant); if (response) return response;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'manual' }]);
    sends++; throw new Error(`Unexpected request: ${url.pathname}`);
  };
  try { const response = await invoke(request()); assertEquals(response.status, 403); await response.body?.cancel(); assertEquals(sends, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('invoice mail denies an AT Zoho customer for DE-only staff', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url); if (response) return response;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_2' }]);
    sends++; throw new Error(`Unexpected request: ${url.pathname}`);
  };
  try { const response = await invoke(request()); assertEquals(response.status, 403); await response.body?.cancel(); assertEquals(sends, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('v4.2 invoice mail denies arbitrary external copies even for finance staff', () => {
  assertEquals(approvedInvoiceCopies(['attacker@example.test']), false); assertEquals(approvedInvoiceCopies(['k.trinh@alix-operation.de']), true);
});
Deno.test('v4.2 invoice attachments and mail headers reject malformed data', () => {
  assertEquals(InvoiceMailBody.safeParse({ ...body, subject: 'invoice\nBcc: attacker@example.test' }).success, false);
  assertEquals(InvoiceMailBody.safeParse({ ...body, attachments: [{ filename: '../evil.pdf', content: 'abcd' }] }).success, false);
  assertEquals(InvoiceMailBody.safeParse({ ...body, attachments: [{ filename: 'file.pdf', content: '*not-base64' }] }).success, false);
});
Deno.test('v4.2 authorized invoice mail dispatch preserves stored customer and attachment without retries', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input)); const response = identity(url); if (response) return response;
    if (url.hostname === 'connector-gateway.lovable.dev') { const mail = JSON.parse(String(init?.body)); assertEquals(mail.subject, 'Ihre Unterlagen von Alix Lasers'); assertEquals(mail.text.includes('Synthetic test only'), false); assertEquals(mail.to, ['customer@example.test']); assertEquals(mail.attachments[0].content, body.attachments[0].content); sends++; return Response.json({ id: 'synthetic-only' }); }
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    assertEquals(url.hostname, 'isolated-invoice.example.test'); assertEquals(url.pathname, '/rest/v1/customers'); return Response.json([{ id, source_system: 'zoho_eu_1' }]);
  };
  try { const response = await invoke(request()); assertEquals(response.status, 200); await response.body?.cancel(); assertEquals(sends, 1); }
  finally { globalThis.fetch = original; }
});
Deno.test('v4.2 existing private invoice jobs retain trusted dispatch without human impersonation', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    assertEquals(url.hostname, 'connector-gateway.lovable.dev');
    const mail = JSON.parse(String(init?.body)); assertEquals(mail.to, ['customer@example.test']); sends++; return Response.json({ id: 'synthetic-private-job' });
  };
  try { const response = await invoke(request(body, 'private-invoice')); assertEquals(response.status, 200); await response.body?.cancel(); assertEquals(sends, 1); }
  finally { globalThis.fetch = original; }
});
Deno.test('accepted invoice dispatch records its primary invoice identity exactly once', async () => {
  const invoke = await load(); const original = fetch; let sends = 0; let records = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const response = identity(url); if (response) return response;
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.hostname === 'connector-gateway.lovable.dev') { sends++; return Response.json({ id: 'synthetic-only' }); }
    if (url.pathname.endsWith('/email_send_log')) {
      const record = JSON.parse(String(init?.body));
      assertEquals(record.status, 'sent');
      assertEquals(record.metadata, { role: 'primary', invoice_number: 'INV-2026-TEST' });
      assertEquals(record.recipient_email, body.to_email);
      records++; return new Response(null, { status: 201 });
    }
    throw new Error(`Unexpected isolated request: ${url.pathname}`);
  };
  try {
    const response = await invoke(request({ ...body, invoice_number: 'INV-2026-TEST' }));
    assertEquals(response.status, 200); await response.body?.cancel();
    assertEquals(sends, 1); assertEquals(records, 1);
  } finally { globalThis.fetch = original; }
});
Deno.test('failed invoice dispatch records no successful evidence and does not retry', async () => {
  const invoke = await load(); const original = fetch; let sends = 0; let records = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const response = identity(url); if (response) return response;
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.hostname === 'connector-gateway.lovable.dev') { sends++; return Response.json({ error: 'synthetic refusal' }, { status: 422 }); }
    if (url.pathname.endsWith('/email_send_log')) { records++; return new Response(null, { status: 201 }); }
    throw new Error(`Unexpected isolated request: ${url.pathname}`);
  };
  try {
    const response = await invoke(request({ ...body, invoice_number: 'INV-2026-TEST' }));
    assertEquals(response.status, 422); await response.body?.cancel();
    assertEquals(sends, 1); assertEquals(records, 0);
  } finally { globalThis.fetch = original; }
});Deno.test('invoice dispatch without a PDF stops before provider submission', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const auth = identity(url); if (auth) return auth;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    sends++; throw new Error('No provider submission allowed');
  };
  try { const response = await invoke(request({ ...body, subject: 'Rechnung 2026-12-0001', attachments: [] })); assertEquals(response.status, 400); await response.body?.cancel(); assertEquals(sends, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('invoice dispatch with invalid PDF bytes stops before provider submission', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const auth = identity(url); if (auth) return auth;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    sends++; throw new Error('No provider submission allowed');
  };
  try { const response = await invoke(request({ ...body, subject: 'Rechnung 2026-12-0001', attachments: [{ ...body.attachments[0], content: btoa('not a pdf') }] })); assertEquals(response.status, 400); await response.body?.cancel(); assertEquals(sends, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('invoice archive failure prevents provider submission', async () => {
  const invoke = await load(); const original = fetch; let sends = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const auth = identity(url); if (auth) return auth;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json({ id, raw_data: { invoice_pdf_archive_version: 1 } });
    if (url.pathname.includes('/storage/v1/object/')) return Response.json({ statusCode: '404', message: 'Object not found', error: 'not found' }, { status: 404 });
    if (url.hostname === 'connector-gateway.lovable.dev') { sends++; return Response.json({ id: 'must-not-send' }); }
    throw new Error(`Unexpected request ${url.pathname} ${init?.method}`);
  };
  try { const response = await invoke(request({ ...body, invoice_id: id })); assertEquals(response.status, 400); await response.body?.cancel(); assertEquals(sends, 0); }
  finally { globalThis.fetch = original; }
});
Deno.test('inaccessible invoice never grants elevated PDF access', async () => {
  const invoke = await load(); const original = fetch; let storage = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const auth = identity(url); if (auth) return auth;
    if (url.pathname.endsWith('/customers')) return Response.json([{ id, source_system: 'zoho_eu_1' }]);
    if (url.pathname.endsWith('/rpc/collect_financial_recipient_held')) return Response.json(false);
    if (url.pathname.endsWith('/zoho_invoices')) return Response.json(null);
    storage++; throw new Error('No elevated access allowed');
  };
  try { const response = await invoke(request({ ...body, invoice_id: id })); assertEquals(response.status, 403); await response.body?.cancel(); assertEquals(storage, 0); }
  finally { globalThis.fetch = original; }
});
