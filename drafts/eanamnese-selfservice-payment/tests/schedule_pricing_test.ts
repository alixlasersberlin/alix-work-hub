import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays, addMonths, berlinDate, cancelBy, contractTerms, dueIndex, noticeDeadline, paidIndexOf, paidPeriod } from '../src/schedule.ts';
import { invoiceLine, periodPrice } from '../src/pricing.ts';
import { TARIFFS } from '../../../supabase/functions/eanamnese-api/tariffs.ts';
import { invoiceKey } from '../src/core.ts';
import { EXPECTED, TARIFF_CODES } from './helpers.ts';

Deno.test('Preise: 3 Tarife – 12 rabattierte Raten nur beim Direktstart, 13. Rate regulär, Katalogpreis unverändert', () => {
  for (const code of TARIFF_CODES) {
    const e = EXPECTED[code];
    for (let k = 0; k < 12; k++) {
      const p = periodPrice(code, 'direct', k)!;
      assertEquals([p.net_minor, p.tax_minor, p.gross_minor], [...e.discounted]);
      assertEquals([p.discounted, p.installment_no, p.sku, p.list_net_minor], [true, k + 1, e.sku, e.regular[0]]);
      assertEquals(p.list_net_minor - p.discount_net_minor, p.net_minor);
    }
    for (const k of [12, 13, 24]) { const p = periodPrice(code, 'direct', k)!; assertEquals([p.net_minor, p.tax_minor, p.gross_minor, p.discounted, p.discount_net_minor], [...e.regular, false, 0]); }
    for (const k of [0, 5, 11, 12]) { const p = periodPrice(code, 'free_start', k)!; assertEquals([p.net_minor, p.tax_minor, p.gross_minor, p.discounted], [...e.regular, false]); }
    assertEquals(TARIFFS[code].net_minor, e.regular[0]);
  }
  assertEquals(periodPrice('demo-standard', 'direct', 0), null);
  assertEquals(periodPrice('booking', 'direct', -1), null);
});

Deno.test('Rechnungsposition: Listenpreis als Einzelpreis, Rabatt als eigener ausgewiesener Betrag, eine Position', () => {
  const line = invoiceLine(periodPrice('booking-anamnesis', 'direct', 0)!, '2027-01-15', '2027-02-15');
  assertEquals([line.sku, line.unit, line.quantity, line.rate, line.discount_mode, line.discount_value, line.amount], ['EA-PRO', 'Monat', 1, 29.95, 'eur', 1.5, 28.45]);
  assertEquals(line.description, 'Vertragsmonat 15.01.2027 – 14.02.2027 · Listenpreis 29,95 € abzgl. vertraglichem Selfservice-Rabatt 1,50 € (5 %, Rate 1 von 12)');
  const regular = invoiceLine(periodPrice('booking', 'direct', 12)!, '2028-01-15', '2028-02-15');
  assertEquals([regular.rate, regular.discount_value, regular.amount, regular.description], [19.95, 0, 19.95, 'Vertragsmonat 15.01.2028 – 14.02.2028']);
});

Deno.test('Vertragsstichtag: Monatsende, Schaltjahr und Jahreswechsel ohne Abrutschen', () => {
  assertEquals([1, 2, 3, 4, 12, 13, 14].map((n) => addMonths('2027-01-31', n)), ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2028-01-31', '2028-02-29', '2028-03-31']);
  assertEquals([1, 12, 24, 48].map((n) => addMonths('2028-02-29', n)), ['2028-03-29', '2029-02-28', '2030-02-28', '2032-02-29']);
  assertEquals(addMonths('2027-11-30', 3), '2028-02-29');
  assertEquals(addMonths('2027-12-15', 1), '2028-01-15');
  // Lückenlos: jedes Periodenende ist der Beginn der nächsten Periode.
  for (const start of ['2027-01-31', '2027-08-30', '2028-02-29', '2027-12-01']) {
    for (const mode of ['direct', 'free_start'] as const) {
      for (let k = 0; k < 40; k++) assertEquals(paidPeriod(mode, start, k).period_end, paidPeriod(mode, start, k + 1).period_start);
    }
  }
});

Deno.test('Laufzeit: Direktstart 12 Monate, Gratisstart 3 + 12 = 15 Monate; Kündigungsfrist 3 Monate', () => {
  assertEquals(contractTerms('direct', '2027-01-15'), { first_paid_day: '2027-01-15', min_term_end: '2028-01-15', cancel_by: '2027-10-14', discounted_paid_periods: 12, free_months: 0 });
  assertEquals(contractTerms('free_start', '2027-01-15'), { first_paid_day: '2027-04-15', min_term_end: '2028-04-15', cancel_by: '2028-01-14', discounted_paid_periods: 0, free_months: 3 });
  assertEquals(contractTerms('free_start', '2027-11-30').first_paid_day, '2028-02-29');
  assertEquals(paidPeriod('free_start', '2027-11-30', 1).period_start, '2028-03-30');
  assertEquals(noticeDeadline('direct', '2027-01-15', '2028-01-15'), '2027-10-14');
  assertEquals(noticeDeadline('direct', '2027-01-15', '2029-01-15'), '2028-10-14');
  assertEquals(noticeDeadline('direct', '2027-01-15', '2028-06-15'), null);
});

Deno.test('Kündigungsfrist am Monatsende: immer der spätere, kundenfreundlichere Tag – Erstlaufzeit und Verlängerung nach derselben Regel', () => {
  // Betreiberbeispiele vom 26.12.2026.
  assertEquals(contractTerms('direct', '2026-12-31').cancel_by, '2027-09-30'); // nicht 29.09.
  assertEquals(contractTerms('free_start', '2026-01-31').cancel_by, '2027-01-30'); // nicht 29.01.
  assertEquals(contractTerms('direct', '2026-12-26').cancel_by, '2027-09-25'); // normales Datum unverändert
  assertEquals(contractTerms('free_start', '2026-11-30').cancel_by, '2027-11-29');
  assertEquals(contractTerms('direct', '2027-01-31').cancel_by, '2027-10-30');
  // Schaltjahr: Beginn 29.02.2028; Laufzeitende 28.02.2029 (exklusiv), letzter Vertragstag 27.02.2029.
  assertEquals([contractTerms('direct', '2028-02-29').min_term_end, contractTerms('direct', '2028-02-29').cancel_by], ['2029-02-28', '2028-11-28']);
  assertEquals([contractTerms('free_start', '2027-11-30').min_term_end, contractTerms('free_start', '2027-11-30').cancel_by], ['2029-02-28', '2028-11-29']);
  // Verlängerungen: gleiche Regel, immer vom ursprünglichen Vertragsbeginn.
  assertEquals(noticeDeadline('direct', '2026-12-31', '2027-12-31'), '2027-09-30');
  assertEquals(noticeDeadline('direct', '2026-12-31', '2028-12-31'), '2028-09-30');
  assertEquals(noticeDeadline('free_start', '2026-01-31', '2027-04-30'), '2027-01-30');
  assertEquals(noticeDeadline('free_start', '2026-01-31', '2028-04-30'), '2028-01-30');
  assertEquals(noticeDeadline('direct', '2028-02-29', '2032-02-29'), '2031-11-28');
});

Deno.test('Kündigungsfrist vollständig: alle Starttage 2026–2030, beide Modi, Erstlaufzeit und 5 Verlängerungen gegen eine unabhängige Kalenderrechnung', () => {
  // Unabhängige Nachrechnung ohne addMonths/addDays: reine Zahlenrechnung auf (Jahr, Monat, Tag).
  const dim = (y: number, m: number) => [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
  type D = [number, number, number];
  const shift = ([y, m, d]: D, n: number): D => { const i = y * 12 + m + n, yy = Math.floor(i / 12), mm = i - yy * 12; return [yy, mm, Math.min(d, dim(yy, mm))]; };
  const prev = ([y, m, d]: D): D => (d > 1 ? [y, m, d - 1] : m > 0 ? [y, m - 1, dim(y, m - 1)] : [y - 1, 11, 31]);
  const iso = ([y, m, d]: D) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let checked = 0, later = 0;
  const differing = new Set<number>();
  for (let day = '2026-01-01'; day <= '2030-12-31'; day = addDays(day, 1)) {
    const s = day.split('-').map(Number), start: D = [s[0], s[1] - 1, s[2]];
    for (const mode of ['direct', 'free_start'] as const) {
      const first = mode === 'direct' ? 12 : 15;
      for (let j = 0; j <= 5; j++) {
        const n = first + 12 * j, a = iso(prev(shift(start, n - 3))), b = iso(shift(prev(shift(start, n)), -3)), want = a > b ? a : b;
        const end = addMonths(day, n), got = noticeDeadline(mode, day, end);
        assertEquals(got, want, `${mode} ${day} n=${n}`);
        assertEquals(cancelBy(day, n), want);
        if (j === 0) assertEquals([contractTerms(mode, day).min_term_end, contractTerms(mode, day).cancel_by], [end, want]);
        // Nie früher als die bisherige Regel, höchstens ein Tag später, immer mindestens 3 Monate vor dem letzten Vertragstag bzw. vor dem Laufzeitende.
        assert(got! >= a && got! <= addDays(a, 1) && got! < end, `${mode} ${day} n=${n} ${got}`);
        if (got !== a) { later++; differing.add(s[2]); }
        checked++;
      }
    }
  }
  console.log(`Kündigungsfrist: ${checked} Fälle geprüft, ${later} davon einen Tag später als nach der alten Regel`);
  assertEquals(checked, 1826 * 2 * 6);
  assert(later > 0 && [...differing].every((d) => d >= 29), `Unterschiede nur bei Beginn am 29.–31.: ${[...differing]}`);
});

Deno.test('Fälligkeit: vor dem ersten bezahlten Tag nichts fällig; genau am Stichtag fällig', () => {
  assertEquals(dueIndex('free_start', '2027-01-15', '2027-04-14'), -1);
  assertEquals(dueIndex('free_start', '2027-01-15', '2027-04-15'), 0);
  assertEquals(dueIndex('direct', '2027-01-31', '2027-02-27'), 0);
  assertEquals(dueIndex('direct', '2027-01-31', '2027-02-28'), 1);
  assertEquals(paidIndexOf('direct', '2027-01-31', '2027-02-28'), 1);
  assertEquals(paidIndexOf('direct', '2027-01-31', '2027-02-27'), null);
});

Deno.test('Berliner Kalendertag: 23:30 UTC am 31.12. ist in Berlin bereits der 01.01.; Sommerzeit', () => {
  assertEquals(berlinDate('2026-12-31T23:30:00Z'), '2027-01-01');
  assertEquals(berlinDate('2027-06-30T21:59:00Z'), '2027-06-30');
  assertEquals(berlinDate('2027-06-30T22:00:00Z'), '2027-07-01');
});

Deno.test('Rechnungsschlüssel: kann nie mit dem Schlüssel des bestehenden Kalendermonatslaufs zusammenfallen', () => {
  const legacy = /^ea-.*-\d{4}-(0[1-9]|1[0-2])$/; // ea-<Vertrag>-<JJJJ-MM> aus ea_prod_issue_at
  for (const order of ['o1', 'ss-x-2027-01', '2027-01', 'a:b.c_d']) for (const day of ['2027-01-15', '2027-12-01', '2028-02-29']) assertEquals(legacy.test(invoiceKey(order, day)), false);
});
