// ALIX Last Offer Management – PDFs im bestehenden Angebotsdesign (Briefbogen, Logo, Farben).
import autoTable from 'jspdf-autotable';
import { createPDF } from '@/lib/pdf-utils';
import templateAsset from '@/assets/angebot-template.jpg.asset.json';
import logoAsset from '@/assets/alix-logo-gold-angebot.png.asset.json';
import { fmtDate, fmtMoney } from './rules';
import type { LoOffer } from './view';

const cache: Record<string, string> = {};
async function dataUrl(url: string): Promise<string | null> {
  if (cache[url]) return cache[url];
  try {
    const blob = await (await fetch(url)).blob();
    const value: string = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string); r.onerror = reject; r.readAsDataURL(blob);
    });
    cache[url] = value;
    return value;
  } catch { return null; }
}

const LEFT = 30, RIGHT = 195, PAGE_W = 210, PAGE_H = 297, BLUE: [number, number, number] = [20, 60, 110];

async function base(isTest: boolean) {
  const doc = createPDF({ unit: 'mm', format: 'a4' });
  const [template, logo] = await Promise.all([dataUrl(templateAsset.url), dataUrl(logoAsset.url)]);
  const decorate = () => {
    if (template) doc.addImage(template, 'JPEG', 0, 0, PAGE_W, PAGE_H, undefined, 'FAST');
    if (logo) { const w = 79.4; doc.addImage(logo, 'PNG', RIGHT - w, 10, w, w * (347 / 1920), undefined, 'FAST'); }
    if (isTest) {
      doc.setFont('Inter', 'bold'); doc.setFontSize(46); doc.setTextColor(225, 190, 190);
      doc.text('MUSTER / TEST', 105, 160, { align: 'center', angle: 35 });
    }
  };
  decorate();
  return { doc, decorate };
}

export async function buildSpecialOfferPdf(lo: LoOffer, issuedBy: string): Promise<Blob> {
  const { doc, decorate } = await base(lo.is_test);
  const money = (n: unknown) => fmtMoney(n, lo.currency);
  doc.setFont('Inter', 'bold'); doc.setFontSize(15); doc.setTextColor(...BLUE);
  doc.text('LETZTES SONDERANGEBOT', LEFT, 50);
  doc.setFontSize(11); doc.setTextColor(170, 130, 40);
  doc.text('EXKLUSIVER SONDERPREIS', LEFT, 56);

  doc.setFont('Inter', 'normal'); doc.setFontSize(9.5); doc.setTextColor(60, 60, 60);
  let my = 66;
  const meta: [string, string][] = [
    ['Sonderangebot:', lo.lo_number], ['Zu Angebot:', lo.original_offer_number],
    ['Datum:', new Date(lo.created_at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })],
    ['Gültig bis:', fmtDate(lo.valid_until)], ['Ansprechpartner:', issuedBy],
  ];
  for (const [k, v] of meta) { doc.text(k, 125, my); doc.text(v, RIGHT, my, { align: 'right' }); my += 5; }

  doc.setTextColor(120, 120, 120); doc.setFontSize(8);
  doc.text('Alix Lasers GmbH · Zeppelinstraße 3 · 12529 Schönefeld-Waltersdorf', LEFT, 68);
  doc.setDrawColor(200, 200, 200); doc.line(LEFT, 70, LEFT + 80, 70);
  doc.setTextColor(30, 30, 30); doc.setFontSize(10.5);
  doc.text(doc.splitTextToSize(lo.customer_name || 'Kunde', 85), LEFT, 77);

  doc.setFontSize(10); doc.setTextColor(40, 40, 40);
  doc.text(doc.splitTextToSize(`zu Ihrem Angebot ${lo.original_offer_number} erhalten Sie hiermit unser letztes Sonderangebot. Positionen, Leistungen und Vertragsbedingungen bleiben unverändert; es ändert sich ausschließlich der Preis.`, RIGHT - LEFT), LEFT, 100);

  autoTable(doc, {
    startY: 114, margin: { left: LEFT, right: PAGE_W - RIGHT, top: 55, bottom: 35 },
    head: [['Pos.', 'Bezeichnung', 'Menge', 'Bisher netto', 'Sonderpreis netto']],
    body: (lo.lines ?? []).map((l: any, i: number) => [String(i + 1), String(l.name ?? ''), String(l.quantity ?? ''), money(l.oldNet), money(l.newNet)]),
    styles: { font: 'Inter', fontSize: 9, cellPadding: 2, textColor: [40, 40, 40] },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 12 }, 2: { cellWidth: 16, halign: 'right' }, 3: { cellWidth: 32, halign: 'right' }, 4: { cellWidth: 36, halign: 'right' } },
    willDrawPage: (d) => { if (d.pageNumber > 1) decorate(); },
  });
  let y = ((doc as any).lastAutoTable?.finalY ?? 130) + 8;
  if (y > 215) { doc.addPage(); decorate(); y = 60; }
  const row = (label: string, value: string, bold = false, color: [number, number, number] = [40, 40, 40]) => {
    doc.setFont('Inter', bold ? 'bold' : 'normal'); doc.setTextColor(...color);
    doc.text(label, 110, y); doc.text(value, RIGHT, y, { align: 'right' }); y += bold ? 7 : 5.5;
  };
  doc.setFontSize(10);
  row('Bisheriger Preis (brutto):', money(lo.old_gross));
  row('Zusatzrabatt (netto):', `- ${money(lo.extra_discount_net)}`);
  doc.setDrawColor(180, 180, 180); doc.line(110, y - 2, RIGHT, y - 2); y += 2;
  row('Sonderpreis netto:', money(lo.new_net));
  row('Umsatzsteuer:', money(lo.new_tax));
  doc.setFontSize(12);
  row('Sonderpreis brutto:', money(lo.new_gross), true, BLUE);
  doc.setFontSize(10.5);
  row('Ihre Ersparnis:', money(lo.savings_gross), true, [170, 130, 40]);

  y += 6;
  doc.setFont('Inter', 'normal'); doc.setFontSize(9.5); doc.setTextColor(40, 40, 40);
  doc.text(doc.splitTextToSize(`Dieses Sonderangebot gilt bis einschließlich ${fmtDate(lo.valid_until)}. Danach gilt wieder der Preis des Angebots ${lo.original_offer_number}. Alle übrigen Bedingungen des Angebots ${lo.original_offer_number} gelten unverändert fort.`, RIGHT - LEFT), LEFT, y);
  return doc.output('blob') as Blob;
}

/** Listen-PDF (Reaktivierungen, Kommunikationsverlauf, Wiedervorlagen, Statistik) im selben Design. */
export async function buildListPdf(title: string, subtitle: string, headers: string[], rows: unknown[][], isTest: boolean): Promise<Blob> {
  const { doc, decorate } = await base(isTest);
  doc.setFont('Inter', 'bold'); doc.setFontSize(15); doc.setTextColor(...BLUE);
  doc.text(title, LEFT, 50);
  doc.setFont('Inter', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
  doc.text(subtitle, LEFT, 56);
  autoTable(doc, {
    startY: 62, margin: { left: LEFT, right: PAGE_W - RIGHT, top: 55, bottom: 35 },
    head: [headers], body: rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c)))),
    styles: { font: 'Inter', fontSize: headers.length > 8 ? 5.5 : 8, cellPadding: 1.2, overflow: 'linebreak', textColor: [40, 40, 40] },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
    willDrawPage: (d) => { if (d.pageNumber > 1) decorate(); },
  });
  return doc.output('blob') as Blob;
}
