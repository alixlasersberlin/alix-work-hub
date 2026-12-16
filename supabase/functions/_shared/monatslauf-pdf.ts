import { CONFIRMED_INVOICE_COMPANY as ISSUER } from './invoice-document-rules.ts';
import { PDFDocument, StandardFonts, rgb, degrees, type PDFFont } from 'npm:pdf-lib@1.17.1';
import { dateDe, euro } from './monatslauf-rules.ts';

// Nachbau der vom Nutzer gelieferten Belegvorlagen (docs/monatslauf/vorlage_*.html, A4-Canvas 1024 × 1448 px).
export type BelegData = {
  documentType: 'ratenabrechnung' | 'rechnung_mwst';
  number: string;
  date: string;
  dueDate: string;
  contract: string;
  customer: { name: string; street: string; zipCity: string; country: string };
  gross: number;
  net: number;
  tax: number;
};

// Maße aus dem gelieferten Muster-PDF abgeleitet: Canvas mit ca. 9,7 pt Rand, 0,5615 pt je px.
const W = 595.28, H = 841.89, S = 0.5615, OX = 9.6, OY = 9.7;
const PT = 1.3333 * S;                                 // CSS-pt → PDF-pt
// Helvetica/Times sind schmaler als DejaVu im Muster; Faktoren gleichen die Textbreite an.
const SANS_F = 1.1, SERIF_F = 1.25;
const X = (px: number) => OX + px * S;
const Y = (px: number) => H - (OY + px * S);
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
// Echte Logodatei (dieselbe wie auf den Anzahlungsrechnungen); bei Abrufproblemen bleibt der Text-Schriftzug.
export const LOGO_URL = 'https://alixwork.de/__l5e/assets-v1/62ec35b5-5b0b-42a6-b4cd-28fa1a1135db/alix-logo-gold-pdf.png';
let logoCache: Promise<Uint8Array | null> | null = null;
function loadLogo(): Promise<Uint8Array | null> {
  logoCache ??= fetch(LOGO_URL, { signal: AbortSignal.timeout(8000) })
    .then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null))
    .catch(() => null)
    .then((bytes) => { if (!bytes) logoCache = null; return bytes; });
  return logoCache;
}

const clean = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7E\xA0-\xFF€]/g, '?').trim();

export function addressLines(addr: any, fallbackCountry = 'Deutschland') {
  const a = addr && typeof addr === 'object' ? addr : {};
  const street = [a.address || a.street || a.address1 || a.line1, a.street2 || a.address2].map((x: unknown) => clean(x)).filter(Boolean).join(', ');
  const zipCity = [clean(a.zip || a.postal_code || a.zipcode), clean(a.city)].filter(Boolean).join(' ');
  const country = clean(a.country) || (a.country_code === 'AT' ? 'Österreich' : fallbackCountry);
  return { street, zipCity, country };
}

export async function createBelegPdf(d: BelegData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${d.documentType === 'rechnung_mwst' ? 'Rechnung' : 'Ratenabrechnung'} ${d.number}`);
  doc.setAuthor('Alix Lasers GmbH');
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const page = doc.addPage([W, H]);

  const text = (value: string, xPx: number, baselinePx: number, sizeCssPt: number, font: PDFFont = sans, color = hex('#222222'), align: 'left' | 'right' = 'left', spacing = 0) => {
    const str = clean(value);
    const size = sizeCssPt * PT * (font === serif ? SERIF_F : SANS_F);
    const width = font.widthOfTextAtSize(str, size) + spacing * Math.max(0, str.length - 1);
    let x = align === 'right' ? X(xPx) - width : X(xPx);
    if (!spacing) { page.drawText(str, { x, y: Y(baselinePx), size, font, color }); return; }
    for (const ch of str) { page.drawText(ch, { x, y: Y(baselinePx), size, font, color }); x += font.widthOfTextAtSize(ch, size) + spacing; }
  };
  const rect = (x: number, top: number, w: number, h: number, fill?: string, border?: string) =>
    page.drawRectangle({ x: X(x), y: Y(top + h), width: w * S, height: h * S, color: fill ? hex(fill) : undefined, borderColor: border ? hex(border) : undefined, borderWidth: border ? 0.6 : 0 });
  const hline = (x1: number, x2: number, top: number, color: string, t = 0.6) =>
    page.drawLine({ start: { x: X(x1), y: Y(top) }, end: { x: X(x2), y: Y(top) }, thickness: t, color: hex(color) });

  // Seitenleiste mit senkrechtem Schriftzug
  rect(0, 49, 49, 1350, '#3FA2F7');
  page.drawText('ALIX LASERS', { x: X(44), y: Y(1348), size: 30 * S * SANS_F, font: bold, color: rgb(1, 1, 1), rotate: degrees(90) });

  const L = 107, R = 965;
  // Logo und Titel
  const logoBytes = await loadLogo();
  const logo = logoBytes ? await doc.embedPng(logoBytes).catch(() => null) : null;
  if (logo) {
    const wPx = 254, hPx = wPx * logo.height / logo.width;
    page.drawImage(logo, { x: X(L), y: Y(108), width: wPx * S, height: hPx * S });
  } else {
    text('ALIX LASERS', L, 99, 24.5, bold, hex('#1C7FD6'), 'left', 1 * S);
    const logoW = (bold.widthOfTextAtSize('ALIX LASERS', 24.5 * PT * SANS_F) + 10 * S) / S;
    text('®', L + logoW + 3, 86, 9, bold, hex('#1C7FD6'));
  }
  hline(L, L + 254, 145, '#BBBBBB');
  text(d.documentType === 'rechnung_mwst' ? 'RECHNUNG' : 'RATENABRECHNUNG', L + 302, 153, 17.4, sans, hex('#333333'), 'left', 1 * S);

  // Rechnungsadresse
  text('Rechnungsadresse', L, 220, 11);
  const addr = [d.customer.street, d.customer.zipCity, d.customer.country].filter(Boolean);
  text(d.customer.name, L, 247, 11, bold);
  addr.forEach((line, i) => text(line, L, 266 + i * 19, 11));

  // Belegdaten-Tabelle
  const mx = 553, mw = 412, kw = 198, rh = 36;
  const meta: [string, string][] = [
    ['Belegnummer', d.number], ['Belegdatum', dateDe(d.date)], ['Bedingungen', 'Alix Sofort'],
    ['Fälligkeitsdatum', dateDe(d.dueDate)], ['Vertrag', d.contract],
  ];
  meta.forEach(([k, v], i) => {
    const top = 204 + i * rh;
    rect(mx, top, kw, rh, '#F2F2F2', '#D7D7D7');
    rect(mx + kw, top, mw - kw, rh, undefined, '#D7D7D7');
    text(k, mx + 12, top + 23, 10.3);
    text(v, mx + kw + 12, top + 23, 10.3);
  });

  // Positionstabelle
  const it = 449, hh = 42, rowH = 64, nw = 67;
  rect(L, it, nw, hh, '#EDEDED', '#E2E2E2');
  rect(L + nw, it, (R - L) - nw, hh, '#EDEDED', '#E2E2E2');
  text('#', L + 14, it + 27, 11, bold);
  text('Artikel & Beschreibung', L + nw + 14, it + 27, 11, bold);
  rect(L, it + hh, nw, rowH, undefined, '#E2E2E2');
  rect(L + nw, it + hh, (R - L) - nw, rowH, undefined, '#E2E2E2');
  text('1', L + nw / 2 - 3, it + hh + 26, 11, sans, hex('#333333'));
  text(`Monatliche Ratenzahlung aus ${d.contract}`, L + nw + 14, it + hh + 26, 11, sans, hex('#555555'));
  text('Vielen Dank - Alix Lasers', L + nw + 14, it + hh + 46, 11, sans, hex('#555555'));

  // Summen
  const tx = 519, tw = R - tx;
  const rows: [string, string, boolean][] = d.documentType === 'rechnung_mwst'
    ? [['Netto', euro(d.net), false], ['MwSt 19 %', euro(d.tax), false], ['Gesamt', euro(d.gross), false], ['Fälliger Saldo', euro(d.gross), true]]
    : [['Gesamt', euro(d.gross), false], ['Fälliger Saldo', euro(d.gross), true]];
  let top = 578;
  for (const [k, v, big] of rows) {
    const h = big ? 41 : 38;
    const size = big ? 12.9 : 11;
    text(k, tx + tw * 0.62 - 14, top + h / 2 + 6, size, bold, hex('#222222'), 'right');
    text(v, R - 14, top + h / 2 + 6, size, bold, hex('#222222'), 'right');
    hline(tx, R, top + h, '#D7D7D7');
    top += h;
  }

  let after = top;
  if (d.documentType === 'ratenabrechnung') {
    const ustTop = top + 49;
    const words = `Dieser Beleg ist keine Rechnung im Sinne des § 14 UStG. Die Umsatzsteuer ist im zugrunde liegenden Vertrag ${clean(d.contract)} ausgewiesen, der als Dauerrechnung gilt. Ein gesonderter Steuerausweis erfolgt daher nicht.`.split(' ');
    const size = 9.7 * PT * SANS_F, maxW = 609 * S;
    const label = 'Umsatzsteuer: ';
    const lines: string[] = [];
    let line = '';
    let firstOffset = bold.widthOfTextAtSize(label, size);
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      const limit = lines.length === 0 ? maxW - firstOffset : maxW;
      if (sans.widthOfTextAtSize(next, size) > limit && line) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    lines.forEach((l, i) => {
      const base = ustTop + 14 + i * 19.4;
      if (i === 0) {
        text(label, L, base, 9.7, bold, hex('#1C7FD6'));
        page.drawText(l, { x: X(L) + firstOffset, y: Y(base), size, font: sans, color: hex('#444444') });
      } else text(l, L, base, 9.7, sans, hex('#444444'));
    });
    after = ustTop + lines.length * 19.4;
  }

  // Unterschrift
  const sigLine = after + 58 + 44;
  hline(L, L + 219, sigLine, '#999999');
  text('Autorisierte Unterschrift', L, sigLine + 16, 11);

  // Fußzeile
  hline(L, R, 1326, '#CCCCCC');
  text(`${ISSUER.name}, ${ISSUER.street}, ${ISSUER.city}, Telefon 030-57712745 . ${ISSUER.court}`, L, 1344, 9.7, serif, hex('#333333'));
  text('HRB 245388 - DE 321691012 - Berliner Sparkasse -DE70 1005 0000 0191 1695 95- BELADEBEXXX', L, 1363, 9.7, serif, hex('#333333'));

  text(`Geschäftsführerin: ${ISSUER.director}`, L, 1382, 9.7, serif, hex('#333333'));
  return doc.save();
}

const BELEG_BUCKET = 'order-invoices';

/**
 * Liefert das eine gespeicherte Monatslauf-PDF eines Belegs. Fehlt es noch, wird es aus den
 * gespeicherten Belegdaten erzeugt und insert-only abgelegt; Versand und Download nutzen danach
 * dieselbe Datei. Bei gleichzeitigen Aufrufen gilt die zuerst gespeicherte Datei.
 */
export async function belegPdf(svc: any, inv: any): Promise<{ path: string; pdf: Uint8Array }> {
  const raw = inv.raw_data ?? {};
  const path = raw.pdf_path as string;
  const read = async () => {
    const stored = await svc.storage.from(BELEG_BUCKET).download(path);
    return stored.data ? new Uint8Array(await stored.data.arrayBuffer()) : null;
  };
  const existing = await read();
  if (existing) return { path, pdf: existing };
  const a = addressLines(inv.billing_address);
  const pdf = await createBelegPdf({
    documentType: raw.document_type === 'rechnung_mwst' ? 'rechnung_mwst' : 'ratenabrechnung',
    number: inv.invoice_number, date: inv.invoice_date, dueDate: inv.due_date ?? inv.invoice_date,
    contract: raw.contract_reference ?? inv.reference_number ?? '',
    customer: { name: inv.customer_name ?? '', ...a },
    gross: Number(inv.total), net: Number(raw.subtotal ?? inv.total), tax: Number(raw.tax_amount ?? 0),
  });
  const up = await svc.storage.from(BELEG_BUCKET).upload(path, pdf, { contentType: 'application/pdf', upsert: false });
  if (up.error) {
    const winner = await read();
    if (winner) return { path, pdf: winner };
    throw new Error('PDF konnte nicht gespeichert werden.');
  }
  return { path, pdf };
}
