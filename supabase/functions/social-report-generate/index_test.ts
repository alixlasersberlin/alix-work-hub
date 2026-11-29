import { assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.env.set('SUPABASE_URL', 'https://isolated-report.example.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-public');
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const serve = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }

Deno.test('report escapes stored company and request dates before HTML storage', async () => {
  const originalFetch = fetch;
  let html = '';
  const payload = '</title><script>alert(1)</script>';
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id: '00000000-0000-0000-0000-000000000001' });
    if (url.pathname.endsWith('/rpc/can_admin_social')) return Response.json(true);
    if (url.pathname.endsWith('/social_clients')) return Response.json({ company_name: '<img src=x onerror=alert(1)>' });
    if (url.pathname.endsWith('/social_posts') || url.pathname.endsWith('/social_post_metrics')) return Response.json([]);
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const upload = init?.body instanceof FormData ? init.body.get('') : init?.body;
      if (!(upload instanceof Blob)) throw new Error('Report blob missing');
      html = await upload.text();
      return Response.json({ Key: 'synthetic-report' });
    }
    if (url.pathname.endsWith('/social_reports')) return Response.json({ id: 'synthetic-report' });
    throw new Error('Unexpected access');
  };
  try {
    if (!handler) throw new Error('Missing handler');
    const claims = btoa(JSON.stringify({ sub: '00000000-0000-0000-0000-000000000001', exp: 4102444800 })).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const token = `eyJhbGciOiJIUzI1NiJ9.${claims}.c3ludGhldGlj`;
    const response = await handler(new Request('https://app.example.test', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ client_id: '00000000-0000-0000-0000-000000000001', period_start: payload, period_end: payload }) }));
    assertEquals(response.status, 200);
    await response.body?.cancel();
    assertEquals(html.includes('<script>'), false);
    assertEquals(html.includes('<img src=x'), false);
    assertStringIncludes(html, '&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    assertStringIncludes(html, '&lt;img src=x onerror=alert(1)&gt;');
  } finally { globalThis.fetch = originalFetch; }
});