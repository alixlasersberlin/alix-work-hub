/** Externe Aufrufer von ALIX Voice Connect: getrennte Secrets je Zweck, fail closed. */
export const MIN_SECRET_LENGTH = 32;

export function strongSecret(secret: string | undefined | null): secret is string {
  return typeof secret === 'string' && secret.trim().length >= MIN_SECRET_LENGTH;
}

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Vergleich über Hashwerte: gleiche Laufzeit unabhängig von Länge und Position der Abweichung. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export type SecretCheck = 'ok' | 'not_configured' | 'unauthorized';

/** Secret aus x-voice-secret oder Authorization: Bearer. */
export async function checkSecret(req: Request, secret: string | undefined | null): Promise<SecretCheck> {
  if (!strongSecret(secret)) return 'not_configured';
  const bearer = req.headers.get('authorization') ?? '';
  const given = (req.headers.get('x-voice-secret') ?? (/^Bearer\s+/i.test(bearer) ? bearer.replace(/^Bearer\s+/i, '') : '')).trim();
  if (!given) return 'unauthorized';
  return (await safeEqual(given, secret.trim())) ? 'ok' : 'unauthorized';
}

export const SIGNATURE_TOLERANCE_SECONDS = 30 * 60;

/**
 * ElevenLabs-Post-Call-Signatur: Header "t=<unix>,v0=<hex>", HMAC-SHA256 über "<t>.<Rohtext>".
 * Der Zeitstempel begrenzt Wiederholungen; die Conversation-ID verhindert Doppelverarbeitung.
 */
export async function verifySignature(header: string | null, rawBody: string, secret: string, nowMs: number): Promise<boolean> {
  if (!header || !strongSecret(secret)) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=') as [string, string]));
  const t = Number(parts.t);
  const given = parts.v0;
  if (!Number.isInteger(t) || typeof given !== 'string' || !/^[0-9a-f]{64}$/i.test(given)) return false;
  if (Math.abs(nowMs / 1000 - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  return safeEqual(given.toLowerCase(), await hmacHex(secret.trim(), `${t}.${rawBody}`));
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  return [...(await digest(value))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
