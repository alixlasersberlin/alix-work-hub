import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';

const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const tenant = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const target = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
type Handler = (request: Request) => Response | Promise<Response>;

async function loadHandler(path: string): Promise<Handler> {
  Deno.env.set('SUPABASE_URL', 'https://security-test.example.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'public-test-key');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'private-test-key');
  Deno.env.set('CRON_SECRET', 'private-test-cron');
  let captured: Handler | undefined;
  const original = Deno.serve;
  Object.defineProperty(Deno, 'serve', { configurable: true, value: (handler: Handler) => { captured = handler; } });
  try { await import(`${path}?test=${crypto.randomUUID()}`); }
  finally { Object.defineProperty(Deno, 'serve', { configurable: true, value: original }); }
  if (!captured) throw new Error('Handler did not register');
  return captured;
}

async function exercise(path: string, options: {
  roles?: string[]; permission?: boolean; state?: Record<string, unknown>; order?: Record<string, unknown>; customer?: Record<string, unknown>; cases?: Record<string, unknown>[]; machine?: boolean; body?: Record<string, unknown>;
}) {
  const handler = await loadHandler(path);
  const requests: { url: URL; method: string; body: string }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    requests.push({ url, method: request.method, body: request.method === 'POST' || request.method === 'PATCH' ? await request.clone().text() : '' });
    if (url.hostname !== 'security-test.example.test') throw new Error('Unexpected external call');
    let data: unknown = [];
    if (url.pathname === '/auth/v1/user') data = { id: actor, email: 'staff@example.test' };
    else if (url.pathname.endsWith('/user_profiles')) data = [{ is_active: true, account_status: 'active', invitation_status: 'accepted', password_reset_required: false }];
    else if (url.pathname.endsWith('/user_roles')) data = (options.roles ?? ['Buchhaltung EU']).map(name => ({ roles: { name } }));
    else if (url.pathname.endsWith('/user_tenant_access')) data = [{ tenant_id: tenant }];
    else if (url.pathname.endsWith('/tenants')) data = [{ id: tenant, code: 'DE', zoho_source_system: 'zoho_eu_1' }];
    else if (url.pathname.endsWith('/rpc/collect_security_hold_active')) data = false;
    else if (url.pathname.includes('/rpc/')) data = options.permission ?? true;
    else if (url.pathname.endsWith('/alixdocs_approval_states')) data = options.state ? [options.state] : [];
    else if (url.pathname.endsWith('/orders')) data = options.order ? [options.order] : [];
    else if (url.pathname.endsWith('/customers')) data = options.customer ? [options.customer] : [];
    else if (url.pathname.endsWith('/collect_cases')) data = options.cases ?? [];
    if (request.headers.get('accept')?.includes('application/vnd.pgrst.object+json') && Array.isArray(data) && data.length === 0) return new Response(JSON.stringify({ code: 'PGRST116' }), { status: 406, headers: { 'Content-Type': 'application/json' } });
    if (request.headers.get('accept')?.includes('application/vnd.pgrst.object+json') && Array.isArray(data) && data.length === 1) data = data[0];
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const response = await handler(new Request('https://security-test.example.test/functions/v1/test', {
      method: 'POST', headers: { authorization: options.machine ? 'Bearer private-test-key' : 'Bearer staff-test-token', 'Content-Type': 'application/json' }, body: JSON.stringify(options.body ?? {}),
    }));
    return { response, requests };
  } finally { globalThis.fetch = original; }
}

Deno.test('finance anomaly handler scopes both source reads before any write', async () => {
  const { response, requests } = await exercise('./finance-anomaly-detect/index.ts', {});
  assertEquals(response.status, 200);
  for (const table of ['finance_transactions', 'finance_incoming_invoices']) {
    const read = requests.find(request => request.url.pathname.endsWith(`/${table}`));
    assert(read);
    assertEquals(read.url.searchParams.get('tenant_id'), `in.(${tenant})`);
    assertEquals(read.url.searchParams.get('accounting_region'), 'in.(EU)');
  }
});
Deno.test('private anomaly jobs still run without an employee session', async () => {
  const { response, requests } = await exercise('./finance-anomaly-detect/index.ts', { machine: true });
  assertEquals(response.status, 200);
  assertEquals(requests.some(request => request.url.pathname === '/auth/v1/user'), false);
  const read = requests.find(request => request.url.pathname.endsWith('/finance_incoming_invoices'));
  assert(read);
  assertEquals(read.url.searchParams.has('tenant_id'), false);
});
Deno.test('document signature bridge rejects missing send permission before file access', async () => {
  const { response, requests } = await exercise('./alixdocs-sign-request/index.ts', { permission: false, body: { document_id: target, signer_email: 'customer@example.test' } });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => /alixdocs_documents|storage|sig_requests/.test(request.url.pathname)), false);
});
Deno.test('unassigned document approval cannot perform any write', async () => {
  const { response, requests } = await exercise('./alixdocs-approval-decide/index.ts', { state: { id: target, status: 'pending', current_step: 0, current_approver: null }, body: { state_id: target, decision: 'approved' } });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => request.method === 'PATCH'), false);
});
Deno.test('review invitation rejects a visible foreign-tenant order before creating a token or mail', async () => {
  const { response, requests } = await exercise('./send-review-invitation/index.ts', { roles: ['Order'], order: { id: target, tenant_id: 'other-tenant', customer_id: actor }, body: { order_id: target } });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => /reviews|review_email_logs|send-transactional-email/.test(request.url.pathname)), false);
});
Deno.test('finance audit export denies non-finance staff before reading logs', async () => {
  const { response, requests } = await exercise('./finance-compliance-report/index.ts', { permission: false, roles: ['Order'] });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => request.url.pathname.endsWith('/audit_logs')), false);
});
Deno.test('finance approval denies non-finance staff before looking up a record', async () => {
  const { response, requests } = await exercise('./finance-approval-action/index.ts', { permission: false, roles: ['Order'], body: { approval_id: target, action: 'approve' } });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => request.url.pathname.endsWith('/finance_approvals')), false);
});
Deno.test('payment prenotification rejects unrelated staff before reading profiles', async () => {
  const { response, requests } = await exercise('./recurring-prenotification/index.ts', { roles: ['Order'], body: { dry_run: true } });
  assertEquals(response.status, 403);
  assertEquals(requests.some(request => request.url.pathname.endsWith('/zoho_recurring_profiles')), false);
});
Deno.test('payment prenotification private dry-run works without a staff session or mail', async () => {
  const { response, requests } = await exercise('./recurring-prenotification/index.ts', { machine: true, body: { dry_run: true } });
  assertEquals(response.status, 200);
  assertEquals(requests.some(request => request.url.pathname === '/auth/v1/user'), false);
  assertEquals(requests.some(request => request.url.pathname.endsWith('/send-invoice-mail')), false);
});
Deno.test('authorized signature sender still cannot copy an inaccessible document', async () => {
  const { response, requests } = await exercise('./alixdocs-sign-request/index.ts', { permission: true, roles: ['Order'], body: { document_id: target, signer_email: 'customer@example.test' } });
  assertEquals(response.status, 404);
  assertEquals(requests.some(request => /storage|sig_requests/.test(request.url.pathname)), false);
});
Deno.test('collection scoring preserves external Zoho customer identity and scopes both reads and writes', async () => {
  const { response, requests } = await exercise('./collect-ai-score/index.ts', {
    roles: ['Buchhaltung EU'], body: { use_ai: false },
    cases: [{ id: target, customer_id: actor, tenant_id: tenant, currency: 'EUR', status: 'open' }],
    customer: { id: actor, external_customer_id: 'external-customer-123', source_system: 'zoho_eu_1' },
  });
  assertEquals(response.status, 200);
  const invoices = requests.find(request => request.url.pathname.endsWith('/zoho_invoices'));
  assert(invoices);
  assertEquals(invoices.url.searchParams.get('tenant_id'), `eq.${tenant}`);
  assertEquals(invoices.url.searchParams.get('currency'), 'eq.EUR');
  assertEquals(invoices.url.searchParams.get('source_system'), 'eq.zoho_eu_1');
  assertEquals(invoices.url.searchParams.get('customer_id'), `in.(${actor},external-customer-123)`);
  const update = requests.find(request => request.method === 'PATCH');
  assert(update);
  assertEquals(update.url.searchParams.get('tenant_id'), `in.(${tenant})`);
  assertEquals(update.url.searchParams.get('currency'), 'neq.CHF');
});
Deno.test('existing Finance role retains scoped manual payment prenotification', async () => {
  const { response, requests } = await exercise('./recurring-prenotification/index.ts', { roles: ['Finance'], body: { dry_run: true } });
  assertEquals(response.status, 200);
  const read = requests.find(request => request.url.pathname.endsWith('/zoho_recurring_profiles'));
  assert(read);
  assertEquals(read.url.searchParams.get('tenant_id'), `in.(${tenant})`);
  assertEquals(read.url.searchParams.get('accounting_region'), 'in.(EU,CH)');
});