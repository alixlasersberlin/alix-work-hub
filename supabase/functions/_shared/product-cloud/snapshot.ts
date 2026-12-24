// ALIX Product Cloud – Snapshot-Aufbau und Schutzregeln (pure except WebCrypto, no I/O).
// Stufe 2 (Shadow-Sync) vorbereitet: von keiner bereitgestellten Funktion importiert.
import { validMarketManifest, type MarketManifest } from './market.ts';
import { type CloudChannel, forbiddenPaths, SNAPSHOT_CONTRACT } from './fields.ts';

/** Mehr als 20 % oder mehr als 5 abgeschaltete Geräte brauchen die Bestätigung eines Super Admins. */
export const DROP_SHARE = 0.2;
export const DROP_COUNT = 5;

type Row = Record<string, unknown>;
export type Note = { alix_product_id: string; slug: string; product_version: string; reason: string; priority?: boolean };
export type Entry = Row & { alix_product_id: string; product: Row };
export type Snapshot = {
  contract: string; channel: CloudChannel; locale: string; seq: number; generated_at: string; kind: 'full';
  complete: boolean; counts: { online: number; offline: number; blocked: number; media: number };
  products: Entry[]; offline: Note[]; blocked: Note[]; market_release_manifest?: MarketManifest;
};

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', (typeof data === 'string' ? enc.encode(data) : data) as BufferSource));
}

/** JSON mit sortierten Schlüsseln: gleicher Inhalt ergibt immer denselben Text und damit denselben Hash. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Row;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const byId = <T extends { alix_product_id: string }>(list: T[]) =>
  [...list].sort((a, b) => a.alix_product_id.localeCompare(b.alix_product_id));

export function buildSnapshot(input: {
  channel: CloudChannel; locale: string; seq: number; generatedAt: string; complete: boolean;
  products: Entry[]; offline: Note[]; blocked: Note[]; marketManifest?: MarketManifest;
}): Snapshot {
  const products = byId(input.products);
  return {
    contract: SNAPSHOT_CONTRACT, channel: input.channel, locale: input.locale, seq: input.seq,
    generated_at: input.generatedAt, kind: 'full', complete: input.complete === true,
    counts: {
      online: products.length, offline: input.offline.length, blocked: input.blocked.length,
      media: products.reduce((n, p) => n + (Array.isArray(p.media) ? p.media.length : 0), 0),
    },
    products, offline: byId(input.offline), blocked: byId(input.blocked),
    ...(input.marketManifest !== undefined ? {market_release_manifest:input.marketManifest} : {}),
  };
}

/** Hash des Inhalts ohne Laufnummer und Zeitstempel: unveränderter Inhalt erzeugt keinen neuen Snapshot. */
export function contentHash(s: Snapshot): Promise<string> {
  const { seq: _seq, generated_at: _at, ...content } = s;
  return sha256Hex(canonical(content));
}

/**
 * Gründe, aus denen ein Snapshot NICHT geschrieben werden darf; leer = zulässig.
 * Im Zweifel bleibt der letzte gültige Stand bestehen.
 */
export function rejectReasons(next: Snapshot, previous: Snapshot | null, opts: { massOffConfirmed?: boolean } = {}): string[] {
  const reasons: string[] = [];
  if (next.contract !== SNAPSHOT_CONTRACT) reasons.push('wrong_contract');
  if (next.market_release_manifest !== undefined && (next.channel !== 'commerce' || next.locale !== 'de' || !validMarketManifest(next.market_release_manifest))) reasons.push('invalid_market_manifest');
  if (next.complete !== true) reasons.push('incomplete_read');
  if (!next.products.length && !next.offline.length && !next.blocked.length) reasons.push('empty_snapshot');
  const ids = new Set<string>();
  for (const p of next.products) {
    const ok = (v: unknown) => typeof v === 'string' && v.trim() !== '';
    if (!ok(p.alix_product_id) || !ok(p.product?.name) || !ok(p.product?.slug)) reasons.push(`missing_field:${p.alix_product_id || '?'}`);
    if (ids.has(p.alix_product_id)) reasons.push(`duplicate_product:${p.alix_product_id}`);
    ids.add(p.alix_product_id);
  }
  for (const path of forbiddenPaths(next)) reasons.push(`forbidden_key:${path}`);
  if (!previous) return reasons;

  if (previous.channel !== next.channel || previous.locale !== next.locale) reasons.push('wrong_target');
  if (!(next.seq > previous.seq)) reasons.push('seq_not_increasing');
  const offline = new Set(next.offline.map((n) => n.alix_product_id));
  const blocked = new Set(next.blocked.map((n) => n.alix_product_id));
  const gone = previous.products.map((p) => p.alix_product_id).filter((id) => !ids.has(id));
  // Fehlen ist nie Löschen: jedes verschwundene Gerät braucht einen ausdrücklichen Vermerk.
  const unexplained = gone.filter((id) => !offline.has(id) && !blocked.has(id));
  if (unexplained.length) reasons.push(`missing_without_note:${unexplained.length}`);
  // Sperren haben Vorrang und zählen nicht zur Mengenschwelle.
  const switchedOff = gone.filter((id) => offline.has(id)).length;
  const online = previous.products.length;
  if ((switchedOff > DROP_COUNT || (online > 0 && switchedOff / online > DROP_SHARE)) && opts.massOffConfirmed !== true)
    reasons.push(`mass_switch_off_needs_super_admin:${switchedOff}`);
  return reasons;
}

/** Signierter Zeiger auf einen Snapshot (HMAC-SHA256 über seq.sha256.channel.locale.issued_at). */
export async function buildPointer(s: Snapshot, sha256: string, path: string, issuedAt: string, previousSeq: number | null, secret: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${s.seq}.${sha256}.${s.channel}.${s.locale}.${issuedAt}`)));
  return {
    contract: SNAPSHOT_CONTRACT, channel: s.channel, locale: s.locale, seq: s.seq, sha256, path,
    issued_at: issuedAt, previous_seq: previousSeq, signature: `sha256=${sig}`,
  };
}

/** shadow = Vergleichsbereich, den Webseiten nie lesen; live = Echtbereich (Stufe 4, freigegeben 22.12.2026). */
export type CloudArea = 'shadow' | 'live';
export const cloudPaths = (area: CloudArea) => {
  const root = area === 'live' ? '' : 'shadow/';
  return {
    root,
    snapshot: (channel: string, locale: string, seq: number, sha256: string) => `${root}snapshots/${channel}/${locale}/${seq}-${sha256.slice(0, 16)}.json`,
    pointer: (channel: string, locale: string) => `${root}current/${channel}/${locale}.json`,
    media: (sha256: string, ext: string) => `${root}media/${sha256}.${ext.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    marker: (identityHash: string) => `${root}media-src/${identityHash}.json`,
    run: (stamp: string) => `${root}runs/${stamp}.json`,
    health: `${root}health.json`,
  };
};
export const shadowPaths = cloudPaths('shadow');
