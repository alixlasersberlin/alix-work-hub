// Monatslauf ohne Zoho – reine Regeln (Spezifikation 01.12.2026 + Nutzerentscheidungen 02.12.2026).
// Keine Datenbank- oder Netzwerkzugriffe, damit alle Regeln einzeln testbar bleiben.

/** Verträge der Alix Deutschland, die über den Monatslauf laufen (Alix Austria nicht). */
export const MONATSLAUF_SOURCES = ['zoho_eu_1', 'internal', 'manual'] as const;
export const RUN_DAYS = [1, 15] as const;
export const SUMMARY_RECIPIENT = 'k.trinh@alix-lasers.com';
export const ARCHIVE_BCC = 'rde@alix-lasers.com';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const parts = (date: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Ungültiges Datum: ${date}`);
  return { y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)) - 1, d: Number(date.slice(8, 10)) };
};

export const isRunDay = (date: string) => { const { d } = parts(date); return d === 1 || d === 15; };

/**
 * Lauftag eines Vertrags: 1. und 15. bleiben; andere Zahltage gehen auf den nächstliegenden Lauftag
 * (2.–7. → 1., 8.–22. → 15., 23.–31. → 1. des Folgemonats; bei Gleichstand der spätere Tag).
 */
export function slotDay(day: number): 1 | 15 {
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error(`Ungültiger Zahltag: ${day}`);
  return day >= 8 && day <= 22 ? 15 : 1;
}

/** Erster Termin mit Tag `slot`, der am oder nach `start` liegt. */
export function firstSlotOnOrAfter(start: string, slot: 1 | 15): string {
  const { y, m, d } = parts(start);
  return d <= slot ? iso(y, m, slot) : iso(y, m + 1, slot);
}

/**
 * Neuer Starttermin („Nächste“) beim Umstieg: nächster 1. bzw. 15. ab dem Starttag,
 * vergangene Monate werden nicht nachberechnet.
 */
export function startNextDate(currentNext: string | null, startDate: string, fallback: string | null = null): string {
  const ref = currentNext || fallback;
  const slot = ref ? slotDay(parts(ref.slice(0, 10)).d) : 1;
  return firstSlotOnOrAfter(startDate, slot);
}

/** Folgetermin: gleicher Tag, `months` Monate später (Lauftage 1./15. existieren in jedem Monat). */
export function addMonthsKeepDay(date: string, months: number): string {
  const { y, m, d } = parts(date);
  if (d > 28) throw new Error('Nur Lauftage 1. oder 15. sind erlaubt.');
  return iso(y, m + months, d);
}

/** Bruttomonatsbetrag → Netto + 19 % MwSt (auf Cent, Netto gerundet, MwSt als Differenz). */
export function splitGross(gross: number, rate = 0.19): { net: number; tax: number; gross: number } {
  const g = Math.round(gross * 100);
  const n = Math.round(g / (1 + rate));
  return { gross: g / 100, net: n / 100, tax: (g - n) / 100 };
}

/** Ratenabrechnung-Nummer RA-JJJJ-MM-NNNN. */
export function raNumber(runDate: string, seq: number): string {
  return `RA-${runDate.slice(0, 7)}-${String(seq).padStart(4, '0')}`;
}

/** Ein Vertrag endet nach der letzten Rate, wenn der Folgetermin hinter dem Vertragsende liegt. */
export const contractEnds = (nextDate: string, endDate: string | null) => !!endDate && nextDate > endDate.slice(0, 10);

/** Heutiges Datum in Berlin (Lauftage richten sich nach deutscher Zeit). */
export function berlinToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Nächster Lauftag am oder nach `date`. */
export function nextRunDay(date: string): string {
  const { y, m, d } = parts(date);
  if (d === 1 || d === 15) return date;
  return d < 15 ? iso(y, m, 15) : iso(y, m + 1, 1);
}

export function euro(n: number): string {
  return '€' + Number(n).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function dateDe(date: string): string {
  const s = String(date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : s;
}
