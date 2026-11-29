import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.env.set('SUPABASE_URL', 'https://isolated-copilot.example.test');
Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-public');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
Deno.env.set('LOVABLE_API_KEY', 'synthetic-ai');
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const serve = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }
const id = '00000000-0000-0000-0000-000000000001';

async function probe(mode: string) {
  const originalFetch = fetch;
  let documentReads = 0, modelCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id });
    if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: mode !== 'inactive', account_status: mode === 'inactive' ? 'disabled' : 'active', invitation_status: 'accepted', password_reset_required: false });
    if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: 'Read Only' } }]);
    if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: id }]);
    if (url.pathname.endsWith('/tenants')) return Response.json([{ id, code: 'DE', zoho_source_system: 'zoho_eu_1' }]);
    if (url.pathname.endsWith('/alixdocs2_documents')) {
      documentReads++;
      assertEquals(new Headers(init?.headers).get('authorization'), 'Bearer staff');
      assertEquals(new Headers(init?.headers).get('apikey'), 'synthetic-public');
      return Response.json(mode === 'inaccessible' ? null : { id, title: 'Synthetic document', ocr_text: 'Synthetic authorized text' });
    }
    if (url.hostname === 'ai.gateway.lovable.dev') { modelCalls++; return Response.json({ choices: [{ message: { content: 'Synthetic answer' } }] }); }
    throw new Error('Unexpected access');
  };
  try {
    if (!handler) throw new Error('Missing handler');
    const response = await handler(new Request('https://app.example.test', { method: 'POST', headers: { Authorization: 'Bearer staff' }, body: JSON.stringify({ document_id: id, action: 'summary' }) }));
    await response.body?.cancel();
    return { status: response.status, documentReads, modelCalls };
  } finally { globalThis.fetch = originalFetch; }
}
Deno.test('copilot reads only through caller rights and never sends inaccessible documents to AI', async () => assertEquals(await probe('inaccessible'), { status: 404, documentReads: 1, modelCalls: 0 }));
Deno.test('copilot rejects inactive staff before document or AI access', async () => assertEquals(await probe('inactive'), { status: 403, documentReads: 0, modelCalls: 0 }));
Deno.test('copilot preserves authorized document summary', async () => assertEquals(await probe('accessible'), { status: 200, documentReads: 1, modelCalls: 1 }));