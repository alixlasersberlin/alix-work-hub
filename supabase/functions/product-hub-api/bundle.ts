import type { OperatingGate } from '../_shared/ph-operating-mode.ts';

/** Bulk contract version; existing routes keep their unchanged responses. */
export const BUNDLE_CONTRACT = '1.2';
/** Reported only when the caller opts in with include_offline=1; default responses stay 1.2. */
export const BUNDLE_CONTRACT_OFFLINE = '1.3';
const GOVERNED = ['de', 'com'];

export type SyncScope =
  | { governed: false }
  | { governed: true; mode: 'blocked' | 'pilot' | 'full'; emergency_stopped: boolean; pilot_product_id: string | null };

/**
 * DE/COM receivers only pull (their direct-release endpoints are retired). User decision 2026-11-30:
 * every published, channel-active device may be synchronised there — including photos and removal of
 * switched-off devices — regardless of the PH2 pilot mode or emergency stop. The gate parameters stay in
 * the signature so the contract shape (sync_scope / sync_allowed) is unchanged for receivers.
 */
export function syncScope(_gate: OperatingGate | null, channel: string, _pilotHubId: string | null): SyncScope {
  if (!GOVERNED.includes(channel)) return { governed: false };
  return { governed: true, mode: 'full', emergency_stopped: false, pilot_product_id: null };
}

export function syncAllowed(_gate: OperatingGate | null, channel: string, _productUuid: string): boolean | null {
  if (!GOVERNED.includes(channel)) return null;
  return true;
}

/** Same channel rule as the existing media/documents subroutes: empty list = all channels. */
export function forChannel<T extends { channels?: string[] | null }>(rows: T[], channel: string | null): T[] {
  return rows.filter((r) => !channel || (r.channels || []).length === 0 || (r.channels || []).includes(channel));
}

export function groupBy<T extends Record<string, any>>(rows: T[], key: string): Record<string, Omit<T, typeof key>[]> {
  const out: Record<string, any[]> = {};
  for (const r of rows) {
    const { [key]: k, ...rest } = r;
    (out[k] ??= []).push(rest);
  }
  return out;
}

/** v1.3 opt-in: classification of products that are NOT in `products` (never public content). */
export type OfflineState = 'offline' | 'not_released';
export function offlineState(p: { status?: string | null }): OfflineState {
  return p.status === 'published' ? 'offline' : 'not_released';
}

/** Minimal, content-free status entry; versions fall back to updated_at when no signal exists yet. */
export function offlineEntry(
  p: { id: string; alix_product_id: string; slug: string | null; status: string | null; updated_at: string | null },
  channel: string, gate: OperatingGate | null, version: string | null,
) {
  return {
    alix_product_id: p.alix_product_id, slug: p.slug, channel,
    state: offlineState(p), online: false as const,
    sync_allowed: syncAllowed(gate, channel, p.id),
    product_version: version ?? p.updated_at, updated_at: p.updated_at,
  };
}
