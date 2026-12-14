/** Confirmed legal identity only; tax IDs and bank details are deliberately not consolidated. */
export const CONFIRMED_INVOICE_COMPANY = {
  name: 'Alix Lasers GmbH', street: 'Zeppelinstraße 3', city: '12529 Schönefeld',
  country: 'Deutschland', registeredOffice: 'Schönefeld', court: 'Amtsgericht Charlottenburg',
  register: 'HRB 245388', director: 'Tran Thi Thuy Huong',
} as const;

/** Calendar dates use Berlin; audit timestamps remain UTC. */
export function invoiceToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function addInvoiceDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export type InvoiceTable = 'zoho_invoices' | 'zoho_recurring_invoices';
export function invoiceArchivePath(table: InvoiceTable, id: string): string {
  if (!['zoho_invoices', 'zoho_recurring_invoices'].includes(table) || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) throw new Error('Ungültige Rechnungskennung');
  return `invoice-archive/${table}/${id}/original.pdf`;
}
export function pdfBytes(content: string): Uint8Array {
  if (!content || content.length > 14_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(content) || content.length % 4) throw new Error('Rechnungs-PDF fehlt oder ist ungültig. Keine E-Mail versendet.');
  const bytes = Uint8Array.from(atob(content), c => c.charCodeAt(0));
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('Rechnungs-PDF fehlt oder ist ungültig. Keine E-Mail versendet.');
  return bytes;
}
export function pdfBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/**
 * Invoice sources a mail may reference. The Offene-Posten mirror has no stored original
 * and no raw_data, so it is access-checked through the caller but never archived.
 */
export type InvoiceMailSource = { table: InvoiceTable | 'zoho_unpaid_invoices'; columns: string; archive: boolean };
export function invoiceMailSource(table: unknown): InvoiceMailSource | null {
  if (table == null || table === '' || table === 'zoho_invoices') return { table: 'zoho_invoices', columns: 'id,raw_data,status', archive: true };
  if (table === 'zoho_recurring_invoices') return { table, columns: 'id,raw_data,status', archive: true };
  if (table === 'zoho_unpaid_invoices') return { table, columns: 'id,status', archive: false };
  return null;
}
