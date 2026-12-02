import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  addMonthsKeepDay, contractEnds, euro, firstSlotOnOrAfter, isRunDay, nextRunDay, raNumber,
  slotDay, splitGross, startNextDate, berlinToday,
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
