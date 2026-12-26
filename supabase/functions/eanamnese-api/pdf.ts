import { CONFIRMED_INVOICE_COMPANY as ISSUER } from '../_shared/invoice-document-rules.ts';
import { PDFDocument, StandardFonts, degrees, rgb } from 'npm:pdf-lib@1.17.1';

export type InvoicePdf = {
  number: string; invoice_date: string; due_date: string; customer_name: string; customer_number: string;
  billing_address: Record<string, unknown> | null;
  line: { name: string; description: string; quantity?: number; unit?: string; rate?: number; sku?: string };
  net: number; tax: number; gross: number;
};

/** Spalten der einen Position: gespeicherte Menge, Einheit und Monatspreis; ohne diese Angaben wie bisher 1 × Nettobetrag. */
export function lineColumns(line: InvoicePdf['line'], net: number) {
  const quantity = typeof line.quantity === 'number' && line.quantity > 0 ? line.quantity : 1;
  const qty = quantity.toLocaleString('de-DE', { maximumFractionDigits: 4 });
  return {
    name: line.sku ? `${line.name} (Art.-Nr. ${line.sku})` : line.name,
    quantity: line.unit ? `${qty} ${line.unit}` : qty,
    rate: typeof line.rate === 'number' && line.rate > 0 ? line.rate : net,
  };
}

/**
 * Nur renderintern: 'sample' erzeugt einen Musterbeleg ohne Zahlungsaufforderung und ohne Bankverbindung.
 * Kein API-Parameter setzt diesen Modus; echte Rechnungen werden immer ohne Optionen ('normal') erzeugt.
 */
export type InvoicePdfOptions = { mode?: 'normal' | 'sample' };
export const SAMPLE_HEADING = 'MUSTERRECHNUNG – KEINE ZAHLUNG';
const SAMPLE_NUMBER = /^MUSTER-/;

/** Zeilenumbruch nach gemessener Schriftbreite: an Leerzeichen, überlange Wörter zeichenweise; nichts wird abgeschnitten. */
export function wrapLines(value: string, maxWidth: number, widthOf: (s: string) => number): string[] {
  const lines: string[] = [];
  let current = '';
  const push = () => { if (current) lines.push(current); current = ''; };
  for (const word of value.split(' ').filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (widthOf(candidate) <= maxWidth) { current = candidate; continue; }
    push();
    let rest = word;
    while (rest.length > 1 && widthOf(rest) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && widthOf(rest.slice(0, cut)) > maxWidth) cut--;
      lines.push(rest.slice(0, cut)); rest = rest.slice(cut);
    }
    current = rest;
  }
  push();
  return lines;
}

// Aufbau wie der reguläre Alix-Rechnungsbrief (gleiche Vorlage wie die Shopify-Rechnung); Beträge sind gespeicherte Werte.
export async function createInvoicePdf(d: InvoicePdf, options: InvoicePdfOptions = {}): Promise<Uint8Array> {
  const sample = options.mode === 'sample';
  // Ein Muster darf nie eine echte Belegnummer tragen.
  if (sample && !SAMPLE_NUMBER.test(d.number)) throw new Error('Musterbeleg benötigt eine Musterbelegnummer (MUSTER-…).');
  const label = sample ? 'Musterbeleg' : 'Rechnung';
  const doc = await PDFDocument.create();
  doc.setTitle(`${label} ${d.number}`); doc.setAuthor(ISSUER.name);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const response = await fetch('https://alixwork.de/__l5e/assets-v1/bd6a7a37-f311-4e47-8d59-177f546680e8/kontoauszug-vorlage.png', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Rechnungsvorlage nicht verfügbar.');
  const bg = await doc.embedPng(await response.arrayBuffer());
  const money = (n: number) => Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const date = (v: string) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
  const clean = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/–/g, '-').replace(/[^\x20-\x7E\xA0-\xFF€]/g, '?').trim();
  const mm = (n: number) => n * 72 / 25.4;
  const H = 841.89, left = mm(28), right = mm(195), BOTTOM = 256, ROW = 4.6;
  const ink = rgb(0.10, 0.10, 0.10), muted = rgb(0.43, 0.43, 0.43);
  let page = doc.addPage([595.28, H]);
  let pageNo = 0;
  let y = 0;
  const text = (value: unknown, x: number, top: number, size = 9, strong = false, alignRight = false, color = ink) => {
    const font = strong ? bold : normal; const str = clean(value);
    page.drawText(str, { x: alignRight ? x - font.widthOfTextAtSize(str, size) : x, y: H - mm(top), size, font, color });
  };
  const fit = (value: unknown, maxWidth: number, size: number, strong = false) => {
    const font = strong ? bold : normal; let str = clean(value);
    while (str.length > 1 && font.widthOfTextAtSize(str, size) > maxWidth) str = str.slice(0, -1);
    return str;
  };
  const rule = (top: number) => page.drawLine({ start: { x: left, y: H - mm(top) }, end: { x: right, y: H - mm(top) }, thickness: 0.5, color: rgb(0.84, 0.84, 0.84) });

  // Briefbogen und Fußzeile je Seite; Folgeseiten entstehen nur bei sehr langen Positionstexten.
  const startPage = () => {
    if (pageNo > 0) page = doc.addPage([595.28, H]);
    pageNo++;
    page.drawImage(bg, { x: 0, y: 0, width: 595.28, height: H });
    if (sample) page.drawText('MUSTER', { x: mm(52), y: mm(95), size: 110, font: bold, color: rgb(0.5, 0.5, 0.5), opacity: 0.1, rotate: degrees(45) });
    rule(263);
    text(ISSUER.name, left, 268, 7.5, true);
    text(`${ISSUER.street} · ${ISSUER.city}`, left, 273, 7, false, false, muted);
    text('Tel. +49 30 577 127 45 · Fax +49 30 577 127 46', left, 278, 7, false, false, muted);
    text('service@alix-lasers.com · USt-IdNr. DE321691012', left, 283, 7, false, false, muted);
    if (sample) {
      text('Muster · keine Zahlung', right, 268, 7.5, true, true);
    } else {
      text('Bankverbindung', right, 268, 7.5, true, true);
      text('Deutsche Bank', right, 273, 7, false, true, muted);
      text('IBAN DE07 1007 0100 0142 6600 00', right, 278, 7, false, true, muted);
      text('BIC DEUTDEBB101', right, 283, 7, false, true, muted);
    }
    text(`Geschäftsführerin: ${ISSUER.director} · ${ISSUER.court} · ${ISSUER.register}`, left, 287, 6, false, false, muted);
    text(`${label} ${d.number} · Seite ${pageNo}`, right, 293, 7, false, true, muted);
  };
  /** Reicht der Platz bis zur Fußzeile nicht, geht es auf einer Folgeseite weiter. */
  const ensure = (need: number) => { if (y + need > BOTTOM) { startPage(); y = 30; } };

  startPage();
  text(ISSUER.name, right, 26, 10, true, true);
  [ISSUER.street, ISSUER.city, 'Tel. +49 30 577 127 45', 'service@alix-lasers.com'].forEach((line, i) => text(line, right, 30.5 + i * 4.5, 8.5, false, true, muted));
  text(`${ISSUER.name} · ${ISSUER.street} · ${ISSUER.city}`, left, 42, 6.5, false, false, muted);
  const a = (d.billing_address ?? {}) as Record<string, unknown>;
  const address = [a.address || a.street || a.address1, a.street2 || a.address2, [a.zip || a.postal_code, a.city].filter(Boolean).join(' '), a.country].filter(Boolean);
  y = 50;
  text(fit(d.customer_name, mm(85), 11, true), left, y, 11, true); y += 5.5;
  for (const line of address.slice(0, 4)) { text(fit(line, mm(85), 9.5), left, y, 9.5, false, false, muted); y += 5; }

  y = 96;
  if (sample) {
    // Direkt gezeichnet, damit der Gedankenstrich der Musterüberschrift erhalten bleibt.
    page.drawText(SAMPLE_HEADING, { x: left, y: H - mm(y), size: 16, font: bold, color: ink }); y += 8;
    text(`Musterbeleg Nr. ${d.number} · Kennung: ${d.customer_number}`, left, y); y += 5;
    text(`Musterrechnungsdatum: ${date(d.invoice_date)}`, left, y); y += 10;
    text('Sehr geehrte Damen und Herren,', left, y, 10); y += 5.5;
    text('so sieht die Position einer Rechnung für die Nutzung von eAnamnese aus (Muster, keine Rechnung):', left, y); y += 9;
  } else {
    text(`Rechnung Nr. ${d.number}`, left, y, 16, true); y += 8;
    text(`Kundennummer: ${d.customer_number}`, left, y); y += 5;
    text(`Rechnungsdatum: ${date(d.invoice_date)} · Fällig am: ${date(d.due_date)}`, left, y); y += 10;
    text('Sehr geehrte Damen und Herren,', left, y, 10); y += 5.5;
    text(`für die Nutzung von eAnamnese berechnen wir Ihnen mit Rechnung ${d.number} vom ${date(d.invoice_date)}:`, left, y); y += 9;
  }

  page.drawRectangle({ x: left, y: H - mm(y + 3), width: right - left, height: mm(8), color: rgb(243 / 255, 240 / 255, 232 / 255) });
  text('Position', left + mm(2), y, 9, true);
  text('Menge', left + mm(96), y, 9, true, true);
  text('Einzelpreis', left + mm(122), y, 9, true, true);
  text('Betrag', right - mm(2), y, 9, true, true);
  y += 8;
  const cols = lineColumns(d.line, d.net);
  const quantity = clean(cols.quantity);
  text(quantity, left + mm(96), y, 9, false, true);
  text(money(cols.rate), left + mm(122), y, 9, false, true);
  text(money(d.net), right - mm(2), y, 9, false, true);
  // Positionsspalte endet mit festem Abstand vor der Mengenangabe; Name und Beschreibung brechen nur darin um.
  const width = (s: string) => normal.widthOfTextAtSize(s, 9);
  const column = Math.max(mm(40), Math.min(mm(78), mm(94) - width(quantity) - mm(4)));
  const rows = [
    ...wrapLines(clean(cols.name), column, width).map((line) => ({ line, color: ink })),
    ...wrapLines(clean(d.line.description), column, width).map((line) => ({ line, color: muted })),
  ];
  // Kurze Positionen behalten den bisherigen Aufbau (Name, Beschreibungszeile, Abstand).
  while (rows.length < 2) rows.push({ line: '', color: muted });
  rows.forEach((row, i) => {
    if (i > 0) { y += ROW; ensure(ROW); }
    text(row.line, left + mm(2), y, 9, false, false, row.color);
  });
  y += 7.6;
  rule(y - 1.5); y += 6;
  ensure(21);
  const total = (label: string, amount: number, strong = false) => {
    text(label, right - mm(55), y, strong ? 11 : 9.5, strong, true);
    text(money(amount), right - mm(2), y, strong ? 11 : 9.5, strong, true);
    y += strong ? 8 : 5.5;
  };
  total('Zwischensumme netto', d.net);
  total('Umsatzsteuer 19 %', d.tax);
  total('Gesamtbetrag', d.gross, true);
  y += 5;
  ensure(5);
  if (sample) {
    text('Dieses Dokument ist ein Muster und keine Rechnung. Es entsteht keine Forderung.', left, y, 9, true); y += 5;
    text('Die Beträge zeigen den Tarif beispielhaft; es wurde nichts gebucht oder versendet.', left, y, 9, false, false, muted);
  } else {
    text(`Bitte überweisen Sie ${money(d.gross)} bis zum ${date(d.due_date)} ohne Abzug auf die unten angegebene Bankverbindung.`, left, y); y += 5;
    text(`Verwendungszweck: ${d.number}`, left, y);
  }
  // Grußformel: üblicher Abstand, bei wenig Platz enger, sonst auf der Folgeseite.
  if (y + 30 <= BOTTOM) y += 23; else if (y + 17 <= BOTTOM) y += 10; else { startPage(); y = 30; }
  text('Mit freundlichen Grüßen', left, y, 10); y += 7;
  text('Alix Lasers Finance', left, y, 10, true);
  return doc.save();
}
