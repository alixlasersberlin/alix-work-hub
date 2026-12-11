import { invoiceArchivePath, pdfBytes, pdfBase64, type InvoiceTable } from './invoice-document-rules.ts';
export async function readInvoicePdf(db: any, table: InvoiceTable, id: string): Promise<string | null> {
  const result = await db.storage.from('order-invoices').download(invoiceArchivePath(table, id));
  if (result.data) return pdfBase64(new Uint8Array(await result.data.arrayBuffer()));
  if (result.error && !(String(result.error.statusCode) === '404' || /not found|does not exist/i.test(result.error.message))) throw new Error('Original-PDF konnte nicht gelesen werden.');
  return null;
}
/** Insert-only, first successful archive wins even with concurrent callers. */
export async function preserveInvoicePdf(db: any, table: InvoiceTable, id: string, content: string): Promise<string> {
  const bytes = pdfBytes(content);
  const existing = await readInvoicePdf(db, table, id);
  if (existing) return existing;
  const result = await db.storage.from('order-invoices').upload(invoiceArchivePath(table, id), bytes, { contentType: 'application/pdf', upsert: false });
  if (result.error) {
    const winner = await readInvoicePdf(db, table, id);
    if (winner) return winner;
    throw new Error('Original-PDF konnte nicht gespeichert werden. Keine E-Mail versendet.');
  }
  return content;
}
