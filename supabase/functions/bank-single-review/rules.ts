export const COMPLETE_ACTION = 'einzelpruefung_abgeschlossen';
export function canComplete(input: { evidence: string; note: string; laterPaymentsChecked: boolean }): boolean {
  return input.evidence.trim().length >= 5 && input.evidence.length <= 1000 &&
    input.note.trim().length >= 10 && input.note.length <= 3000 && input.laterPaymentsChecked === true;
}
