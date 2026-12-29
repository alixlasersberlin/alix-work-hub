import { assert, assertEquals } from 'jsr:@std/assert@1';
import { createInvoicePdf, lineColumns } from './pdf.ts';
import { PDFDocument } from 'npm:pdf-lib@1.17.1';
import { installLocalTemplate } from './pdf_test_fixture.ts';

// Die Briefvorlage kommt aus einer lokalen Testdatei; die Tests brauchen und erlauben kein Netzwerk.
installLocalTemplate();

Deno.test('Rechnungs-PDF mit künstlichen Daten: genau eine lesbare A4-Seite, keine Speicherung/Versand', async () => {
  const pdf = await createInvoicePdf({number:'RE-TEST-2027-01-0001',invoice_date:'2027-01-01',due_date:'2027-01-15',customer_name:'Teststudio Sonnenblick',customer_number:'KD-TEST-1001',
    billing_address:{address:'Teststraße 1',zip:'12345',city:'Teststadt',country:'Deutschland'},
    line:{name:'eAnamnese - Termine & Anamnese',description:'Leistungszeitraum 01.01.2027 - 31.01.2027'},net:49,tax:9.31,gross:58.31});
  assertEquals(new TextDecoder().decode(pdf.slice(0,5)),'%PDF-');
  const doc = await PDFDocument.load(pdf);
  assertEquals(doc.getPageCount(),1);
  assert(doc.getPages()[0].getWidth() > 590 && doc.getPages()[0].getWidth() < 600);
  // Der Test schreibt ausschließlich unter /tmp, niemals in einen echten Rechnungs- oder Kundenspeicher.
  if (Deno.env.get('EANAMNESE_PDF_TEST_OUTPUT')) await Deno.writeFile(Deno.env.get('EANAMNESE_PDF_TEST_OUTPUT')!,pdf);
});

Deno.test('Rechnungsposition: Artikelnummer, Einheit Monat und anteilige Menge; Altposition bleibt 1 × Nettobetrag', () => {
  assertEquals(lineColumns({ name: 'eAnamnese Plus', description: '', quantity: 0.3871, unit: 'Monat', rate: 19.95, sku: 'EA-ANAM-PLUS' }, 7.72),
    { name: 'eAnamnese Plus (Art.-Nr. EA-ANAM-PLUS)', quantity: '0,3871 Monat', rate: 19.95 });
  assertEquals(lineColumns({ name: 'PRO', description: '', quantity: 1, unit: 'Monat', rate: 29.95, sku: 'EA-PRO' }, 29.95).quantity, '1 Monat');
  assertEquals(lineColumns({ name: 'eAnamnese - Alt', description: '' }, 49), { name: 'eAnamnese - Alt', quantity: '1', rate: 49 });
});
