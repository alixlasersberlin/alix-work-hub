// Echte öffentliche Handler-Logik, jeder Netzaufruf abgefangen; nur künstliche Nachrichten.
import { pixelToken } from '../_shared/last-offer-rules.ts';
const oldServe = Deno.serve;
const names = ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'];
const saved = names.map((k) => Deno.env.get(k));
Deno.env.set('SUPABASE_URL', 'https://fixture.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'fixture-secret-'.repeat(4));
let handler: (req: Request) => Promise<Response>;
Deno.serve = ((fn: typeof handler) => { handler = fn; return {}; }) as unknown as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = oldServe; names.forEach((k,i) => saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)); }
function check(v: unknown) { if (!v) throw new Error('Assertion failed'); }
const mid = '11111111-1111-4111-8111-111111111111';
async function exercise(permission: boolean, optout: boolean, broken = false, valid = true) {
  const f = globalThis.fetch; let events = 0, calls = 0;
  globalThis.fetch = ((input: string | URL | Request) => {
    calls++; const url = String(input);
    if (url.includes('/lo_messages?')) return Promise.resolve(new Response(JSON.stringify([{ provider:'resend',provider_message_id:'fixture-provider-id',channel:'email',is_test:false,recipient:'fixture@example.invalid' }]), {headers:{'Content-Type':'application/json'}}));
    if (url.includes('/lo_permissions?')) return Promise.resolve(new Response(JSON.stringify(permission ? [{ id: 'permission' }] : []), {headers:{'Content-Type':'application/json'}}));
    if (url.includes('/lo_optouts?')) return Promise.resolve(new Response(JSON.stringify(broken ? { message:'unavailable' } : optout ? [{ id: 'optout' }] : []), {status: broken ? 500 : 200,headers:{'Content-Type':'application/json'}}));
    if (url.includes('/rpc/lo_provider_event')) { events++; return Promise.resolve(new Response('"applied"',{headers:{'Content-Type':'application/json'}})); }
    throw new Error('Unerwarteter Netzaufruf');
  }) as typeof fetch;
  try {
    const token = valid ? await pixelToken('fixture-secret-'.repeat(4),mid) : 'invalid';
    const r = await handler!(new Request(`https://fixture.supabase.co/functions/v1/last-offer-public?a=open&t=${token}`));
    const bytes = new Uint8Array(await r.arrayBuffer());
    check(r.status===200 && r.headers.get('content-type')==='image/gif' && bytes.length===42);
    return {events,calls,bytes: Array.from(bytes).join(',')};
  } finally { globalThis.fetch=f; }
}
Deno.test('Öffnungssignal: nur mit dokumentierter Berechtigung, nicht nach Abmeldung, bei Fehler gesperrt; Bild immer gleich', async () => {
  const yes = await exercise(true,false); check(yes.events===1);
  for (const args of [[false,false,false,true],[true,true,false,true],[true,false,true,true],[true,false,false,false]]) {
    const no = await exercise(...args as [boolean,boolean,boolean,boolean]); check(no.events===0 && no.bytes===yes.bytes);
  }
});
