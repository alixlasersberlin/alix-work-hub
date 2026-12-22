/**
 * Rufnummern für ALIX Voice Connect. Eine Rufnummer ist nie ein Identitätsnachweis:
 * sie dient nur der internen Zuordnung, nie der Freigabe von Kundendaten an den Sprachagenten.
 */

/** Normalisiert auf E.164; Nummern ohne Ländervorwahl gelten als deutsch (+49). */
export function normalizeE164(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s || s.length > 40) return null;
  s = s.replace(/^(sip|tel):/i, '').replace(/@.*$/, '').replace(/\(0\)/g, '').replace(/[\s\-./()]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  else if (s.startsWith('0')) s = '+49' + s.slice(1);
  else if (!s.startsWith('+') && /^49\d{6,13}$/.test(s)) s = '+' + s;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  if (s.startsWith('+490')) s = '+49' + s.slice(4);
  return s;
}

/**
 * Synthetischer Testbereich: 030 23125 000–999 ist von der Bundesnetzagentur für
 * Film/Medien reserviert und nie einem echten Anschluss zugeteilt.
 */
export const SYNTHETIC_PREFIX = '+493023125';
export function isSyntheticNumber(e164: string | null): boolean {
  return !!e164 && e164.startsWith(SYNTHETIC_PREFIX) && e164.length === SYNTHETIC_PREFIX.length + 3;
}

export type LookupStatus = 'known' | 'unknown' | 'ambiguous';
export type PhoneRow = { id: string; phone: string | null };

/** Nur genau ein Treffer zählt; mehrere Kontakte mit derselben Nummer sind mehrdeutig. */
export function matchPhone(e164: string, rows: PhoneRow[]): { status: LookupStatus; customerId: string | null } {
  const ids = new Set<string>();
  for (const row of rows) if (normalizeE164(row.phone) === e164) ids.add(row.id);
  if (ids.size === 1) return { status: 'known', customerId: [...ids][0] };
  return { status: ids.size ? 'ambiguous' : 'unknown', customerId: null };
}

/** Erfundene Kontakte für den Testmodus – keine Verbindung zu echten Kunden. */
export const SYNTHETIC_DIRECTORY: PhoneRow[] = [
  { id: '00000000-0000-4000-8000-000000000001', phone: '030 23125 001' },
  { id: '00000000-0000-4000-8000-000000000002', phone: '+49 30 23125 002' },
  { id: '00000000-0000-4000-8000-000000000003', phone: '0049 30 23125002' },
];
