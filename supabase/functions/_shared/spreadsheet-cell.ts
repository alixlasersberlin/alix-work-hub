/** Preserve stored text, but make formula-looking spreadsheet text literal. */
export function spreadsheetText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const text = value instanceof Date ? value.toISOString()
    : typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  return /^[\s\u0000-\u001f]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)
    ? `'${text}` : text;
}

/** Semicolon/comma compatible escaping, including carriage returns. */
export function csvCell(value: unknown, delimiter = ';'): string {
  const text = spreadsheetText(value);
  return /["\r\n]/u.test(text) || text.includes(delimiter) || text.startsWith("'")
    ? `"${text.replace(/"/g, '""')}"` : text;
}