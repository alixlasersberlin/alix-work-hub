import { csvCell as sharedCsvCell, spreadsheetText } from '../../supabase/functions/_shared/spreadsheet-cell';

/**
 * Spreadsheet-safe CSV cells: values starting with formula triggers (= + - @ tab CR)
 * are prefixed with an apostrophe so Excel/LibreOffice treat them as text, then quoted.
 */
export function neutralizeFormula(value: unknown): string {
  return spreadsheetText(value);
}

export function csvCell(value: unknown, delimiter = ';'): string {
  return sharedCsvCell(value, delimiter);
}

export function csvQuoted(value: unknown): string {
  return `"${neutralizeFormula(value).replace(/"/g, '""')}"`;
}
