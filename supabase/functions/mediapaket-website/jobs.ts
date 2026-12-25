import { lockActive, type WebsiteState } from '../_shared/mediapaket-website.ts';

export const SYNC_WINDOW_MS = 14 * 24 * 3600_000;
export const SYNC_BATCH = 25;
/** Which packages the background job touches: open builds (bounded in age and count) and confirmed builds without an invoice. */
export const DOMAIN_WINDOW_MS = 30 * 24 * 3600_000;
export const DOMAIN_BATCH = 10;
export function backgroundTargets(rows: { mpId: string; state: WebsiteState }[], now: number): { sync: string[]; bill: string[]; domains: string[] } {
  const open = rows.filter(({ state: s }) => !!s.project?.id && !!s.message?.id && (s.status === 'building' || s.status === 'awaiting_input')
    && now - Date.parse(s.message.sent_at) < SYNC_WINDOW_MS)
    .sort((a, b) => Date.parse(a.state.last_sync ?? '1970-01-01') - Date.parse(b.state.last_sync ?? '1970-01-01'));
  // Reserved addresses not yet confirmed live: read-only status checks, oldest check first, bounded in age and count.
  const domains = rows.filter(({ state: s }) => !!s.domain && s.domain.status !== 'live' && !!s.project?.id && !lockActive(s, now) && now - Date.parse(s.domain.reserved_at) < DOMAIN_WINDOW_MS)
    .sort((a, b) => Date.parse(a.state.domain!.checked_at ?? '1970-01-01') - Date.parse(b.state.domain!.checked_at ?? '1970-01-01'));
  return {
    domains: domains.slice(0, DOMAIN_BATCH).map((r) => r.mpId),
    sync: open.slice(0, SYNC_BATCH).map((r) => r.mpId),
    bill: rows.filter(({ state: s }) => s.status === 'built' && !!s.project?.id && !!s.built_at && s.billing?.status !== 'active' && s.billing?.status !== 'blocked').map((r) => r.mpId),
  };
}

/** A failed background check withdraws the stored verification only when Lovable rejected the access or its contract.
 *  A timeout or outage says nothing about the authorization, so it must not block staff until the next hour. */
export function checkFailureIsDefinite(kind: string | null): boolean {
  return kind === 'auth' || kind === 'contract' || kind === 'reauthorize' || kind === 'not_configured';
}
