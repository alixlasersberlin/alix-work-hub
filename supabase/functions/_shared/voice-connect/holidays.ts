/**
 * Ganztägige Schließtage des Hauptagenten: gesetzliche Feiertage in Brandenburg (§ 2 FTG)
 * sowie Heiligabend und Silvester. Rein rechnerisch nach dem Kalendertag in Europe/Berlin –
 * kein Sprachmodell, kein externer Dienst, keine Datenbank. Weitere Betriebsferien gibt es nur nach Eintrag.
 */
export type HolidayStatus = 'closed' | 'normal' | 'unknown';
export type Closure = { status: HolidayStatus; label: string | null };

const BERLIN_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });

// Bezeichnung so, dass „Heute ist …“ einen korrekten Satz ergibt.
const FIXED: Record<string, string> = {
  '01-01': 'Neujahr', '05-01': 'der Tag der Arbeit', '10-03': 'der Tag der Deutschen Einheit', '10-31': 'der Reformationstag',
  '12-24': 'Heiligabend', '12-25': 'der erste Weihnachtsfeiertag', '12-26': 'der zweite Weihnachtsfeiertag', '12-31': 'Silvester',
};
// Abstand in Tagen zum Ostersonntag.
const MOVABLE: Record<number, string> = { [-2]: 'Karfreitag', 0: 'Ostersonntag', 1: 'Ostermontag', 39: 'Christi Himmelfahrt', 49: 'Pfingstsonntag', 50: 'Pfingstmontag' };

/** Ostersonntag im gregorianischen Kalender als Tagesnummer (UTC-Mitternacht / 86 400 000). */
export function easterDay(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** Schließtag des Berliner Kalendertags; jede Unklarheit ergibt „unknown“ und nie eine Schließung. */
export function closureFor(now: Date): Closure {
  try {
    const parts = Object.fromEntries(BERLIN_DAY.formatToParts(now).map((p) => [p.type, p.value]));
    const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day);
    if (!Number.isInteger(year) || year < 2000 || year > 2200 || !(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return { status: 'unknown', label: null };
    const label = FIXED[`${parts.month}-${parts.day}`] ?? MOVABLE[Date.UTC(year, month - 1, day) / 86_400_000 - easterDay(year)] ?? null;
    return label ? { status: 'closed', label } : { status: 'normal', label: null };
  } catch {
    return { status: 'unknown', label: null };
  }
}

const QUESTION = ' Wie kann ich Ihnen helfen?';

/** Ergänzt nur den Schließhinweis mit Rückrufangebot; Anrede, Name und Tageszeit bleiben wie übergeben. */
export function closureGreeting(greeting: string, closure: Closure): string {
  if (closure.status !== 'closed' || !closure.label) return greeting;
  const notice = ` Heute ist ${closure.label}, deshalb haben wir geschlossen. Gern nehme ich einen Rückrufwunsch für Sie auf.`;
  return greeting.endsWith(QUESTION) ? greeting.slice(0, -QUESTION.length) + notice + QUESTION : greeting + notice;
}
