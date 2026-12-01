import { PDFDocument } from 'pdf-lib';

/** Create an export copy; never overwrite the archived signed original. */
export async function appendOfferTerms(documentBytes: ArrayBuffer, termsBytes: ArrayBuffer): Promise<Blob> {
  const output = await PDFDocument.load(new Uint8Array(documentBytes));
  const terms = await PDFDocument.load(new Uint8Array(termsBytes));
  const pages = await output.copyPages(terms, terms.getPageIndices());
  pages.forEach(page => output.addPage(page));
  const bytes = await output.save();
  return new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' });
}