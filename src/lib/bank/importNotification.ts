import type { ParsedTx, ParseResult } from './types';
import { isReturnDebit } from './parse';
import { statementScope } from './statementScope';

export function importReviewSummary(result: ParseResult, rows: ParsedTx[], duplicates: Set<number>, review: Set<number>, fileName = '') {
  return {
    rows: rows.length, duplicates: duplicates.size, invalid: rows.filter(t => t.invalid).length,
    reviewRows: review.size, returnDebits: rows.filter(isReturnDebit).length,
    parserWarnings: result.warnings.length, requiresReview: result.requiresReview,
    partial: !statementScope(fileName, result.format).complete,
  };
}
export async function bankFileFingerprint(file: File): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}