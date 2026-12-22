// ALIX Product Cloud – Zugriff auf den Cloudflare-R2-Speicher (S3-Schnittstelle, SigV4).
// Jeder Speicher ist an genau einen Bereich gebunden: shadowStore schreibt nur unter shadow/, der Echtbereich
// (media/, media-src/, snapshots/, current/, runs/, health.json) ist nur über cloudStore(cred, 'live') erreichbar.
import { type CloudArea, cloudPaths } from './snapshot.ts';
export const R2_ACCOUNT_ID = '4b2fae4703684816cad89b386a0187d9';
export const R2_BUCKET = 'alix-product-cloud';
export const R2_SECRET_NAMES = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (d: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', d as BufferSource));
async function hmac(key: ArrayBuffer | Uint8Array, msg: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(msg));
}

/** Nur Schlüssel im Schattenbereich sind zulässig; alles andere wird vor jedem Netzwerkzugriff abgelehnt. */
export function assertShadowKey(key: string): string {
  if (!/^shadow\/[a-z0-9][a-z0-9/_.-]*$/.test(key) || key.includes('..') || key.includes('//'))
    throw new Error(`r2_key_outside_shadow:${key}`);
  return key;
}

/** Echtbereich: nur die festen Ablageorte des Vertrags, nie shadow/ und nie etwas anderes im Bucket. */
export function assertLiveKey(key: string): string {
  if (!/^(?:(?:media|media-src|snapshots|current|runs)\/[a-z0-9][a-z0-9/_.-]*|health\.json)$/.test(key) || key.includes('..') || key.includes('//'))
    throw new Error(`r2_key_outside_live:${key}`);
  return key;
}

export type R2Credentials = { accessKeyId: string; secretAccessKey: string };

/** SigV4-Kopfzeilen für eine Anfrage an R2 (Region "auto", Dienst "s3"). */
export async function signR2(method: string, key: string, body: Uint8Array, cred: R2Credentials, now: Date, extra: Record<string, string> = {}) {
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payload = await sha(body);
  const headers: Record<string, string> = { host, 'x-amz-content-sha256': payload, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(extra)) headers[k.toLowerCase()] = v.trim();
  const names = Object.keys(headers).sort();
  const path = `/${R2_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const request = [method, path, '', ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), payload].join('\n');
  const scope = `${day}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha(enc.encode(request))].join('\n');
  let k: ArrayBuffer = await hmac(enc.encode(`AWS4${cred.secretAccessKey}`), day);
  for (const part of ['auto', 's3', 'aws4_request']) k = await hmac(k, part);
  const signature = hex(await hmac(k, toSign));
  const { host: _host, ...sent } = headers;
  return {
    url: `https://${host}${path}`,
    headers: { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${cred.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
  };
}

export const shadowStore = (cred: R2Credentials, fetcher: typeof fetch = fetch) => cloudStore(cred, 'shadow', fetcher);

export function cloudStore(cred: R2Credentials, area: CloudArea, fetcher: typeof fetch = fetch) {
  const paths = cloudPaths(area), assertKey = area === 'live' ? assertLiveKey : assertShadowKey;
  const call = async (method: string, key: string, body: Uint8Array = new Uint8Array(), extra: Record<string, string> = {}) => {
    const { url, headers } = await signR2(method, assertKey(key), body, cred, new Date(), extra);
    return fetcher(url, { method, headers, body: method === 'PUT' ? body as BodyInit : undefined });
  };
  return {
    area, paths,
    /** true = vorhanden, false = nicht vorhanden; jeder andere Status ist ein Fehler. */
    async exists(key: string): Promise<boolean> {
      const r = await call('HEAD', key);
      if (r.status === 200) return true;
      if (r.status === 404) return false;
      throw new Error(`r2_head_failed:${r.status}`);
    },
    async read(key: string): Promise<Uint8Array | null> {
      const r = await call('GET', key);
      if (r.status === 404) { await r.body?.cancel(); return null; }
      if (!r.ok) throw new Error(`r2_get_failed:${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    /** Unveränderliche Datei (Bild, Snapshot): wird nie überschrieben; "created" oder "kept". */
    async writeOnce(key: string, body: Uint8Array, contentType: string): Promise<'created' | 'kept'> {
      const r = await call('PUT', key, body, { 'content-type': contentType, 'if-none-match': '*' });
      await r.body?.cancel();
      if (r.ok) return 'created';
      if (r.status === 412) return 'kept';
      throw new Error(`r2_put_failed:${r.status}`);
    },
    /** Minimaler Betriebsnachweis, getrennt von Produktdaten und Zeigern. */
    async writeHealth(json: string): Promise<void> {
      const r = await call('PUT', paths.health, enc.encode(json), { 'content-type': 'application/json', 'cache-control': 'no-store' });
      await r.body?.cancel();
      if (!r.ok) throw new Error(`r2_health_failed:${r.status}`);
    },
    /** Veränderlicher Zeiger des eigenen Bereichs. */
    async writePointer(key: string, json: string): Promise<void> {
      if (!key.startsWith(`${paths.root}current/`) || !/^current\/[a-z0-9_-]+\/[a-z0-9_-]+\.json$/.test(key.slice(paths.root.length)))
        throw new Error(`r2_not_a_${area}_pointer:${key}`);
      const r = await call('PUT', key, enc.encode(json), { 'content-type': 'application/json', 'cache-control': 'no-store' });
      await r.body?.cancel();
      if (!r.ok) throw new Error(`r2_pointer_failed:${r.status}`);
    },
  };
}
