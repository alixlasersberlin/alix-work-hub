// Erzeugt zwei Musterbelege (Mustermodus, Musterbelegnummer, künstlicher Empfänger) mit dem echten Kartenrechnungs-Renderer und dem öffentlichen Briefbogen.
// Aufruf: deno run --allow-net=alixwork.de --allow-write=<Ordner> tools/sample_pdfs.ts <Ordner>
import { createCardInvoicePdf } from '../src/pdf_card.ts';
import { sampleDoc } from '../tests/pdf_card_test.ts';
const dir = Deno.args[0];
await Deno.writeFile(`${dir}/Muster_Kartenrechnung_EA-PRO_bezahlt_rabattiert.pdf`, await createCardInvoicePdf(sampleDoc('booking-anamnesis', 'direct', 0, { number: 'MUSTER-EA-SS-PRO-001' }), { sample: true }));
await Deno.writeFile(`${dir}/Muster_Kartenrechnung_EA-TERM-PLUS_ausstehend.pdf`, await createCardInvoicePdf(sampleDoc('booking', 'free_start', 0, { number: 'MUSTER-EA-SS-TERM-002', payment: 'open', paid_on: null, invoice_date: '2027-02-28', period_start: '2027-02-28', period_end: '2027-03-30' }), { sample: true }));
