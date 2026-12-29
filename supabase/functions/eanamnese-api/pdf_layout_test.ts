import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { createInvoicePdf, SAMPLE_HEADING, wrapLines, type InvoicePdf } from './pdf.ts';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'npm:pdf-lib@1.17.1';
import { installLocalTemplate, TEMPLATE_URL } from './pdf_test_fixture.ts';

// Die Briefvorlage kommt aus einer lokalen Testdatei; die Tests brauchen und erlauben kein Netzwerk.
const template = installLocalTemplate();

// Ausschließlich künstliche Daten; die Tests rendern lokal und buchen, speichern oder versenden nichts.
const PRO = 'PRO Paket – Online Terminplaner Studio & eAnamnese Plus';
const base: InvoicePdf = {
  number: 'RE-TEST-2027-01-0001', invoice_date: '2027-01-01', due_date: '2027-01-15', customer_name: 'Teststudio (künstlich)', customer_number: 'KD-TEST-1001',
  billing_address: { address: 'Teststraße 1', zip: '00000', city: 'Teststadt', country: 'Deutschland' },
  line: { name: PRO, description: 'Januar 2027; bis 5 Räume/5 Mitarbeitende', quantity: 1, unit: 'Monat', rate: 29.95, sku: 'EA-PRO' },
  net: 29.95, tax: 5.69, gross: 35.64,
};

/** Gezeichnete Textzeilen je Seite, in Zeichenreihenfolge, aus den Inhaltsströmen gelesen. */
async function pageTexts(pdf: Uint8Array): Promise<string[][]> {
  const doc = await PDFDocument.load(pdf);
  const latin = new TextDecoder('windows-1252');
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    const out: string[] = [];
    for (const ref of refs) {
      const stream = ref instanceof PDFRawStream ? ref : doc.context.lookup(ref as never);
      if (!(stream instanceof PDFRawStream)) continue;
      const source = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      for (const m of source.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
        out.push(latin.decode(Uint8Array.from(m[1].match(/../g)!.map((h) => parseInt(h, 16)))));
      }
    }
    return out;
  });
}
const flat = (pages: string[][]) => pages.flat().join(' ').replace(/\s+/g, ' ');

Deno.test('Zeilenumbruch: bricht an Leerzeichen, teilt überlange Wörter und verliert kein Zeichen', () => {
  const width = (s: string) => s.length;
  assertEquals(wrapLines('eins zwei drei vier', 9, width), ['eins zwei', 'drei vier']);
  assertEquals(wrapLines('kurz', 9, width), ['kurz']);
  assertEquals(wrapLines('', 9, width), []);
  const long = wrapLines('Abcdefghijklmnopqrstuvwxyz ende', 10, width);
  assert(long.every((l) => l.length <= 10));
  assertEquals(long.join(''), 'Abcdefghijklmnopqrstuvwxyzende');
});

Deno.test('Normale Rechnung: langer PRO-Artikelname vollständig, eine A4-Seite, Zahlungsangaben unverändert', async () => {
  const pages = await pageTexts(await createInvoicePdf(base));
  assertEquals(pages.length, 1);
  const all = flat(pages);
  assert(all.includes('PRO Paket - Online Terminplaner Studio & eAnamnese Plus (Art.-Nr. EA-PRO)'), all);
  assert(all.includes('Januar 2027; bis 5 Räume/5 Mitarbeitende'));
  assert(all.includes('1 Monat') && all.includes('29,95') && all.includes('5,69') && all.includes('35,64'));
  assert(all.includes('Rechnung Nr. RE-TEST-2027-01-0001') && all.includes('Fällig am: 15.01.2027'));
  assert(all.includes('Bitte überweisen Sie 35,64') && all.includes('Verwendungszweck: RE-TEST-2027-01-0001'));
  assert(all.includes('Bankverbindung') && all.includes('IBAN DE07 1007 0100 0142 6600 00') && all.includes('BIC DEUTDEBB101'));
  assert(!all.includes('MUSTER'));
});

Deno.test('Normale Rechnung: kurzer Artikel und Altposition bleiben einseitig mit Zahlungsangaben', async () => {
  const short = await pageTexts(await createInvoicePdf({ ...base, line: { name: 'eAnamnese Plus', description: 'Januar 2027', quantity: 0.3871, unit: 'Monat', rate: 19.95, sku: 'EA-ANAM-PLUS' }, net: 7.72, tax: 1.47, gross: 9.19 }));
  assertEquals(short.length, 1);
  assert(flat(short).includes('eAnamnese Plus (Art.-Nr. EA-ANAM-PLUS)') && flat(short).includes('0,3871 Monat') && flat(short).includes('IBAN DE07'));
  const legacy = await pageTexts(await createInvoicePdf({ ...base, line: { name: 'eAnamnese - Termine & Anamnese', description: 'Leistungszeitraum 01.01.2027 - 31.01.2027' }, net: 49, tax: 9.31, gross: 58.31 }));
  assertEquals(legacy.length, 1);
  assert(flat(legacy).includes('eAnamnese - Termine & Anamnese') && flat(legacy).includes('58,31') && flat(legacy).includes('Bitte überweisen Sie'));
});

Deno.test('Sehr lange Texte: nichts wird abgeschnitten, Überlauf geht geordnet auf eine Folgeseite', async () => {
  const words = Array.from({ length: 260 }, (_, i) => `Wort${i}`);
  const unbroken = 'X'.repeat(140);
  const pages = await pageTexts(await createInvoicePdf({ ...base, line: { ...base.line, name: `${PRO} ${unbroken}`, description: words.join(' ') } }));
  assert(pages.length >= 2, `Seiten: ${pages.length}`);
  const all = flat(pages);
  for (const w of words) assert(all.includes(w), w);
  assertEquals((pages.flat().join('').match(/X/g) ?? []).length, 140);
  assert(all.includes('Gesamtbetrag') && all.includes('35,64') && all.includes('Mit freundlichen Grüßen'));
  pages.forEach((p, i) => assert(p.join(' ').includes(`Seite ${i + 1}`) && p.join(' ').includes('IBAN DE07')));
});

Deno.test('Musterbeleg: Überschrift, vollständiger Artikel, keine Zahlungsaufforderung und keine Bankverbindung', async () => {
  const pages = await pageTexts(await createInvoicePdf({ ...base, number: 'MUSTER-EA-PRO-001', customer_name: 'Musterstudio (Test)', customer_number: 'MUSTER' }, { mode: 'sample' }));
  assertEquals(pages.length, 1);
  const all = flat(pages);
  assert(all.includes(SAMPLE_HEADING), all);
  assert(all.includes('PRO Paket - Online Terminplaner Studio & eAnamnese Plus (Art.-Nr. EA-PRO)'));
  assert(all.includes('29,95') && all.includes('5,69') && all.includes('35,64') && all.includes('1 Monat'));
  for (const banned of ['IBAN', 'BIC', 'DE07', 'Deutsche Bank', 'Bankverbindung', 'überweisen', 'Verwendungszweck', 'Fällig', 'Rechnung Nr.']) assert(!all.includes(banned), banned);
});

Deno.test('Musterbeleg ist nur mit Musterbelegnummer möglich; Standard bleibt die normale Rechnung', async () => {
  await assertRejects(() => createInvoicePdf(base, { mode: 'sample' }), Error, 'Musterbelegnummer');
  const all = flat(await pageTexts(await createInvoicePdf(base, {})));
  assert(all.includes('IBAN DE07') && !all.includes('MUSTER'));
});

Deno.test('Briefvorlage: genau ein Abruf der festgelegten Adresse je Beleg; nicht verfügbare Vorlage erzeugt keinen Beleg', async () => {
  template.calls.length = 0;
  const pdf = await createInvoicePdf(base);
  assertEquals(template.calls, [`GET ${TEMPLATE_URL}`]);
  const doc = await PDFDocument.load(pdf);
  assertEquals(doc.getPageCount(), 1);
  template.restore();
  for (const mode of ['unavailable', 'offline'] as const) {
    const broken = installLocalTemplate(mode);
    try {
      await assertRejects(() => createInvoicePdf(base), Error, mode === 'unavailable' ? 'Rechnungsvorlage nicht verfügbar.' : 'offline');
      assertEquals(broken.calls.length, 1);
    } finally { broken.restore(); }
  }
  installLocalTemplate();
});
