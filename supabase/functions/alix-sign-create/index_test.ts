import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const id = '00000000-0000-0000-0000-000000000001';
let handler: (req: Request) => Promise<Response>;
async function load() {
  if (handler) return handler;
  Deno.env.set('SUPABASE_URL', 'https://isolated-sign.example.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'public');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'private');
  const original = Deno.serve;
  Deno.serve = ((fn: typeof handler) => { handler = fn; return {}; }) as typeof Deno.serve;
  try { await import('./index.ts'); } finally { Deno.serve = original; }
  return handler;
}
for (const mode of [false, undefined, 'false']) {
  Deno.test(`ALIX SIGN delivery mode ${String(mode)}`, async () => {
    const invoke = await load(); const original = fetch; let emails = 0; let uploads = 0; let inserts = 0;
    globalThis.fetch = async input => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname.endsWith('/auth/v1/user')) return Response.json({ id, email: 'staff@example.test' });
      if (url.pathname.endsWith('/rpc/can_use_alix_sign')) return Response.json(true);
      if (url.pathname.endsWith('/alix_sign_requests')) { inserts++; return Response.json({ id }); }
      if (url.pathname.includes('/storage/v1/')) { uploads++; return Response.json({ Key: 'angebot.pdf' }); }
      if (url.pathname.endsWith('/alix_sign_audit_log')) return new Response(null, { status: 201 });
      if (url.pathname.endsWith('/send-transactional-email')) { emails++; return Response.json({ success: true }); }
      throw new Error(`Unexpected request: ${url.pathname}`);
    };
    try {
      const response = await invoke(new Request('https://app.example.test', { method: 'POST', headers: { Authorization: 'Bearer staff' }, body: JSON.stringify({
        offer_number: 'ANG-QA', offer_payload: { totals: { gross: 100 } }, customer_id: id,
        customer_email: 'customer@example.test', base_url: 'https://alixwork.de',
        pdf_base64: btoa('%PDF-1.4\n' + 'x'.repeat(120)), ...(mode === undefined ? {} : { send_email: mode }),
      }) }));
      const result = await response.json();
      assertEquals(response.status, typeof mode === 'string' ? 400 : 200);
      assertEquals(emails, mode === undefined ? 1 : 0);
      assertEquals(inserts, typeof mode === 'string' ? 0 : 1);
      assertEquals(uploads, typeof mode === 'string' ? 0 : 1);
      if (mode === false) {
        assertEquals(result.email_sent, false);
        assertEquals(new URL(result.sign_url).hostname, 'alixwork.de');
        assertEquals(new URL(result.sign_url).pathname.startsWith('/sign/'), true);
      }
    } finally { globalThis.fetch = original; }
  });
}