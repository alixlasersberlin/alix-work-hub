import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.env.set('SUPABASE_URL', 'https://isolated-voice.example.test');
Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-public');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
Deno.env.set('LOVABLE_API_KEY', 'synthetic-ai');
const id = '00000000-0000-0000-0000-000000000001';
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const serve = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }
async function probe(mode: string) {
  const originalFetch = fetch;
  let modelCalls = 0, noteWrites = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id });
    if (url.pathname.endsWith('/user_profiles')) return Response.json({ is_active: mode !== 'inactive', account_status: mode === 'inactive' ? 'disabled' : 'active', invitation_status: 'accepted', password_reset_required: false });
    if (url.pathname.endsWith('/user_roles')) return Response.json([{ roles: { name: 'Read Only' } }]);
    if (url.pathname.endsWith('/user_tenant_access')) return Response.json([{ tenant_id: id }]);
    if (url.pathname.endsWith('/tenants')) return Response.json([{ id, code: 'DE', zoho_source_system: 'zoho_eu_1' }]);
    if (url.hostname === 'ai.gateway.lovable.dev') { modelCalls++; return Response.json({ text: 'Synthetic transcript' }); }
    assertEquals(new Headers(init?.headers).get('authorization'), 'Bearer staff');
    assertEquals(new Headers(init?.headers).get('apikey'), 'synthetic-public');
    if (url.pathname.endsWith('/tickets')) return Response.json(mode === 'inaccessible' ? null : { id });
    if (url.pathname.endsWith('/ticket_messages')) { noteWrites++; return new Response(null, { status: 201 }); }
    throw new Error('Unexpected access');
  };
  try {
    if (!handler) throw new Error('Missing handler');
    const form = new FormData();
    form.set('file', new File(['a'.repeat(2048)], 'fixture.webm', { type: 'audio/webm' }));
    form.set('ticket_id', id);
    const response = await handler(new Request('https://app.example.test', { method: 'POST', headers: { Authorization: 'Bearer staff' }, body: form }));
    await response.body?.cancel();
    return { status: response.status, modelCalls, noteWrites };
  } finally { globalThis.fetch = originalFetch; }
}
Deno.test('voice note rejects inaccessible ticket before transcription and insertion', async () => assertEquals(await probe('inaccessible'), { status: 404, modelCalls: 0, noteWrites: 0 }));
Deno.test('voice note rejects inactive account before transcription and insertion', async () => assertEquals(await probe('inactive'), { status: 403, modelCalls: 0, noteWrites: 0 }));
Deno.test('Read Only may append a note to accessible ticket with caller-scoped rights', async () => assertEquals(await probe('accessible'), { status: 200, modelCalls: 1, noteWrites: 1 }));