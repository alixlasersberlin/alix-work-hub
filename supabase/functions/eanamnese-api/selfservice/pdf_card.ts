// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/pdf_card.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// NICHT BEREITGESTELLT. Rechnungs-PDF für Kartenzahlung über eAnamnese (B1): Listenpreis, ausgewiesener vertraglicher Rabatt, USt,
// Aussteller laut gespeichertem Vertrag (neu: Medi Metropole GmbH; Bestand: Alix Lasers GmbH), eindeutiger Zahlungsstand – und nie eine Überweisungsaufforderung oder Bankverbindung.
// Der bestehende Renderer (eanamnese-api/pdf.ts) bleibt unverändert; von dort wird nur der Zeilenumbruch gelesen.
import { PDFDocument, StandardFonts, degrees, rgb } from 'npm:pdf-lib@1.17.1';
import { issuerOf } from './issuer.ts';
import { wrapLines } from '../pdf.ts';
import type { InvoiceDocument } from './core.ts';

export const LETTERHEAD_URL = 'https://alixwork.de/__l5e/assets-v1/bd6a7a37-f311-4e47-8d59-177f546680e8/kontoauszug-vorlage.png';
export const SAMPLE_HEADING = 'MUSTERRECHNUNG – KEINE ZAHLUNG';
export type CardPdfOptions = {
  /** Briefbogen als PNG; null = ohne Briefbogen (Tests ohne Netz). Standard: derselbe öffentliche Briefbogen wie der bestehende Renderer. */
  letterhead?: Uint8Array | null;
  /** Nur für Musterbelege: Wasserzeichen und Musterüberschrift; verlangt eine Musterbelegnummer (MUSTER-…). */
  sample?: boolean;
};
export const paymentWording = (d: Pick<InvoiceDocument, 'payment' | 'paid_on'>, date: (v: string) => string) => d.payment === 'paid' && d.paid_on
  ? { state: 'paid' as const, head: `BEZAHLT per Karte am ${date(d.paid_on)}`, lines: ['Der Rechnungsbetrag ist vollständig beglichen. Es ist keine Zahlung mehr erforderlich.'] }
  : { state: 'pending' as const, head: 'ZAHLUNG AUSSTEHEND – Einzug per Karte', lines: ['Der Rechnungsbetrag wird von der in Ihrem eAnamnese-Konto hinterlegten Karte eingezogen.', 'Eine Überweisung ist nicht vorgesehen und nicht erforderlich.'] };

export async function createCardInvoicePdf(d: InvoiceDocument, options: CardPdfOptions = {}): Promise<Uint8Array> {
  const sample = options.sample === true;
  // Der Aussteller kommt ausschließlich aus dem Beleg (gespeicherter Vertrag); eine unbekannte Kennung ergibt keinen Beleg, nie einen Rückfall.
  const ISSUER = issuerOf(d.issuer_code);
  if (!ISSUER) throw new Error('Aussteller des Belegs unbekannt.');
  if (sample && !/^MUSTER-/.test(d.number)) throw new Error('Musterbeleg benötigt eine Musterbelegnummer (MUSTER-…).');
  if (!sample && /^MUSTER-/.test(d.number)) throw new Error('Musterbelegnummer nur im Mustermodus.');
  const label = sample ? 'Musterbeleg' : 'Rechnung';
  const doc = await PDFDocument.create();
  doc.setTitle(`${label} ${d.number}`); doc.setAuthor(ISSUER.name);
  const normal = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let png = options.letterhead;
  // Der vorhandene Briefbogen gehört der Alix Lasers GmbH: Belege anderer Aussteller entstehen ohne ihn (kein Abruf).
  if (!ISSUER.letterhead) png = null;
  if (png === undefined) {
    const response = await fetch(LETTERHEAD_URL, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Rechnungsvorlage nicht verfügbar.');
    png = new Uint8Array(await response.arrayBuffer());
  }
  const bg = png ? await doc.embedPng(png) : null;
  const money = (minor: number) => `${minor < 0 ? '-' : ''}${Math.floor(Math.abs(minor) / 100).toLocaleString('de-DE')},${String(Math.abs(minor) % 100).padStart(2, '0')} €`;
  const date = (v: string) => `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}`;
  const lastDay = (endExclusive: string) => new Date(Date.parse(`${endExclusive}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const clean = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/–/g, '-').replace(/[^\x20-\x7E\xA0-\xFF€]/g, '?').trim();
  const mm = (n: number) => n * 72 / 25.4;
  const H = 841.89, left = mm(28), right = mm(195), BOTTOM = 256, ROW = 4.6;
  const ink = rgb(0.10, 0.10, 0.10), muted = rgb(0.43, 0.43, 0.43);
  let page = doc.addPage([595.28, H]), pageNo = 0, y = 0;
  const text = (value: unknown, x: number, top: number, size = 9, strong = false, alignRight = false, color = ink) => {
    const font = strong ? bold : normal, str = clean(value);
    page.drawText(str, { x: alignRight ? x - font.widthOfTextAtSize(str, size) : x, y: H - mm(top), size, font, color });
  };
  const rule = (top: number) => page.drawLine({ start: { x: left, y: H - mm(top) }, end: { x: right, y: H - mm(top) }, thickness: 0.5, color: rgb(0.84, 0.84, 0.84) });
  const startPage = () => {
    if (pageNo > 0) page = doc.addPage([595.28, H]);
    pageNo++;
    if (bg) page.drawImage(bg, { x: 0, y: 0, width: 595.28, height: H });
    if (sample) page.drawText('MUSTER', { x: mm(52), y: mm(95), size: 110, font: bold, color: rgb(0.5, 0.5, 0.5), opacity: 0.1, rotate: degrees(45) });
    rule(263);
    text(ISSUER.name, left, 268, 7.5, true);
    text(`${ISSUER.street} · ${ISSUER.city} · ${ISSUER.country}`, left, 273, 7, false, false, muted);
    text(ISSUER.fax ? `Tel. ${ISSUER.phone} · Fax ${ISSUER.fax}` : `Tel. ${ISSUER.phone}`, left, 278, 7, false, false, muted);
    text(`${ISSUER.email} · USt-IdNr. ${ISSUER.vatId}`, left, 283, 7, false, false, muted);
    // Bewusst keine Kontoangaben: diese Rechnung wird ausschließlich per Karte beglichen.
    text(sample ? 'Muster · keine Zahlung' : 'Zahlungsart', right, 268, 7.5, true, true);
    text('Kartenzahlung über eAnamnese', right, 273, 7, false, true, muted);
    text('Keine Überweisung erforderlich', right, 278, 7, false, true, muted);
    // Vertretungsangabe nur, wenn sie für diesen Aussteller bestätigt vorliegt (nie erfunden).
    text(`${ISSUER.director ? `${ISSUER.directorTitle ?? 'Geschäftsführerin'}: ${ISSUER.director} · ` : ''}${ISSUER.court} · ${ISSUER.register}`, left, 287, 6, false, false, muted);
    text(`${label} ${d.number} · Seite ${pageNo}`, right, 293, 7, false, true, muted);
  };
  const ensure = (need: number) => { if (y + need > BOTTOM) { startPage(); y = 30; } };

  startPage();
  text(ISSUER.name, right, 26, 10, true, true);
  [ISSUER.street, `${ISSUER.city} · ${ISSUER.country}`, `Tel. ${ISSUER.phone}`, ...(ISSUER.fax ? [`Fax ${ISSUER.fax}`] : []), ISSUER.email].forEach((line, i) => text(line, right, 30.5 + i * 4.5, 8, false, true, muted));
  text(`${ISSUER.name} · ${ISSUER.street} · ${ISSUER.city}`, left, 42, 6.5, false, false, muted);
  const a = (d.billing_address ?? {}) as Record<string, unknown>;
  const address = [a.address || a.street || a.address1, a.street2 || a.address2, [a.zip || a.postal_code, a.city].filter(Boolean).join(' '), a.country].filter(Boolean);
  const width = (s: string) => normal.widthOfTextAtSize(s, 9);
  y = 50;
  for (const line of wrapLines(clean(d.customer_name), mm(85), (s) => bold.widthOfTextAtSize(s, 11)).slice(0, 2)) { text(line, left, y, 11, true); y += 5.5; }
  for (const line of address.slice(0, 4)) { text(wrapLines(clean(line), mm(85), (s) => normal.widthOfTextAtSize(s, 9.5))[0] ?? '', left, y, 9.5, false, false, muted); y += 5; }

  y = 96;
  if (sample) { page.drawText(SAMPLE_HEADING, { x: left, y: H - mm(y), size: 16, font: bold, color: ink }); y += 8; text(`Musterbeleg Nr. ${d.number}`, left, y); y += 5; }
  else { text(`Rechnung Nr. ${d.number}`, left, y, 16, true); y += 8; }
  text(`Kundennummer: ${d.customer_number}`, left, y); y += 5;
  text(`${sample ? 'Musterrechnungsdatum' : 'Rechnungsdatum'}: ${date(d.invoice_date)} · Leistungszeitraum: ${date(d.period_start)} - ${date(lastDay(d.period_end))}`, left, y); y += 5;
  text('Zahlungsart: Kartenzahlung über eAnamnese (Zahlungsabwicklung Stripe)', left, y); y += 10;
  text('Sehr geehrte Damen und Herren,', left, y, 10); y += 5.5;
  text(sample ? 'so sieht eine Rechnung für die Nutzung von eAnamnese bei Kartenzahlung aus (Muster, keine Rechnung):'
    : `für die Nutzung von eAnamnese berechnen wir Ihnen mit Rechnung ${d.number} vom ${date(d.invoice_date)}:`, left, y); y += 9;

  page.drawRectangle({ x: left, y: H - mm(y + 3), width: right - left, height: mm(8), color: rgb(243 / 255, 240 / 255, 232 / 255) });
  text('Position', left + mm(2), y, 9, true); text('Menge', left + mm(96), y, 9, true, true); text('Einzelpreis', left + mm(122), y, 9, true, true); text('Betrag', right - mm(2), y, 9, true, true);
  y += 8;
  const p = d.price;
  text('1 Monat', left + mm(96), y, 9, false, true); text(money(p.list_net_minor), left + mm(122), y, 9, false, true); text(money(p.list_net_minor), right - mm(2), y, 9, false, true);
  const column = mm(74);
  const rows = [
    ...wrapLines(clean(`${p.name} (Art.-Nr. ${p.sku})`), column, width).map((line) => ({ line, color: ink })),
    ...wrapLines(clean(`Vertragsmonat ${date(d.period_start)} - ${date(lastDay(d.period_end))} · Rate ${d.installment_no}`), column, width).map((line) => ({ line, color: muted })),
  ];
  rows.forEach((row, i) => { if (i > 0) { y += ROW; ensure(ROW); } text(row.line, left + mm(2), y, 9, false, false, row.color); });
  if (p.discounted && p.discount_net_minor > 0) {
    // Der Rabatt steht als eigene Zeile mit eigenem Betrag; der Listenpreis des Artikels bleibt sichtbar.
    y += 7; ensure(ROW);
    text(`Vertraglicher Selfservice-Rabatt 5 % (Rate ${d.installment_no} von 12)`, left + mm(2), y, 9);
    text(money(-p.discount_net_minor), right - mm(2), y, 9, false, true);
  }
  y += 7.6; rule(y - 1.5); y += 6; ensure(21);
  const total = (name: string, minor: number, strong = false) => {
    text(name, right - mm(55), y, strong ? 11 : 9.5, strong, true); text(money(minor), right - mm(2), y, strong ? 11 : 9.5, strong, true); y += strong ? 8 : 5.5;
  };
  total('Zwischensumme netto', p.net_minor); total('Umsatzsteuer 19 %', p.tax_minor); total('Gesamtbetrag', p.gross_minor, true);
  y += 5; ensure(22);
  const pay = paymentWording(d, date);
  page.drawRectangle({ x: left, y: H - mm(y + 5 + pay.lines.length * 5), width: right - left, height: mm(11 + pay.lines.length * 5), borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.6 });
  y += 2; text(sample ? `${pay.head} (Muster)` : pay.head, left + mm(3), y, 10.5, true); y += 6;
  for (const line of pay.lines) { text(line, left + mm(3), y, 9); y += 5; }
  y += 4;
  if (sample) { ensure(6); text('Dieses Dokument ist ein Muster und keine Rechnung. Es entsteht keine Forderung.', left, y, 9, true); y += 5; }
  if (y + 30 <= BOTTOM) y += 14; else if (y + 17 <= BOTTOM) y += 8; else { startPage(); y = 30; }
  text('Mit freundlichen Grüßen', left, y, 10); y += 7; text(ISSUER.signoff, left, y, 10, true);
  return doc.save();
}
