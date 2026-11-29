import { assertEquals } from 'jsr:@std/assert@1';
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const id = '00000000-0000-4000-8000-000000000001';
async function load(): Promise<Handler> {
  Deno.env.set('SUPABASE_URL', 'https://hub-import.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-public');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
  if (handler) return handler;
  const serve = Deno.serve;
  Deno.serve = ((fn: Handler) => { handler = fn; return {}; }) as typeof Deno.serve;
  try { await import('./index.ts'); } finally { Deno.serve = serve; }
  if (!handler) throw new Error('Missing import handler');
  return handler;
}
const request = (token: string, body: unknown) => new Request('https://hub-import.test', {
  method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
});
for (const mode of ['public', 'forged', 'Admin', 'inactive', 'unassigned', 'Super Admin']) {
  Deno.test(`import ${mode}: denied before source or catalog writes`, async () => {
    const h = await load(); const saved = fetch; let effects = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname.endsWith('/auth/v1/user')) return mode === 'forged'
        ? Response.json({ error: 'invalid' }, { status: 401 }) : Response.json({ id });
      if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: mode !== 'inactive', account_status: 'active', invitation_status: 'accepted', password_reset_required: false });
      if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: mode === 'Admin' ? 'Admin' : 'Super Admin' } }]);
      if (url.pathname.endsWith('/user_tenant_access')) return Response.json(mode === 'unassigned' ? [] : [{ tenant_id: id }]);
      if (url.pathname.endsWith('/tenants')) return Response.json([{ id }]);
      effects++; throw new Error('Unauthorized source/catalog operation');
    };
    try {
      const token = mode === 'public' ? 'synthetic-public' : mode;
      const response = await h(request(token, { mode: 'import', force: true, products: [{ name: 'Synthetic device', status: 'published', active_de: true }] }));
      assertEquals(response.status, ['public', 'forged'].includes(mode) ? 401 : mode === 'Super Admin' ? 423 : 403);
      await response.body?.cancel(); assertEquals(effects, 0);
    } finally { globalThis.fetch = saved; }
  });
}
Deno.test('authorized preview rejects foreign source without leaking source credentials', async () => {
  const h = await load(); const saved = fetch; let external = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id });
    if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: true, account_status: 'active', invitation_status: 'accepted', password_reset_required: false });
    if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: 'Super Admin' } }]);
    if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: id }]);
    if (url.pathname.endsWith('/tenants')) return Response.json([{ id }]);
    external++; throw new Error('Foreign credential destination');
  };
  try {
    const response = await h(request('staff', { mode: 'preview', endpoint: 'https://evil.test/export' }));
    assertEquals(response.status, 400); await response.body?.cancel(); assertEquals(external, 0);
  } finally { globalThis.fetch = saved; }
});