import { CONFIRMED_INVOICE_COMPANY as ISSUER } from '../_shared/invoice-document-rules.ts';
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1';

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

// Aufbau wie der reguläre Alix-Rechnungsbrief (gleiche Vorlage wie die Shopify-Rechnung); Beträge sind gespeicherte Werte.
export async function createInvoicePdf(d: InvoicePdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Rechnung ${d.number}`); doc.setAuthor(ISSUER.name);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const response = await fetch('https://alixwork.de/__l5e/assets-v1/bd6a7a37-f311-4e47-8d59-177f546680e8/kontoauszug-vorlage.png', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Rechnungsvorlage nicht verfügbar.');
  const bg = await doc.embedPng(await response.arrayBuffer());
  const money = (n: number) => Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const date = (v: string) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
  const clean = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/–/g, '-').replace(/[^\x20-\x7E\xA0-\xFF€]/g, '?').trim();
  const mm = (n: number) => n * 72 / 25.4;
  const H = 841.89, left = mm(28), right = mm(195);
  const ink = rgb(0.10, 0.10, 0.10), muted = rgb(0.43, 0.43, 0.43);
  const page = doc.addPage([595.28, H]);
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

  page.drawImage(bg, { x: 0, y: 0, width: 595.28, height: H });
  rule(263);
  text(ISSUER.name, left, 268, 7.5, true);
  text(`${ISSUER.street} · ${ISSUER.city}`, left, 273, 7, false, false, muted);
  text('Tel. +49 30 577 127 45 · Fax +49 30 577 127 46', left, 278, 7, false, false, muted);
  text('service@alix-lasers.com · USt-IdNr. DE321691012', left, 283, 7, false, false, muted);
  text('Bankverbindung', right, 268, 7.5, true, true);
  text('Deutsche Bank', right, 273, 7, false, true, muted);
  text('IBAN DE07 1007 0100 0142 6600 00', right, 278, 7, false, true, muted);
  text('BIC DEUTDEBB101', right, 283, 7, false, true, muted);
  text(`Geschäftsführerin: ${ISSUER.director} · ${ISSUER.court} · ${ISSUER.register}`, left, 287, 6, false, false, muted);
  text(`Rechnung ${d.number} · Seite 1`, right, 293, 7, false, true, muted);

  text(ISSUER.name, right, 26, 10, true, true);
  [ISSUER.street, ISSUER.city, 'Tel. +49 30 577 127 45', 'service@alix-lasers.com'].forEach((line, i) => text(line, right, 30.5 + i * 4.5, 8.5, false, true, muted));
  text(`${ISSUER.name} · ${ISSUER.street} · ${ISSUER.city}`, left, 42, 6.5, false, false, muted);
  const a = (d.billing_address ?? {}) as Record<string, unknown>;
  const address = [a.address || a.street || a.address1, a.street2 || a.address2, [a.zip || a.postal_code, a.city].filter(Boolean).join(' '), a.country].filter(Boolean);
  let y = 50;
  text(fit(d.customer_name, mm(85), 11, true), left, y, 11, true); y += 5.5;
  for (const line of address.slice(0, 4)) { text(fit(line, mm(85), 9.5), left, y, 9.5, false, false, muted); y += 5; }

  y = 96;
  text(`Rechnung Nr. ${d.number}`, left, y, 16, true); y += 8;
  text(`Kundennummer: ${d.customer_number}`, left, y); y += 5;
  text(`Rechnungsdatum: ${date(d.invoice_date)} · Fällig am: ${date(d.due_date)}`, left, y); y += 10;
  text('Sehr geehrte Damen und Herren,', left, y, 10); y += 5.5;
  text(`für die Nutzung von eAnamnese berechnen wir Ihnen mit Rechnung ${d.number} vom ${date(d.invoice_date)}:`, left, y); y += 9;

  page.drawRectangle({ x: left, y: H - mm(y + 3), width: right - left, height: mm(8), color: rgb(243 / 255, 240 / 255, 232 / 255) });
  text('Position', left + mm(2), y, 9, true);
  text('Menge', left + mm(96), y, 9, true, true);
  text('Einzelpreis', left + mm(122), y, 9, true, true);
  text('Betrag', right - mm(2), y, 9, true, true);
  y += 8;
  const cols = lineColumns(d.line, d.net);
  text(cols.quantity, left + mm(96), y, 9, false, true);
  text(money(cols.rate), left + mm(122), y, 9, false, true);
  text(money(d.net), right - mm(2), y, 9, false, true);
  text(fit(cols.name, mm(78), 9), left + mm(2), y); y += 4.6;
  text(fit(d.line.description, mm(78), 9), left + mm(2), y, 9, false, false, muted); y += 7.6;
  rule(y - 1.5); y += 6;
  const total = (label: string, amount: number, strong = false) => {
    text(label, right - mm(55), y, strong ? 11 : 9.5, strong, true);
    text(money(amount), right - mm(2), y, strong ? 11 : 9.5, strong, true);
    y += strong ? 8 : 5.5;
  };
  total('Zwischensumme netto', d.net);
  total('Umsatzsteuer 19 %', d.tax);
  total('Gesamtbetrag', d.gross, true);
  y += 5;
  text(`Bitte überweisen Sie ${money(d.gross)} bis zum ${date(d.due_date)} ohne Abzug auf die unten angegebene Bankverbindung.`, left, y); y += 5;
  text(`Verwendungszweck: ${d.number}`, left, y); y += 23;
  text('Mit freundlichen Grüßen', left, y, 10); y += 7;
  text('Alix Lasers Finance', left, y, 10, true);
  return doc.save();
}
