import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { appendOfferTerms } from './append-offer-terms';

describe('AGB am Ende des Angebots-PDFs', () => {
  it('hängt alle AGB-Seiten in Originalreihenfolge hinter alle Angebotsseiten', async () => {
    const offer = await PDFDocument.create();
    offer.addPage([400, 600]); offer.addPage([410, 600]);
    const terms = await PDFDocument.create();
    for (let i = 0; i < 14; i++) terms.addPage([595 + i, 842]);
    const original = new Uint8Array(await offer.save()).buffer;
    const result = await appendOfferTerms(original, new Uint8Array(await terms.save()).buffer);
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('Invalid blob'));
      reader.onerror = reject;
      reader.readAsArrayBuffer(result);
    });
    const combined = await PDFDocument.load(bytes);
    expect(combined.getPages().map(page => page.getWidth())).toEqual([400, 410, ...Array.from({ length: 14 }, (_, i) => 595 + i)]);
    expect((await PDFDocument.load(original)).getPageCount()).toBe(2);
  });
});