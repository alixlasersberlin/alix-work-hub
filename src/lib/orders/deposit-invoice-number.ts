/** Anzahlungsrechnung: Nummer beginnt mit „AZ" oder „Anzahlung" (Groß-/Kleinschreibung egal). */
export function isDepositInvoiceNumber(invoiceNumber: unknown): boolean {
  return typeof invoiceNumber === 'string' && /^(az|anzahlung)/i.test(invoiceNumber);
}
