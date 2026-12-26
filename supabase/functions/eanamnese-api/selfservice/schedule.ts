// ÜBERNOMMEN aus drafts/eanamnese-selfservice-payment/src/schedule.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;
// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme.
// ENTWURF – nicht bereitgestellt. Vertragsmonate nach individuellem Stichtag (nicht Kalendermonate).
// Alle Daten sind Berliner Kalendertage (YYYY-MM-DD); period_end ist exklusiv.
export type Mode = 'direct' | 'free_start';
export const FREE_MONTHS = 3;
export const FIRST_TERM_PAID_MONTHS = 12;
export const RENEWAL_MONTHS = 12;
export const NOTICE_MONTHS = 3;
export const DISCOUNTED_PERIODS = 12;

const pad = (n: number) => String(n).padStart(2, '0');
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Stichtag n Monate nach dem Vertragsbeginn. Gerechnet wird immer vom Vertragsbeginn aus, nie vom Vormonat:
 * Beginn am 31. → 28./29.02. → wieder 31.03. (kein dauerhaftes Abrutschen auf den 28.).
 */
export function addMonths(anchor: string, n: number): string {
  const [y, m, d] = anchor.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  const year = Math.floor(index / 12), month = index - year * 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, daysInMonth))}`;
}

export function berlinDate(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

const freeMonths = (mode: Mode) => (mode === 'free_start' ? FREE_MONTHS : 0);

/**
 * Letzter Zugangstag (inklusiv) der Kündigung zu einer Laufzeitgrenze nach `months` Vertragsmonaten – eine Regel für Erstlaufzeit und jede Verlängerung
 * (Betreiberentscheidung 26.12.2026, ersetzt E3): E = contract_start + months (exklusiv), L = E − 1 Tag (letzter Vertragstag).
 * Frist = der SPÄTERE, kundenfreundlichere der beiden Tage: Tag vor (contract_start + months − 3) bzw. L − 3 Monate (auf das Monatsende begrenzt).
 * Beide unterscheiden sich nur an Monatsenden, z. B. Direktstart 31.12.2026 → 30.09.2027 statt 29.09.2027.
 */
export function cancelBy(contractStart: string, months: number): string {
  const anchored = addDays(addMonths(contractStart, months - NOTICE_MONTHS), -1);
  const fromLastDay = addMonths(addDays(addMonths(contractStart, months), -1), -NOTICE_MONTHS);
  return anchored > fromLastDay ? anchored : fromLastDay;
}

/** Vertragsdaten, die AlixWork selbst berechnet und mit der Meldung vergleicht. */
export function contractTerms(mode: Mode, contractStart: string) {
  const offset = freeMonths(mode);
  return {
    first_paid_day: addMonths(contractStart, offset),
    /** exklusiv: erster Tag nach der Erstlaufzeit (12 bzw. 15 Vertragsmonate). */
    min_term_end: addMonths(contractStart, offset + FIRST_TERM_PAID_MONTHS),
    /** inklusiv: letzter Tag, an dem die Kündigung zum Ende der Erstlaufzeit zugehen kann (siehe cancelBy). */
    cancel_by: cancelBy(contractStart, offset + FIRST_TERM_PAID_MONTHS),
    discounted_paid_periods: mode === 'direct' ? DISCOUNTED_PERIODS : 0,
    free_months: offset,
  };
}

/** Bezahlter Vertragsmonat k (0-basiert). */
export function paidPeriod(mode: Mode, contractStart: string, k: number) {
  const offset = freeMonths(mode);
  return { index: k, installment_no: k + 1, period_start: addMonths(contractStart, offset + k), period_end: addMonths(contractStart, offset + k + 1) };
}

/** Index des bezahlten Vertragsmonats mit genau diesem Beginn, sonst null. */
export function paidIndexOf(mode: Mode, contractStart: string, periodStart: string): number | null {
  for (let k = 0; k < 1200; k++) {
    const start = paidPeriod(mode, contractStart, k).period_start;
    if (start === periodStart) return k;
    if (start > periodStart) return null;
  }
  return null;
}

/** Höchster bezahlter Vertragsmonat, der am Tag `today` begonnen hat; -1 vor dem ersten bezahlten Tag. */
export function dueIndex(mode: Mode, contractStart: string, today: string): number {
  let k = -1;
  while (k < 1200 && paidPeriod(mode, contractStart, k + 1).period_start <= today) k++;
  return k;
}

/** Laufzeitgrenze (exklusives Enddatum): Ende der Erstlaufzeit, danach je 12 Monate. Liefert den spätesten Zugangstag der Kündigung, sonst null. */
export function noticeDeadline(mode: Mode, contractStart: string, endDate: string): string | null {
  const first = freeMonths(mode) + FIRST_TERM_PAID_MONTHS;
  for (let j = 0; j < 100; j++) {
    const months = first + j * RENEWAL_MONTHS;
    const boundary = addMonths(contractStart, months);
    if (boundary === endDate) return cancelBy(contractStart, months);
    if (boundary > endDate) return null;
  }
  return null;
}
