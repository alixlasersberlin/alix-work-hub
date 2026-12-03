import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildSignedPdfOnOfferBase64 } from './alix-sign-pdf';

const snap: any = {
  offerNumber: 'ANG-2026-04751',
  customer: { company_name: 'Test' },
  lines: [{ name: 'Gerät', quantity: 1, unitPrice: 16900, taxRate: 19 }],
  totals: { net: 14201.68, tax: 2698.32, gross: 16900 },
  payment: { type: 'Miete', price: 16900, down: 3300, term: 36, rate: 119 },
};
const sig: any = {
  signerName: 'Marina Test', signerEmail: 'kunde@example.com', signerLocation: 'Berlin',
  signedAt: new Date('2026-12-03T20:00:00Z'), signatureDataUrl: '',
  acceptedOffer: true, acceptedTerms: true, acceptedPrivacy: true,
  acceptedElectronicSignature: true, acceptedCreditCheck: null, requestId: 'req-1',
};

describe('Unterschriebenes Alix-Sign-Dokument', () => {
  it('hängt nur die Annahmeerklärung an das Original-Angebot an und setzt das Formular nicht neu', async () => {
    const original = await PDFDocument.create();
    original.addPage([400, 600]);
    original.addPage([400, 600]);
    original.addPage([400, 600]);
    const b64 = await buildSignedPdfOnOfferBase64(new Uint8Array(await original.save()).buffer, snap, sig);
    const merged = await PDFDocument.load(b64);
    expect(merged.getPageCount()).toBe(4);
    expect(merged.getPage(0).getWidth()).toBe(400);
    expect(merged.getPage(2).getWidth()).toBe(400);
    expect(Math.round(merged.getPage(3).getWidth())).toBe(595);
  });
});
