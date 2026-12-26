// Kartenrechnung als PDF (B1): echter Renderer src/pdf_card.ts, ohne Netz (ohne Briefbogen). Künstliche Daten, nichts wird gebucht oder versendet.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { createCardInvoicePdf } from '../src/pdf_card.ts';
import { invoiceMailText } from '../src/outbound.ts';
import { periodPrice } from '../src/pricing.ts';
import type { InvoiceDocument } from '../src/core.ts';
import { text } from './pdf_text.ts';
import { ISSUERS, mailSender, SELF_SERVICE_MAIL_SENDER } from '../src/issuer.ts';

export const sampleDoc = (code: string, mode: 'direct' | 'free_start', k: number, over: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  invoice_id: 'x', order_id: 'ord-muster', number: 'RE-2027-01-0001', invoice_date: '2027-01-15', period_start: '2027-01-15', period_end: '2027-02-15', installment_no: k + 1,
  price: periodPrice(code, mode, k)!, customer_name: 'Musterstudio (Test) GmbH', customer_number: 'KD-TEST-2001',
  billing_address: { address: 'Teststraße 1', zip: '00001', city: 'Teststadt', country: 'Deutschland' }, recipient: 'rechnung@musterstudio.example', payment: 'paid', paid_on: '2027-01-15', simulation: false, ...over,
});
const FORBIDDEN = /IBAN|BIC|Bankverbindung|Deutsche Bank|überweisen Sie|Verwendungszweck|Fällig am/i;

Deno.test('Kartenrechnung bezahlt: Listenpreis, ausgewiesener Rabatt, USt, Aussteller, „BEZAHLT per Karte“ – keine Überweisungsaufforderung, keine Bankverbindung', async () => {
  const { pages, flat } = await text(await createCardInvoicePdf(sampleDoc('booking-anamnesis', 'direct', 0), { letterhead: null }));
  assertEquals(pages, 1);
  for (const needle of ['Rechnung Nr. RE-2027-01-0001', 'Kundennummer: KD-TEST-2001', 'Art.-Nr. EA-PRO', '1 Monat', '29,95', 'Vertraglicher Selfservice-Rabatt 5 % (Rate 1 von 12)', '-1,50', '28,45', 'Umsatzsteuer 19 %', '5,41', '33,86',
    'BEZAHLT per Karte am 15.01.2027', 'keine Zahlung mehr erforderlich', 'Alix Lasers GmbH', 'Zeppelinstraße 3', '12529 Schönefeld-Waltersdorf', 'Deutschland', '+49 30 577 127 45', '+49 30 577 127 46', 'help@alix-operation.de', 'Amtsgericht Berlin-Charlottenburg', 'HRB 245388', 'USt-IdNr. DE321691012', 'Geschäftsführerin: Tran Thi Thuy Huong', 'Leistungszeitraum: 15.01.2027 - 14.02.2027', 'Kartenzahlung über eAnamnese']) assert(flat.includes(needle), `fehlt: ${needle}`);
  assert(!/Buchsbaumweg|12357 Berlin|service@alix-lasers.com/.test(flat));
  assertEquals(SELF_SERVICE_MAIL_SENDER, { from: 'Alix Lasers GmbH <help@alix-operation.de>', reply_to: 'help@alix-operation.de' });
  assert(flat.includes('PRO Paket') && flat.includes('eAnamnese Plus'), 'vollständiger Artikelname');
  assert(!FORBIDDEN.test(flat) && !/AUSSTEHEND/.test(flat));
});

Deno.test('Kartenrechnung ausstehend: „ZAHLUNG AUSSTEHEND – Einzug per Karte“, regulärer Preis ohne Rabattzeile, weiterhin kein Überweisungsaufruf', async () => {
  for (const payment of ['open', 'requires_action', 'failed', 'hold'] as const) {
    const { pages, flat } = await text(await createCardInvoicePdf(sampleDoc('booking', 'free_start', 0, { payment, paid_on: null, number: 'RE-2027-04-0007' }), { letterhead: null }));
    assertEquals(pages, 1);
    for (const needle of ['ZAHLUNG AUSSTEHEND', 'Einzug per Karte', 'Eine Überweisung ist nicht vorgesehen', '19,95', '3,79', '23,74', 'Art.-Nr. EA-TERM-PLUS']) assert(flat.includes(needle), `fehlt: ${needle}`);
    assert(!FORBIDDEN.test(flat) && !/BEZAHLT|Selfservice-Rabatt/.test(flat), payment);
  }
});

Deno.test('Kartenrechnung: alle drei Tarife × rabattiert/regulär stimmen mit der Preisberechnung überein; Musterbeleg nur mit Musterbelegnummer; Mailtext ohne Überweisungsaufruf', async () => {
  const eur = (m: number) => `${Math.floor(m / 100)},${String(m % 100).padStart(2, '0')}`;
  for (const code of ['booking', 'anamnesis', 'booking-anamnesis']) for (const [mode, k] of [['direct', 11], ['direct', 12], ['free_start', 0]] as const) {
    const d = sampleDoc(code, mode, k), { flat } = await text(await createCardInvoicePdf(d, { letterhead: null }));
    for (const m of [d.price.list_net_minor, d.price.net_minor, d.price.tax_minor, d.price.gross_minor]) assert(flat.includes(eur(m)), `${code} ${mode} ${k}: ${eur(m)}`);
    assertEquals(flat.includes('Selfservice-Rabatt'), mode === 'direct' && k < 12);
  }
  await assertRejects(() => createCardInvoicePdf(sampleDoc('booking', 'direct', 0), { letterhead: null, sample: true }));
  await assertRejects(() => createCardInvoicePdf(sampleDoc('booking', 'direct', 0, { number: 'MUSTER-1' }), { letterhead: null }));
  const sample = await text(await createCardInvoicePdf(sampleDoc('booking', 'direct', 0, { number: 'MUSTER-EA-SS-001' }), { letterhead: null, sample: true }));
  assert(sample.flat.includes('MUSTERRECHNUNG') && sample.flat.includes('keine Rechnung') && !FORBIDDEN.test(sample.flat));
  for (const d of [sampleDoc('booking', 'direct', 0), sampleDoc('booking', 'direct', 1, { payment: 'open', paid_on: null })]) {
    const m = invoiceMailText(d);
    assert(!/überweisen Sie|IBAN|Bankverbindung/i.test(m.text) && (d.payment === 'paid' ? /per Karte bezahlt/ : /Karte eingezogen/).test(m.text));
  }
});

Deno.test('Kartenrechnung der Medi Metropole GmbH (neue Verträge): eigene Firmenangaben und eigene Nummer, kein Alix-Bezug, keine erfundene Vertretungs- oder Faxangabe; Bestandsbeleg bleibt Alix Lasers GmbH; unbekannter Aussteller ergibt keinen Beleg', async () => {
  const d = sampleDoc('booking-anamnesis', 'direct', 0, { issuer_code: 'MM', number: 'RE-MMTEST-2027-01-900001', customer_number: 'MMTEST-KD-2027-00001' });
  // Auch ohne Angabe zum Briefbogen wird für Medi Metropole nie der Alix-Briefbogen abgerufen (der Test hat kein Netz).
  const { pages, flat } = await text(await createCardInvoicePdf(d));
  assertEquals(pages, 1);
  for (const needle of ['Rechnung Nr. RE-MMTEST-2027-01-900001', 'Kundennummer: MMTEST-KD-2027-00001', 'Medi Metropole GmbH', 'Geschäftsführung: Huong Tran', 'Lilienthalstraße 4', '12529 Schönefeld-Waltersdorf', 'Deutschland', '+49 30 577 127 42',
    'support@medi-metropole.de', 'USt-IdNr. DE353962891', 'Amtsgericht Charlottenburg', 'HRB 239565 B', '29,95', '-1,50', '28,45', 'Umsatzsteuer 19 %', '5,41', '33,86', 'BEZAHLT per Karte am 15.01.2027']) assert(flat.includes(needle), `fehlt: ${needle}`);
  assert(!/Alix|Zeppelinstraße|DE321691012|HRB 245388|help@alix-operation\.de|Geschäftsführerin|Fax|Tran Thi/.test(flat), 'kein Bezug zur Alix Lasers GmbH, keine nicht gelieferten Angaben');
  assert(!FORBIDDEN.test(flat));
  assertEquals(mailSender(ISSUERS.MM), { from: 'Medi Metropole GmbH <support@medi-metropole.de>', reply_to: 'support@medi-metropole.de' });
  const mail = invoiceMailText(d);
  assert(mail.text.endsWith('Medi Metropole GmbH') && !/Alix/.test(mail.text + mail.subject));
  // Bestand: ohne Ausstellerfeld bleibt der Beleg bei der Alix Lasers GmbH.
  const legacy = await text(await createCardInvoicePdf(sampleDoc('booking', 'direct', 0), { letterhead: null }));
  assert(legacy.flat.includes('Alix Lasers GmbH') && !legacy.flat.includes('Medi Metropole'));
  await assertRejects(() => createCardInvoicePdf(sampleDoc('booking', 'direct', 0, { issuer_code: 'XX' as never }), { letterhead: null }), Error, 'Aussteller');
});
