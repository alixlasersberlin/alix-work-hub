/** Statement states whose lines the nightly COLLECT match must never book. */
export const COLLECT_HELD_STATUSES = ['pruefung_erforderlich', 'freigegeben_manuell'];
/** An import in review, or released for manual allocation only, is bank evidence, never a COLLECT payment. */
export function collectImportHeld(tx: { bank_import_id?: string | null; import?: { status: string } | null }): boolean {
  return !!tx.bank_import_id && (!tx.import || COLLECT_HELD_STATUSES.includes(tx.import.status));
}
