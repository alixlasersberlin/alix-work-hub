// Stateless e-mail code challenge for the customer portal (no table): the challenge binds
// order id, code and expiry with a server-only HMAC, so browsers can neither forge nor read the code.
const enc = new TextEncoder();
function serverSecret(): string { return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''; }
async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`portal-otp-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))), b => b.toString(16).padStart(2, '0')).join('');
}

export const CODE_TTL_SECONDS = 10 * 60;

export async function issueCodeChallenge(orderId: string, code: string, ttlSeconds = CODE_TTL_SECONDS, secret = serverSecret(), now = Date.now()): Promise<string> {
  if (!secret) throw new Error('portal secret missing');
  if (!/^\d{6}$/.test(code)) throw new Error('invalid code');
  const exp = Math.floor(now / 1000) + ttlSeconds;
  return `${exp}.${await sign(secret, `${orderId}.${code}.${exp}`)}`;
}

export async function verifyCodeChallenge(challenge: unknown, orderId: string, code: unknown, secret = serverSecret(), now = Date.now()): Promise<boolean> {
  if (typeof challenge !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code) || !secret) return false;
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(challenge);
  if (!m || Number(m[1]) * 1000 < now) return false;
  const expected = await sign(secret, `${orderId}.${code}.${m[1]}`);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}
