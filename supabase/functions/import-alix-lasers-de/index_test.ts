import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const originalServe = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = originalServe; }
const id = '00000000-0000-0000-0000-000000000001';

async function probe(role: string, inactive = false, token = 'staff') {
  Deno.env.set('SUPABASE_URL', 'https://isolated-import.example.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'public-import');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-import');
  const originalFetch = globalThis.fetch;
  let sourceCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === 'okvlqyhxdjdxitndmyuc.supabase.co') {
      sourceCalls++;
      assertEquals(init?.method ?? 'GET', 'GET');
      return Response.json([]);
    }
    if (url.pathname.endsWith('/auth/v1/user')) return token === 'forged' ? Response.json({}, { status: 401 }) : Response.json({ id });
    if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: !inactive, account_status: inactive ? 'disabled' : 'active', invitation_status: 'accepted', password_reset_required: false });
    if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: role } }]);
    if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: id }]);
    if (url.pathname.endsWith('/tenants')) return Response.json([{ id, code: 'DE', zoho_source_system: 'zoho_eu_1' }]);
    throw new Error('Unexpected access: no business writes permitted by this test');
  };
  try {
    if (!handler) throw new Error('Handler missing');
    const response = await handler(new Request('https://app.example.test', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }));
    await response.body?.cancel();
    return { status: response.status, sourceCalls };
  } finally { globalThis.fetch = originalFetch; }
}

for (const role of ['Admin', 'Vertrieb', 'Read Only']) {
  Deno.test(`catalog import rejects ${role} before source or product access`, async () => assertEquals(await probe(role), { status: 403, sourceCalls: 0 }));
}
Deno.test('inactive Super Admin cannot import', async () => assertEquals(await probe('Super Admin', true), { status: 403, sourceCalls: 0 }));
for (const token of ['public-import', 'service-import', 'forged']) {
  Deno.test(`catalog import rejects non-user credential ${token}`, async () => assertEquals(await probe('Super Admin', false, token), { status: 401, sourceCalls: 0 }));
}
Deno.test('active assigned Super Admin retains authorized empty import', async () => assertEquals(await probe('Super Admin'), { status: 200, sourceCalls: 1 }));