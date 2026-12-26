// GEMOCKT: rendert mit dem unveränderten bestehenden Renderer (eanamnese-api/pdf.ts) ausschließlich im internen Mustermodus.
// Musterbelegnummer, künstlicher Empfänger; nichts wird gebucht, gespeichert oder versendet.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'npm:pdf-lib@1.17.1';
import { createInvoicePdf, SAMPLE_HEADING, type InvoicePdf } from '../../../supabase/functions/eanamnese-api/pdf.ts';
import { invoiceLine, periodPrice } from '../src/pricing.ts';
import { receiveContract } from '../src/core.ts';
import { world } from './memory_store.ts';
import { contractEvent, CUSTOMERS } from './helpers.ts';

async function text(pdf: Uint8Array): Promise<{ pages: number; flat: string }> {
  const doc = await PDFDocument.load(pdf);
  const latin = new TextDecoder('windows-1252');
  const out: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    for (const ref of contents instanceof PDFArray ? contents.asArray() : [contents]) {
      const stream = ref instanceof PDFRawStream ? ref : doc.context.lookup(ref as never);
      if (!(stream instanceof PDFRawStream)) continue;
      const source = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      for (const m of source.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(latin.decode(Uint8Array.from(m[1].match(/../g)!.map((h) => parseInt(h, 16)))));
    }
  }
  return { pages: doc.getPageCount(), flat: out.join(' ').replace(/\s+/g, ' ') };
}

Deno.test('Muster-PDF (Mock): rabattierte PRO-Rate mit Artikel, Listenpreis, ausgewiesenem Rabatt und Status „bezahlt“ im Arbeitsspeicher', async () => {
  const w = world({ enabled: true, collection_enabled: true }, CUSTOMERS);
  await receiveContract(w.deps, contractEvent('pdf', 'booking-anamnesis', 'direct', '2027-01-15'), 'production', '2027-01-15');
  const p = w.period('pdf', '2027-01-15')!;
  assertEquals([p.payment, p.price.gross_minor, p.number], ['paid', 3386, 'RE-MOCK-0001']);
  const line = invoiceLine(periodPrice('booking-anamnesis', 'direct', 0)!, p.period_start, p.period_end);
  const model: InvoicePdf = {
    number: 'MUSTER-EA-SS-PRO-001', invoice_date: p.invoice_date, due_date: p.invoice_date, customer_name: 'Musterstudio (Test) GmbH', customer_number: 'KD-TEST-2001',
    billing_address: { address: 'Teststraße 1', zip: '00001', city: 'Teststadt', country: 'Deutschland' },
    line: { name: line.name, description: line.description, quantity: line.quantity, unit: line.unit, rate: line.rate, sku: line.sku },
    net: p.price.net_minor / 100, tax: p.price.tax_minor / 100, gross: p.price.gross_minor / 100,
  };
  const pdf = await createInvoicePdf(model, { mode: 'sample' });
  const { pages, flat } = await text(pdf);
  assertEquals(pages, 1);
  for (const needle of [SAMPLE_HEADING.replace('–', '-'), 'MUSTER-EA-SS-PRO-001', 'Art.-Nr. EA-PRO', '29,95', '1,50', '28,45', '5,41', '33,86', 'Rate 1 von 12', 'Selfservice-Rabatt']) {
    assert(flat.includes(needle) || flat.includes(needle.replace('-', '–')), `fehlt: ${needle}`);
  }
  // Im Muster keine Zahlungsaufforderung und keine Bankverbindung.
  assert(!/IBAN|BIC|überweisen/i.test(flat));
  if (Deno.env.get('EA_SS_WRITE_SAMPLE')) await Deno.writeFile(Deno.env.get('EA_SS_WRITE_SAMPLE')!, pdf);
});
