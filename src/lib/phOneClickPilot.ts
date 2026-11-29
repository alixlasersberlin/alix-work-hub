// One-click DE pilot: a single explicit Super-Admin action renews DE evidence and
// lifts the stop + sets pilot mode only when every step passed. Server RPCs still enforce all gates.
export const PILOT_PRODUCT_ID = '0ac184fb-54eb-497f-8d9d-8fe26bc5c770';
export const ONE_CLICK_CONFIRMATION = 'PILOT DE STARTEN';

export type SecuritySummary = { scanStatus?: string; deduplicationComplete?: boolean; blockers: number } | null | undefined;

export function securityAccepted(s: SecuritySummary): boolean {
  return !!s && s.scanStatus === 'complete' && s.deduplicationComplete === true && s.blockers === 0;
}

export function stepPassed(result: unknown): boolean {
  const r = result as { passed?: unknown; checks?: { passed?: unknown }[] } | null;
  if (!r || r.passed !== true) return false;
  return !Array.isArray(r.checks) || r.checks.every(c => c?.passed === true);
}
