/**
 * ALIX Commerce – Sammelfreigabe und Sammelsperre.
 * Kein eigener Schreibweg: je Gerät genau ein Aufruf derselben serverseitig geprüften Einzelentscheidung,
 * nacheinander. Der Server entscheidet und protokolliert jedes Gerät einzeln; abgelehnte Geräte werden übersprungen.
 */
import { CommerceDecisionError, toDecisionError, type CommerceAction } from './commerceDecision';
import type { CommerceRow } from './commerceReadiness';

export const BULK_CONFIRM_WORD: Record<CommerceAction, string> = { release: 'FREIGEBEN', hold: 'SPERREN' };
/** Diese Ablehnungen gelten für alle Geräte; danach wird kein weiteres Gerät mehr angefragt. */
const GLOBAL_STOP = new Set(['verified_super_admin_required', 'other_channel_activation_requires_review']);

/** Freigabe: lokal freigabefähig und im Shop noch nicht frei. Sperre: jedes Gerät mit Shop-Eintrag, das nicht bereits gesperrt ist. */
export function bulkCandidates(rows: CommerceRow[], action: CommerceAction): CommerceRow[] {
  const list = action === 'release'
    ? rows.filter(r => r.releasable && !r.ready)
    : rows.filter(r => r.hasChannel && (r.hold !== true || r.channelPublished));
  return [...list].sort((a, b) => (a.product.name ?? '').localeCompare(b.product.name ?? '', 'de'));
}

/** Geräte, die schon vor dem Lauf nicht freigabefähig sind; sie werden nie angefragt. */
export const notReleasableCount = (rows: CommerceRow[]) => rows.filter(r => !r.releasable && !r.ready).length;

export type BulkItem = { id: string; name: string; sku: string | null };
export type BulkSkip = BulkItem & { code: string; reason: string };
export type BulkReport = { action: CommerceAction; total: number; done: BulkItem[]; skipped: BulkSkip[]; stoppedBy: string | null };
export type BulkDeps = {
  decide: (row: CommerceRow, action: CommerceAction, confirm: boolean) => Promise<unknown>;
  getAal: () => Promise<string | null>;
};

const item = (r: CommerceRow): BulkItem => ({ id: r.product.id, name: r.product.name || 'Ohne Namen', sku: r.product.sku });

export async function runCommerceBulk(
  rows: CommerceRow[], action: CommerceAction, typed: string, deps: BulkDeps, onProgress?: (done: number, total: number) => void,
): Promise<BulkReport> {
  if (typed.trim() !== BULK_CONFIRM_WORD[action]) throw new CommerceDecisionError('confirmation_required');
  // Ohne bestätigten zweiten Faktor entsteht kein einziger Aufruf; der Server prüft Rolle und Faktor je Gerät erneut.
  if (await deps.getAal() !== 'aal2') throw new CommerceDecisionError('verified_super_admin_required');
  const report: BulkReport = { action, total: rows.length, done: [], skipped: [], stoppedBy: null };
  for (const [index, row] of rows.entries()) {
    if (report.stoppedBy) {
      report.skipped.push({ ...item(row), code: 'not_attempted', reason: 'Nicht mehr ausgeführt, weil der Lauf vorher abgebrochen wurde.' });
    } else {
      try { await deps.decide(row, action, true); report.done.push(item(row)); }
      catch (e) {
        const err = toDecisionError(e);
        report.skipped.push({ ...item(row), code: err.code, reason: err.message });
        if (GLOBAL_STOP.has(err.code)) report.stoppedBy = err.code;
      }
    }
    onProgress?.(index + 1, rows.length);
  }
  return report;
}

export function bulkSummary(report: BulkReport): string {
  const verb = report.action === 'release' ? 'freigegeben' : 'gesperrt';
  return `${report.done.length} ${verb} · ${report.skipped.length} übersprungen`;
}
