/**
 * Erste Begrüßung für den Hauptagenten. Der Name verlässt AlixWork nur mit einer je Kunde
 * dokumentierten Freigabe zur Namensansprache; alles andere wird neutral begrüßt.
 */
export const NEUTRAL_GREETING = 'Guten Tag und herzlich willkommen bei ALIX LASERS. Ich bin Ihr persönlicher KI-Assistent. Wie kann ich Ihnen helfen?';

const BERLIN_HOUR = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' });

/** Nur die Tageszeitanrede der bestehenden Texte ändern; IANA berücksichtigt Sommer-/Winterzeit. */
export function timeGreeting(greeting: string, now: Date): string {
  const hour = Number(BERLIN_HOUR.formatToParts(now).find((part) => part.type === 'hour')!.value);
  const opening = hour >= 5 && hour < 10 ? 'Guten Morgen' : hour >= 10 && hour < 18 ? 'Guten Tag' : 'Guten Abend';
  return greeting.replace(/^Guten Tag/, opening);
}

export type Salutation = 'herr' | 'frau';
export type GreetingName = { salutation: Salutation | null; first_name: string; last_name: string };

// Firmen- und Anredebestandteile sind kein Personenname.
const NOT_A_NAME = new Set(['gmbh', 'mbh', 'ug', 'ag', 'kg', 'ohg', 'gbr', 'ek', 'ltd', 'inc', 'co', 'studio', 'institut', 'praxis', 'kosmetik', 'beauty', 'laser', 'lasers', 'alix', 'herr', 'frau', 'kunde', 'kundin', 'test', 'unbekannt']);

/** Nur Buchstaben, Leerzeichen, Bindestrich und Apostroph; nichts, was als Anweisung oder Firma gelesen werden kann. */
export function validNamePart(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 40) return null;
  if (!/^\p{L}(?:[\p{L}' -]*\p{L})?$/u.test(s) || /[' -]{2}/.test(s)) return null;
  const words = s.split(/[ -]/);
  if (words.length > 3 || words.some((w) => NOT_A_NAME.has(w.toLowerCase()))) return null;
  return s;
}

/** Persönliche Begrüßung oder null, wenn Vor- oder Nachname nicht verlässlich sind. */
export function personalGreeting(name: GreetingName | null | undefined): string | null {
  if (!name) return null;
  const first = validNamePart(name.first_name);
  const last = validNamePart(name.last_name);
  if (!first || !last) return null;
  const address = name.salutation === 'herr' ? `Herr ${last}` : name.salutation === 'frau' ? `Frau ${last}` : `${first} ${last}`;
  return `Guten Tag, ${address}. Schön, dass Sie wieder anrufen! Ich bin Ihr persönlicher KI-Assistent von ALIX LASERS. Wie kann ich Ihnen helfen?`;
}
