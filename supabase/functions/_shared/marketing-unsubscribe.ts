// A recipient-specific, purpose-separated proof replaces email-only public writes.
// The key never leaves the server; changing the address invalidates the proof.
const enc = new TextEncoder();
const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase();
async function key(secret: string, usage: KeyUsage[]) {
  if (secret.length < 32) throw new Error('Abmeldesignatur nicht verfügbar');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);
}
export async function unsubscribeProof(email: string, secret: string): Promise<string> {
  const bytes = await crypto.subtle.sign('HMAC', await key(secret, ['sign']), enc.encode(`alix-mail-unsubscribe:v1:${normalize(email)}`));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
export async function validUnsubscribeProof(email: unknown, proof: unknown, secret: string): Promise<boolean> {
  const address = normalize(email);
  if (address.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof) || secret.length < 32) return false;
  const sig = new Uint8Array(proof.match(/../g)!.map(b => parseInt(b, 16)));
  return crypto.subtle.verify('HMAC', await key(secret, ['verify']), sig, enc.encode(`alix-mail-unsubscribe:v1:${address}`));
}
export async function marketingUnsubscribeUrl(email: string, secret: string): Promise<string> {
  const u = new URL('https://alix-finance.de/unsubscribe');
  u.searchParams.set('email', normalize(email));
  u.searchParams.set('proof', await unsubscribeProof(email, secret));
  return u.toString();
}
