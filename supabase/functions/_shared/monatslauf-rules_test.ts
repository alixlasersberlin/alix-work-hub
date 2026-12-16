import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  addMonthsKeepDay, contractEnds, euro, firstSlotOnOrAfter, isRunDay, nextRunDay, raNumber,
  slotDay, splitGross, startNextDate, berlinToday, sendQueue,
} from './monatslauf-rules.ts';

Deno.test('S.Tetik: 1.427,18 brutto = 1.199,31 netto + 227,87 MwSt', () => {
  assertEquals(splitGross(1427.18), { gross: 1427.18, net: 1199.31, tax: 227.87 });
});

Deno.test('RA-Nummernkreis RA-JJJJ-MM-NNNN', () => {
  assertEquals(raNumber('2026-12-15', 1), 'RA-2026-12-0001');
});

Deno.test('Start ab 15.12.2026: Zahltag 15 → 15.12., Zahltag 1 → 01.01.2027, keine Nachberechnung', () => {
  assertEquals(startNextDate('2026-02-15', '2026-12-15'), '2026-12-15');
  assertEquals(startNextDate('2026-11-01', '2026-12-15'), '2027-01-01');
  assertEquals(startNextDate('2026-12-01', '2026-12-15'), '2027-01-01');
});

Deno.test('Andere Zahltage gehen auf den nächstliegenden 1./15.', () => {
  assertEquals(slotDay(7), 1);
  assertEquals(slotDay(8), 15);
  assertEquals(slotDay(14), 15);
  assertEquals(slotDay(17), 15);
  assertEquals(slotDay(22), 15);
  assertEquals(slotDay(23), 1);
  assertEquals(slotDay(31), 1);
  assertEquals(startNextDate('2026-10-31', '2026-12-15'), '2027-01-01');
  assertEquals(startNextDate('2026-10-08', '2026-12-15'), '2026-12-15');
});

Deno.test('Folgetermin +1 Monat, auch über den Jahreswechsel', () => {
  assertEquals(addMonthsKeepDay('2026-12-15', 1), '2027-01-15');
  assertEquals(addMonthsKeepDay('2026-12-01', 1), '2027-01-01');
  assertThrows(() => addMonthsKeepDay('2026-12-31', 1));
});

Deno.test('Vertrag endet nach der letzten Rate', () => {
  assertEquals(contractEnds('2031-11-15', '2031-10-15'), true);
  assertEquals(contractEnds('2031-10-15', '2031-10-15'), false);
  assertEquals(contractEnds('2031-11-15', null), false);
});

Deno.test('Lauftage sind nur der 1. und 15.', () => {
  assertEquals(isRunDay('2026-12-15'), true);
  assertEquals(isRunDay('2026-12-02'), false);
  assertEquals(nextRunDay('2026-12-02'), '2026-12-15');
  assertEquals(nextRunDay('2026-12-16'), '2027-01-01');
  assertEquals(firstSlotOnOrAfter('2026-12-15', 15), '2026-12-15');
});

Deno.test('Berliner Datum und Betragsformat wie im Muster', () => {
  assertEquals(berlinToday(new Date('2026-12-14T23:30:00Z')), '2026-12-15');
  assertEquals(euro(498.33), '€498,33');
  assertEquals(euro(1199.31), '€1.199,31');
});

const inv = (n: number) => ({ id: `i${n}`, invoice_number: `RA-2026-12-${String(n).padStart(4, '0')}` });

Deno.test('Versand in kleinen Durchgängen: höchstens 5 Belege, Rest bleibt offen', () => {
  const q = sendQueue([3, 1, 2, 7, 6, 5, 4].map(inv), new Map(), null);
  assertEquals(q.send.map((i) => i.invoice_number.slice(-4)), ['0001', '0002', '0003', '0004', '0005']);
  assertEquals(q.pending, 2);
});

Deno.test('Versendete und unbestätigte Belege werden nie erneut gesendet, endgültig abgelehnte schon', () => {
  const now = Date.parse('2026-12-16T15:00:00Z');
  const logs = new Map([
    ['i1', { status: 'sent' }],
    ['i2', { status: 'sending', created_at: '2026-12-16T13:09:21Z' }],
    ['i3', { status: 'uncertain' }],
    ['i4', { status: 'failed' }],
  ]);
  const q = sendQueue([1, 2, 3, 4, 5].map(inv), logs, null, 5, now);
  assertEquals(q.send.map((i) => i.id), ['i4', 'i5']);
  assertEquals(q.unconfirmed.map((i) => i.id), ['i2', 'i3']);
  assertEquals(q.pending, 0);
});

Deno.test('Ein gerade laufender Versand gilt noch nicht als unbestätigt', () => {
  const now = Date.parse('2026-12-16T15:00:00Z');
  const q = sendQueue([inv(1)], new Map([['i1', { status: 'sending', created_at: '2026-12-16T14:59:30Z' }]]), null, 5, now);
  assertEquals(q, { send: [], pending: 0, unconfirmed: [] });
});

Deno.test('Jeder Beleg wird je Lauf höchstens einmal versucht (Fortsetzung nach der letzten Nummer)', () => {
  const q = sendQueue([1, 2, 3].map(inv), new Map([['i1', { status: 'failed' }]]), 'RA-2026-12-0002');
  assertEquals(q.send.map((i) => i.id), ['i3']);
});
