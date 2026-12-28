export const COMPLETE_ACTION = 'einzelpruefung_abgeschlossen';
export function canComplete(input: { evidence: string; note: string; laterPaymentsChecked: boolean }): boolean {
  return input.evidence.trim().length >= 5 && input.evidence.length <= 1000 &&
    input.note.trim().length >= 10 && input.note.length <= 3000 && input.laterPaymentsChecked === true;
}
/** A statement in review is released for manual allocation only once its original is archived and a reason is given. */
export function canRelease(imp: { status?: string | null; file_path?: string | null }, note: string): boolean {
  return imp.status === 'pruefung_erforderlich' && !!imp.file_path && note.trim().length >= 10 && note.length <= 3000;
}
/** The documented confirmation of a complete reconciliation needs a real period, the evidence and a reason. */
export function canConfirmCoverage(input: { from: string; to: string; evidence: string; note: string }): boolean {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  return day.test(input.from) && day.test(input.to) && input.from <= input.to &&
    input.evidence.trim().length >= 10 && input.evidence.length <= 1000 && input.note.trim().length >= 10 && input.note.length <= 3000;
}
