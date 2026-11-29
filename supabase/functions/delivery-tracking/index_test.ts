import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.env.set('SUPABASE_URL', 'https://isolated-tracking.example.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service');
type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
const serve = Deno.serve;
Deno.serve = ((callback: Handler) => { handler = callback; return {}; }) as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }

async function probe(expires: unknown, revoked = false) {
  const originalFetch = fetch;
  let privateReads = 0;
  globalThis.fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/delivery_confirmation_tokens')) return Response.json({ appointment_id: '00000000-0000-0000-0000-000000000001', expires_at: expires, revoked });
    privateReads++;
    if (url.pathname.endsWith('/delivery_appointments')) return Response.json({ id: '00000000-0000-0000-0000-000000000001', order_number: 'synthetic' });
    if (url.pathname.endsWith('/delivery_tracking_events')) return Response.json([]);
    if (url.pathname.endsWith('/delivery_tour_stops')) return Response.json(null);
    throw new Error('Unexpected endpoint');
  };
  try {
    if (!handler) throw new Error('Missing handler');
    const response = await handler(new Request('https://app.example.test', { method: 'POST', body: JSON.stringify({ token: 'synthetic-token-1234567890' }) }));
    await response.body?.cancel();
    return { status: response.status, privateReads };
  } finally { globalThis.fetch = originalFetch; }
}
for (const expires of ['2020-01-01T00:00:00Z', null, '', 'invalid-date']) {
  Deno.test(`tracking rejects invalid or expired timestamp ${expires} before private reads`, async () => assertEquals(await probe(expires), { status: 404, privateReads: 0 }));
}
Deno.test('tracking rejects exactly expired token', async () => {
  const now = Date.now;
  Date.now = () => Date.parse('2026-11-29T03:25:00Z');
  try { assertEquals(await probe('2026-11-29T03:25:00Z'), { status: 404, privateReads: 0 }); } finally { Date.now = now; }
});
Deno.test('tracking rejects revoked token even with future expiry', async () => assertEquals(await probe('2099-01-01T00:00:00Z', true), { status: 404, privateReads: 0 }));
Deno.test('tracking preserves a valid unrevoked link', async () => assertEquals(await probe('2099-01-01T00:00:00Z'), { status: 200, privateReads: 3 }));