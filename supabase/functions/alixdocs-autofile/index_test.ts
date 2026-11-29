import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.env.set('SUPABASE_URL', 'https://isolated-autofile.example.test');
Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-public');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
Deno.env.set('ALIXWORK_SHARED_KEY', 'synthetic-machine');
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const serve = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }
for (const body of [
  { content_base64: 'YQ==', mime_type: 'text/html' },
  { content_base64: '!!!!', mime_type: 'application/pdf' },
]) {
  Deno.test(`autofile rejects ${body.mime_type}/${body.content_base64} before document and storage writes`, async () => {
    const originalFetch = fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error('Rejected upload must never reach storage'); };
    try {
      if (!handler) throw new Error('Missing handler');
      const response = await handler(new Request('https://app.example.test', { method: 'POST', headers: { 'x-alix-key': 'synthetic-machine' }, body: JSON.stringify({ ...body, filename: 'fixture.pdf' }) }));
      assertEquals(response.status, 400);
      await response.body?.cancel();
      assertEquals(calls, 0);
    } finally { globalThis.fetch = originalFetch; }
  });
}