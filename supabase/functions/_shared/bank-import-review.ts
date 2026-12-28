/** An import awaiting review is bank evidence only, never a COLLECT payment. */
export function collectImportHeld(tx: { bank_import_id?: string | null; import?: { status: string } | null }): boolean {
  return !!tx.bank_import_id && (!tx.import || tx.import.status === 'pruefung_erforderlich');
}
