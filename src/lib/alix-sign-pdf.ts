// Builds the final signed Alix Sign PDF (offer + signature page) client-side.
import jsPDF from 'jspdf';
import { calcLineDiscount, hasAnyLineDiscount, lineDiscountLabel } from './sales/line-discount';
import { orderPurchasePrice } from './sales/order-purchase-price';
import { createPDF } from '@/lib/pdf-utils';
import autoTable from 'jspdf-autotable';
import alixLogo from '@/assets/alix-logo-gold.png';

type Snapshot = {
  offerNumber: string;
  offerDate?: string;
  validUntil?: string;
  notes?: string;
  customer?: any;
  lines: any[];
  totals: { net: number; tax: number; gross: number };
  payment: { type: string; price: number; down: number; term: number };
};

type Sig = {
  signerName: string;
  signerEmail: string;
  signerLocation: string;
  signedAt: Date;
  ipAddress?: string;
  userAgent?: string;
  signatureDataUrl: string;
  acceptedOffer: boolean;
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
  acceptedElectronicSignature: boolean;
  acceptedCreditCheck: boolean | null;
  requestId: string;
};

const fmtMoney = (n: number) =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n || 0);

export function buildSignedPdfBase64(snap: Snapshot, sig: Sig | null, opts?: { signatureOnly?: boolean }): string {
  const signatureOnly = !!(opts?.signatureOnly && sig);
  const doc = createPDF({ unit: 'mm', format: 'a4' });
  const PAGE_W = doc.internal.pageSize.getWidth();
  const PAGE_H = doc.internal.pageSize.getHeight();
  const LEFT = 18;
  const RIGHT = PAGE_W - 18;
  const CONTENT_W = RIGHT - LEFT;
  const logoW = 42;
  const logoH = 11;

  // ---------- Page 1+: Offer content ----------
  if (!signatureOnly) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 60, 110);
  doc.text('Angebot', LEFT, 25);
  try {
    doc.addImage(alixLogo, 'PNG', RIGHT - logoW, 14, logoW, logoH);
  } catch {
    // ignore logo rendering errors
  }
  doc.setFontSize(11);
  doc.setTextColor(60, 60, 60);
  doc.setFont('helvetica', 'normal');
  doc.text(`Nr. ${snap.offerNumber}`, LEFT, 32);
  if (snap.offerDate) doc.text(`Datum: ${new Date(snap.offerDate).toLocaleDateString('de-DE')}`, LEFT, 38);

  const c = snap.customer || {};
  let y = 50;
  doc.setFont('helvetica', 'bold');
  doc.text('Kunde', LEFT, y); y += 5;
  doc.setFont('helvetica', 'normal');
  if (c.company_name) { doc.text(String(c.company_name), LEFT, y); y += 5; }
  if (c.contact_name) { doc.text(String(c.contact_name), LEFT, y); y += 5; }
  if (c.email) { doc.text(String(c.email), LEFT, y); y += 5; }
  if (c.phone) { doc.text(String(c.phone), LEFT, y); y += 5; }

  const withDiscount = hasAnyLineDiscount(snap.lines || []);
  const body = (snap.lines || []).map((l, i) => {
    const d = calcLineDiscount({ ...l, quantity: l.quantity ?? 1 });
    return [
      String(i + 1),
      `${l.name || ''}${l.description ? '\n' + l.description : ''}`,
      String(l.quantity ?? 1),
      fmtMoney(Number(l.rate || 0)),
      ...(withDiscount ? [d.hasDiscount ? `${lineDiscountLabel(l, fmtMoney)}\n= ${fmtMoney(d.unitPrice)}` : '—'] : []),
      `${Number(l.tax_percentage || 0)}%`,
      fmtMoney(d.lineTotal),
    ];
  });

  autoTable(doc, {
    startY: y + 6,
    head: [['#', 'Position', 'Menge', 'Preis', ...(withDiscount ? ['Rabatt'] : []), 'MwSt', 'Summe']],
    body,
    theme: 'grid',
    headStyles: { fillColor: [183, 217, 255], textColor: [20, 60, 110], fontStyle: 'bold' },
    styles: { fontSize: 9, cellPadding: 2 },
    columnStyles: withDiscount
      ? { 0: { cellWidth: 10, halign: 'center' }, 2: { halign: 'right', cellWidth: 14 }, 3: { halign: 'right', cellWidth: 24 }, 4: { halign: 'right', cellWidth: 24 }, 5: { halign: 'right', cellWidth: 14 }, 6: { halign: 'right', cellWidth: 24 } }
      : { 0: { cellWidth: 10, halign: 'center' }, 2: { halign: 'right', cellWidth: 16 }, 3: { halign: 'right', cellWidth: 25 }, 4: { halign: 'right', cellWidth: 16 }, 5: { halign: 'right', cellWidth: 25 } },
    margin: { left: LEFT, right: PAGE_W - RIGHT },
  });

  let fy = (doc as any).lastAutoTable.finalY + 8;
  if (fy > PAGE_H - 70) { doc.addPage(); fy = 25; }
  const pay: any = snap.payment || {};
  const _disc = Math.max(0, Number(pay.discount) || 0);
  const _gross = Number(snap.totals.gross) || 0;
  const _final = Math.max(0, _gross - _disc);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
  if (_disc > 0) {
    doc.text('Zwischensumme:', 130, fy); doc.text(fmtMoney(_gross), RIGHT, fy, { align: 'right' });
    doc.text('Rabatt:', 130, fy + 5); doc.text(`-${fmtMoney(_disc)}`, RIGHT, fy + 5, { align: 'right' });
  } else {
    doc.text('Netto:', 130, fy); doc.text(fmtMoney(snap.totals.net), RIGHT, fy, { align: 'right' });
    doc.text('MwSt:', 130, fy + 5); doc.text(fmtMoney(snap.totals.tax), RIGHT, fy + 5, { align: 'right' });
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(20, 60, 110);
  doc.text('Gesamt:', 130, fy + 13); doc.text(fmtMoney(_final), RIGHT, fy + 13, { align: 'right' });
  if (_disc > 0) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60);
    doc.text('inkl. gesetzlicher MwSt.', RIGHT, fy + 18, { align: 'right' });
  }

  let py = fy + 26;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 60, 110);
  doc.text(`Zahlung: ${snap.payment.type}`, LEFT, py);
  doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 60, 60);
  py += 5;
  const _price = Number(snap.payment.price) || _gross || 0;
  const _down = Number(snap.payment.down) || 0;
  const _term = Number(snap.payment.term) || 0;
  const _base = Math.max(0, _price - _down - _disc);
  if (snap.payment.type === 'Direktkauf' || !snap.payment.type) {
    if (_down > 0) { doc.text(`Anzahlung: ${fmtMoney(_down)}`, LEFT, py); py += 5; }
    if (_disc > 0) { doc.text(`Rabatt: -${fmtMoney(_disc)}`, LEFT, py); py += 5; }
    doc.text(`Einmalzahlung: ${fmtMoney(_base > 0 ? _base : _final)}`, LEFT, py); py += 5;
  } else if (snap.payment.type === 'Miete') {
    const _rent = Math.max(0, Number(pay.rate) || 0);
    const _rest = Math.max(0, _price - _down - _rent * _term);
    if (_down > 0) { doc.text(`Kaution: ${fmtMoney(_down)}`, LEFT, py); py += 5; }
    doc.text(`Laufzeit: ${_term} Monate`, LEFT, py); py += 5;
    doc.text(`Monatliche Miete: ${fmtMoney(_rent)}`, LEFT, py); py += 5;
    doc.text(`Restwert der Maschine: ${fmtMoney(_rest)}`, LEFT, py); py += 5;
  } else {
    if (_down > 0) { doc.text(`Anzahlung: ${fmtMoney(_down)}`, LEFT, py); py += 5; }
    if (_disc > 0) { doc.text(`Rabatt: -${fmtMoney(_disc)}`, LEFT, py); py += 5; }
    doc.text(`Basis: ${fmtMoney(_base)}`, LEFT, py); py += 5;
    doc.text(`Laufzeit: ${_term} Monate`, LEFT, py); py += 5;
    const _rate = Number(pay.rate) > 0 ? Number(pay.rate) : (_term > 0 ? _base / _term : 0);
    doc.text(`Monatliche Rate: ${fmtMoney(_rate)}`, LEFT, py); py += 5;
  }
  if (snap.notes && String(snap.notes).trim()) {
    py += 4;
    if (py > PAGE_H - 30) { doc.addPage(); py = 25; }
    doc.setFont('helvetica', 'bold'); doc.setTextColor(20, 60, 110);
    doc.text('Anmerkungen / Bedingungen', LEFT, py); py += 5;
    doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 60, 60);
    doc.splitTextToSize(String(snap.notes), CONTENT_W).forEach((ln: string) => {
      if (py > PAGE_H - 15) { doc.addPage(); py = 25; }
      doc.text(ln, LEFT, py); py += 5;
    });
  }

  }

  // ---------- Signature page (nur beim signierten PDF) ----------
  if (sig) {
  if (!signatureOnly) doc.addPage();
  let sy = 25;
  try {
    doc.addImage(alixLogo, 'PNG', RIGHT - logoW, 14, logoW, logoH);
  } catch {
    // ignore logo rendering errors
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(20, 60, 110);
  doc.text('Alix Sign — Annahmeerklärung', LEFT, sy); sy += 10;
  doc.setDrawColor(20, 60, 110); doc.setLineWidth(0.5); doc.line(LEFT, sy, RIGHT, sy); sy += 8;

  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(40, 40, 40);
  const intro = `Hiermit nimmt der/die Unterzeichnende das Angebot ${snap.offerNumber} der Alix Lasers GmbH verbindlich an. Die Annahme erfolgt elektronisch über Alix Sign.`;
  doc.splitTextToSize(intro, CONTENT_W).forEach((ln: string) => { doc.text(ln, LEFT, sy); sy += 5; });
  sy += 4;

  const row = (k: string, v: string) => {
    doc.setFont('helvetica', 'bold'); doc.text(k, LEFT, sy);
    doc.setFont('helvetica', 'normal'); doc.text(v, LEFT + 55, sy);
    sy += 5;
  };
  row('Unterzeichner:', sig.signerName);
  row('E-Mail:', sig.signerEmail);
  row('Ort:', sig.signerLocation || '—');
  row('Datum / Uhrzeit:', sig.signedAt.toLocaleString('de-DE'));
  row('IP-Adresse:', sig.ipAddress || '—');
  row('Gerät / User-Agent:', (sig.userAgent || '—').slice(0, 80));
  row('Angebotsnummer:', snap.offerNumber);
  row('Gesamtbetrag:', fmtMoney(orderPurchasePrice(snap.totals.gross, (snap.payment as any)?.discount)));
  row('Zahlungsart:', snap.payment.type);
  row('Signatur-Request:', sig.requestId);
  sy += 4;

  doc.setFont('helvetica', 'bold'); doc.text('Zustimmungen:', LEFT, sy); sy += 6;
  doc.setFont('helvetica', 'normal');
  const chk = (v: boolean | null, label: string) => {
    const mark = v === true ? '[x]' : v === false ? '[ ]' : '[—]';
    doc.text(`${mark}  ${label}`, LEFT, sy); sy += 5;
  };
  chk(sig.acceptedOffer, 'Ich habe das Angebot gelesen und nehme es verbindlich an.');
  chk(sig.acceptedTerms, 'Ich akzeptiere die AGB und Vertragsbedingungen.');
  chk(sig.acceptedPrivacy, 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.');
  chk(sig.acceptedElectronicSignature, 'Ich bin mit der elektronischen Signatur über Alix Sign einverstanden.');
  if (sig.acceptedCreditCheck !== null) {
    chk(sig.acceptedCreditCheck, 'Ich bin mit einer Bonitäts- und Identitätsprüfung einverstanden.');
  }

  sy += 6;
  doc.setFont('helvetica', 'bold'); doc.text('Unterschrift:', LEFT, sy); sy += 4;
  try {
    doc.addImage(sig.signatureDataUrl, 'PNG', LEFT, sy, 70, 30);
  } catch { /* ignore */ }
  sy += 34;
  doc.setDrawColor(180, 180, 180); doc.line(LEFT, sy, LEFT + 70, sy); sy += 4;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(sig.signerName, LEFT, sy);

  // Footer note
  doc.setFontSize(8); doc.setTextColor(110, 110, 110);
  const foot = 'Dieses Dokument wurde elektronisch über Alix Sign unterzeichnet. Die Annahme des Angebots gilt als verbindliche Vertragserklärung.';
  doc.splitTextToSize(foot, CONTENT_W).forEach((ln: string, i: number) => {
    doc.text(ln, LEFT, PAGE_H - 12 + i * 4);
  });

  }

  // Page numbers
  const total = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text(signatureOnly
      ? `Angebot ${snap.offerNumber}  ·  Annahmeerklärung  ·  Alix Sign`
      : `Angebot ${snap.offerNumber}  ·  Seite ${i} von ${total}  ·  Alix Sign`, RIGHT, PAGE_H - 4, { align: 'right' });
  }

  const dataUri = doc.output('datauristring');
  const base64 = dataUri.split(',')[1] || '';
  return base64;
}

/** Angebots-PDF ohne Signaturseite – wird der Signatur-Einladung angehängt. */
export function buildOfferPdfBase64(snap: Snapshot): string {
  return buildSignedPdfBase64(snap, null);
}


/**
 * Unterschriebenes Dokument aus dem Original-Angebots-PDF (identisch zum
 * Angebotseditor) plus Annahmeerklärung – das Angebotsformular wird nicht neu gesetzt.
 */
export async function buildSignedPdfOnOfferBase64(offerPdf: ArrayBuffer, snap: Snapshot, sig: Sig): Promise<string> {
  const { PDFDocument } = await import('pdf-lib');
  const output = await PDFDocument.load(new Uint8Array(offerPdf));
  const signature = await PDFDocument.load(buildSignedPdfBase64(snap, sig, { signatureOnly: true }));
  const pages = await output.copyPages(signature, signature.getPageIndices());
  pages.forEach((page) => output.addPage(page));
  return output.saveAsBase64();
}
