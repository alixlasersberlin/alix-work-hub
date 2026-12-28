/** Vollständigkeit eines Kontoauszugs und Herkunft einer Buchungszeile.
 *  Dieselbe Regel gilt serverseitig in bank_financial_data_held(): nur ein vollständiger
 *  Kontoauszug belegt, dass bis zu seinem Enddatum kein weiterer Zahlungseingang fehlt. */
const COMPLETE_FORMATS = new Set(['csv', 'mt940', 'camt053']);
const PARTIAL_NAME = /((^|[^a-z])nur([^a-z]|$)|gefiltert|filter|teil|abgleich|abstimm)/i;

export interface StatementScope { complete: boolean; reason: string | null }

export function statementScope(fileName: string | null | undefined, format: string | null | undefined): StatementScope {
  const fmt = String(format ?? '').toLowerCase();
  if (!COMPLETE_FORMATS.has(fmt)) {
    return { complete: false, reason: 'Dieses Dateiformat gilt nicht als vollständiger Kontoauszug (nur CSV, MT940 oder CAMT.053).' };
  }
  if (PARTIAL_NAME.test(String(fileName ?? ''))) {
    return { complete: false, reason: 'Der Dateiname weist auf einen gefilterten oder Teil-Export hin.' };
  }
  return { complete: true, reason: null };
}

export const PARTIAL_STATEMENT_NOTICE =
  'Die Buchungen werden importiert, die Datei zählt aber nicht als aktueller vollständiger Kontoauszug: Mahnungen und Eskalationen bleiben gesperrt, bis ein vollständiger Auszug dieses Kontos vorliegt.';

/** Manuell erfasste Rücklastschrift ohne belegtes Bankkonto: Dokumentation, keine importierte Bankbewegung. */
export function isManualEntryWithoutAccount(tx: { bank_account_id?: string | null; bank_import_id?: string | null; raw_data?: unknown }): boolean {
  const source = (tx.raw_data as { source?: unknown } | null | undefined)?.source;
  return !tx.bank_account_id && !tx.bank_import_id && source === 'manual_return_debit';
}
export const MANUAL_ENTRY_LABEL = 'Manuell dokumentiert · Konto noch offen';
