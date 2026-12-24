// ALIX Product Cloud – nur lesende Prüfung des letzten signierten Commerce/de-Abgleichs (Marktfreigabe-Manifest).
// Schreibt nichts, erzeugt keinen Lauf und gibt weder Nachweise noch Preise oder Schlüssel aus.
import { SNAPSHOT_CONTRACT } from './fields.ts';
import { healthStatus } from './health.ts';
import { validMarketManifest } from './market.ts';
import type { cloudStore } from './r2.ts';
import { OPTIONAL_SIGNING_ENV, SIGNING_ENV } from './shadow.ts';
import { buildPointer, sha256Hex, type Snapshot } from './snapshot.ts';

const CHANNEL = 'commerce', LOCALE = 'de';
const dec = new TextDecoder();

/** Derselbe Signaturschlüssel wie im Abgleichlauf (eigener Kanalschlüssel, sonst der abgeleitete vorläufige). */
export async function pointerSecret(env: (name: string) => string, masterKey: string): Promise<{ secret: string; provisional: boolean }> {
  const fixed = SIGNING_ENV[CHANNEL], optional = OPTIONAL_SIGNING_ENV[CHANNEL];
  if (fixed) return { secret: env(fixed), provisional: false };
  const own = optional ? env(optional) : '';
  return own ? { secret: own, provisional: false } : { secret: await sha256Hex(`alix-product-cloud/1/pointer/${CHANNEL}/${masterKey}`), provisional: true };
}

export async function marketSyncStatus(store: ReturnType<typeof cloudStore>, input: { env: (name: string) => string; masterKey: string; now: number }) {
  const health = { checked_at: null as string | null, healthy: false, fresh: false };
  try {
    const raw = await store.read(store.paths.health);
    if (raw) {
      const h = JSON.parse(dec.decode(raw));
      health.checked_at = typeof h.checked_at === 'string' ? h.checked_at : null;
      health.healthy = h.healthy === true;
      health.fresh = healthStatus(raw, input.now) === 200;
    }
  } catch { /* fehlender oder beschädigter Betriebsnachweis gilt als nicht gesund */ }
  const base = {
    channel: CHANNEL, locale: LOCALE, area: store.area, checked_at: new Date(input.now).toISOString(), status: 'missing' as 'missing' | 'invalid' | 'valid',
    seq: null as number | null, previous_seq: null as number | null, issued_at: null as string | null, age_seconds: null as number | null, pinned: false,
    hash_ok: false, signature_ok: false, contract_ok: false, manifest_ok: false, provisional_signature: false,
    products: 0, releases_de: 0, with_price: 0, with_uvp: 0, beauty_excluded: 0, de: [] as { id: string; price: boolean; uvp: boolean; beauty_excluded: boolean; valid_until: string | null }[], health,
  };
  const raw = await store.read(store.paths.pointer(CHANNEL, LOCALE));
  if (!raw) return base;
  let pointer: Record<string, any>;
  try { pointer = JSON.parse(dec.decode(raw)); } catch { return { ...base, status: 'invalid' as const }; }
  if (!pointer || typeof pointer !== 'object' || typeof pointer.path !== 'string' || typeof pointer.sha256 !== 'string' || !Number.isSafeInteger(pointer.seq) || typeof pointer.issued_at !== 'string')
    return { ...base, status: 'invalid' as const };
  const issued = Date.parse(pointer.issued_at);
  Object.assign(base, {
    status: 'invalid', seq: pointer.seq, previous_seq: Number.isSafeInteger(pointer.previous_seq) ? pointer.previous_seq : null, issued_at: pointer.issued_at,
    age_seconds: Number.isFinite(issued) ? Math.max(0, Math.round((input.now - issued) / 1000)) : null, pinned: pointer.pinned === true,
  });
  const { secret, provisional } = await pointerSecret(input.env, input.masterKey);
  base.provisional_signature = provisional;
  if (secret) {
    const expected = await buildPointer({ seq: pointer.seq, channel: CHANNEL, locale: LOCALE } as Snapshot, pointer.sha256, pointer.path, pointer.issued_at, null, secret);
    base.signature_ok = expected.signature === pointer.signature;
  }
  const file = pointer.path.startsWith(`${store.paths.root}snapshots/${CHANNEL}/${LOCALE}/`) ? await store.read(pointer.path) : null;
  base.hash_ok = !!file && await sha256Hex(file) === pointer.sha256;
  if (!file || !base.hash_ok) return base;
  let snapshot: Snapshot;
  try { snapshot = JSON.parse(dec.decode(file)) as Snapshot; } catch { return base; }
  base.contract_ok = pointer.contract === SNAPSHOT_CONTRACT && pointer.channel === CHANNEL && pointer.locale === LOCALE && snapshot.contract === SNAPSHOT_CONTRACT
    && snapshot.channel === CHANNEL && snapshot.locale === LOCALE && snapshot.seq === pointer.seq && snapshot.complete === true;
  base.products = Array.isArray(snapshot.products) ? snapshot.products.length : 0;
  const manifest = snapshot.market_release_manifest;
  base.manifest_ok = validMarketManifest(manifest);
  if (base.manifest_ok) {
    base.de = manifest!.releases.filter((r) => r.country_code === 'DE').map((r) => ({ id: r.commerce_hub_id, price: r.price !== null, uvp: r.display_uvp !== undefined, beauty_excluded: r.beauty_excluded === true, valid_until: r.valid_until }));
    base.releases_de = base.de.length;
    base.with_price = base.de.filter((r) => r.price).length;
    base.with_uvp = base.de.filter((r) => r.uvp).length;
    base.beauty_excluded = base.de.filter((r) => r.beauty_excluded).length;
  }
  if (base.signature_ok && base.hash_ok && base.contract_ok && base.manifest_ok) base.status = 'valid';
  return base;
}
