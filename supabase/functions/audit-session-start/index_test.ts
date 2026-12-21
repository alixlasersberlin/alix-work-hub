import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.test('session handler reports a schema outage without success or additional writes; authentication remains required', async () => {
  const serve = Deno.serve;
  const fetch = globalThis.fetch;
  const names = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const previous = names.map(name => Deno.env.get(name));
  let handler!: (req: Request) => Promise<Response>;
  let writes = 0;
  let failureCode = 'PGRST002';
  Deno.serve = ((fn: typeof handler) => { handler = fn; return {}; }) as unknown as typeof Deno.serve;
  Deno.env.set(names[0], 'https://audit.example.test');
  Deno.env.set(names[1], 'fixture-public');
  Deno.env.set(names[2], 'fixture-service');
  globalThis.fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const path = new URL(req.url).pathname;
    if (path.endsWith('/auth/v1/user')) return Response.json({ id: '11111111-1111-4111-8111-111111111111' });
    if (path.endsWith('/audit_sessions')) {
      writes++;
      if (failureCode === '522') return Response.json({ title: 'Error 522: Connection timed out', status: 522, error_code: 522 }, { status: 522 });
      return Response.json({ code: failureCode, message: failureCode === 'PGRST002' ? 'Could not query the database for the schema cache. Retrying.' : 'permission denied' }, { status: 503 });
    }
    throw new Error(`Unexpected request: ${path}`);
  };
  try {
    await import('./index.ts');
    const token = `${btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${btoa(JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', exp: 9999999999 }))}.fixture`;
    const request = () => new Request('https://audit.example.test', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
    const response = await handler(request());
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { skipped: 'database_unavailable', retryable: true });
    assertEquals(writes, 1);
    failureCode = '522';
    const unreachable = await handler(request());
    assertEquals(unreachable.status, 200);
    assertEquals(await unreachable.json(), { skipped: 'database_unavailable', retryable: true });
    failureCode = '42501';
    assertEquals((await handler(request())).status, 500);
    const denied = await handler(new Request('https://audit.example.test', { method: 'POST' }));
    assertEquals(await denied.json(), { skipped: 'unauthorized' });
    assertEquals(writes, 3);
  } finally {
    Deno.serve = serve;
    globalThis.fetch = fetch;
    names.forEach((name, i) => previous[i] === undefined ? Deno.env.delete(name) : Deno.env.set(name, previous[i]!));
  }
});