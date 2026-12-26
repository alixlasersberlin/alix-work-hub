import { hmacHex, sha256Hex } from './contract.ts';

export type Scope = 'integration:health' | 'contracts:sync' | 'contracts:status';
export type KeyConfig = { env: 'sandbox' | 'production'; secret: string; scopes: Scope[] };
// Rechte und Umgebung sind serverseitig an die Schlüsselkennung gebunden; jede Umgebung hat einen eigenen Schlüssel.
export const KEYS: Record<string, KeyConfig> = {
  'sandbox-v1': { env: 'sandbox', secret: 'EANAMNESE_SANDBOX_HMAC_SECRET', scopes: ['integration:health', 'contracts:sync', 'contracts:status'] },
  'production-v1': { env: 'production', secret: 'EANAMNESE_PRODUCTION_HMAC_SECRET', scopes: ['integration:health', 'contracts:sync', 'contracts:status'] },
};
export const WINDOW_SECONDS = 300;

export function signingString(p: { keyId: string; method: string; path: string; timestamp: string; nonce: string; idempotencyKey: string; bodyHash: string }): string {
  return [p.keyId, p.method.toUpperCase(), p.path, p.timestamp, p.nonce, p.idempotencyKey, p.bodyHash].join('\n');
}
export async function signRequest(secret: string, p: { keyId: string; method: string; path: string; timestamp: string; nonce: string; idempotencyKey: string; body: Uint8Array }): Promise<string> {
  return `v1=${await hmacHex(secret, signingString({ ...p, bodyHash: await sha256Hex(p.body) }))}`;
}
function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type AuthResult = { ok: true; keyId: string; key: KeyConfig } | { ok: false; status: number; code: string };
export async function authenticate(input: {
  headers: Headers; method: string; path: string; body: Uint8Array; now: number;
  secret: (name: string) => string | undefined; claimNonce: (keyId: string, nonce: string) => Promise<boolean>;
}): Promise<AuthResult> {
  const deny = (code = 'UNAUTHORIZED', status = 401): AuthResult => ({ ok: false, status, code });
  const keyId = input.headers.get('x-eanamnese-key-id') ?? '';
  if (!Object.hasOwn(KEYS, keyId)) return deny();
  const key = KEYS[keyId];
  const secret = input.secret(key.secret);
  if (!secret || secret.length < 32) return deny('NOT_CONFIGURED', 503);
  // Ein Schlüssel darf nie für zwei Umgebungen gelten.
  if (Object.entries(KEYS).some(([id, k]) => id !== keyId && input.secret(k.secret) === secret)) return deny('NOT_CONFIGURED', 503);
  const timestamp = input.headers.get('x-eanamnese-timestamp') ?? '';
  const nonce = (input.headers.get('x-eanamnese-nonce') ?? '').toLowerCase();
  const signature = input.headers.get('x-eanamnese-signature') ?? '';
  const idempotencyKey = input.headers.get('idempotency-key') ?? '';
  if (!/^\d{9,11}$/.test(timestamp) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce)
    || !/^v1=[0-9a-f]{64}$/.test(signature) || idempotencyKey.length > 100) return deny();
  const expected = await signRequest(secret, { keyId, method: input.method, path: input.path, timestamp, nonce: input.headers.get('x-eanamnese-nonce')!, idempotencyKey, body: input.body });
  if (!equal(expected, signature)) return deny();
  if (Math.abs(input.now - Number(timestamp)) > WINDOW_SECONDS) return deny('SIGNATURE_EXPIRED');
  let fresh: boolean;
  try { fresh = await input.claimNonce(keyId, nonce); } catch { return deny('TEMPORARILY_UNAVAILABLE', 503); }
  if (!fresh) return deny('REPLAY_REJECTED');
  return { ok: true, keyId, key };
}
