// One-click pilot: a single explicit Super-Admin action renews backup/communication/simulation evidence and
// lifts the stop + sets pilot mode only when every step passed. Server RPCs still enforce all gates.
export const PILOT_PRODUCT_ID = '0ac184fb-54eb-497f-8d9d-8fe26bc5c770';
export const ONE_CLICK_CONFIRMATION = 'PILOT DE STARTEN';

// User decision 2026-11-29: no deep security scan and no restore test required before the pilot start.
// Fresh backup proof is renewed when older than this, because any product edit invalidates its context.
export const BACKUP_PROOF_MAX_AGE_MS = 6 * 3600e3;
export function backupProofFresh(proof: { at?: string; passed?: boolean } | null | undefined, now = Date.now()): boolean {
  const t = proof?.at ? Date.parse(proof.at) : NaN;
  return proof?.passed === true && Number.isFinite(t) && now - t < BACKUP_PROOF_MAX_AGE_MS;
}

export function stepPassed(result: unknown): boolean {
  const r = result as { passed?: unknown; checks?: { passed?: unknown }[] } | null;
  if (!r || r.passed !== true) return false;
  return !Array.isArray(r.checks) || r.checks.every(c => c?.passed === true);
}
