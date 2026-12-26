// NUR TEST: liest den gezeichneten Text eines mit pdf-lib erzeugten PDFs (Standardschrift, WinAnsi).
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'npm:pdf-lib@1.17.1';

export async function text(pdf: Uint8Array): Promise<{ pages: number; flat: string }> {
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
