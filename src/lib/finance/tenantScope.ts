/**
 * Gesellschafts-Umfang für Rechnungslisten und offene Posten.
 * - tenant: genau eine ausgewählte, für den Benutzer erlaubte Gesellschaft → Abfragen werden darauf begrenzt
 * - group:  ausdrücklich Konzernsicht (keine Auswahl) → wie bisher alles, was die Zugriffsregeln der Datenbank erlauben
 * - pending: Auswahl wird noch bestimmt → nichts laden
 * - unknown: Auswahl widersprüchlich → nichts laden, nichts anzeigen
 * Vergibt keine Rechte: maßgeblich bleiben Routen-Schutz und Zugriffsregeln der Datenbank.
 */
export type TenantScope =
  | { kind: 'tenant'; tenantId: string; key: string }
  | { kind: 'group'; tenantId: null; key: 'all' }
  | { kind: 'pending'; tenantId: null; key: 'pending' }
  | { kind: 'unknown'; tenantId: null; key: 'unknown' };

export const SCOPE_UNKNOWN_NOTE = 'Die Gesellschaft ist nicht eindeutig bestimmt. Zur Sicherheit werden keine Posten angezeigt – bitte den Mandanten neu auswählen.';

type TenantLike = { id?: string | null; code?: string | null };
export function resolveTenantScope(input: {
  loading: boolean; current: TenantLike | null; allowedTenants: readonly TenantLike[]; tenantCount: number; storedCode: string | null;
}): TenantScope {
  const pending: TenantScope = { kind: 'pending', tenantId: null, key: 'pending' };
  const unknown: TenantScope = { kind: 'unknown', tenantId: null, key: 'unknown' };
  if (input.loading) return pending;
  const { current, allowedTenants } = input;
  if (current) {
    const id = String(current.id ?? '').trim();
    if (!id || allowedTenants.filter((t) => t.id === id).length !== 1) return unknown;
    return { kind: 'tenant', tenantId: id, key: id };
  }
  // Keine Auswahl, obwohl gleich eine gesetzt wird (fester Einzelmandant oder gemerkte Auswahl): noch nicht Konzernsicht
  if (allowedTenants.length === 1 && input.tenantCount > 1) return pending;
  if (input.storedCode && allowedTenants.some((t) => t.code === input.storedCode)) return pending;
  return { kind: 'group', tenantId: null, key: 'all' };
}

/** Begrenzt eine Abfrage auf die ausgewählte Gesellschaft; ohne belegten Umfang darf nicht abgefragt werden. */
export function applyTenantScope<Q extends { eq: (column: string, value: string) => Q }>(query: Q, scope: TenantScope, column = 'tenant_id'): Q {
  if (scope.kind === 'tenant') return query.eq(column, scope.tenantId);
  if (scope.kind === 'group') return query;
  throw new Error(SCOPE_UNKNOWN_NOTE);
}

type Known = { invoice_number?: string | null; tenant_id?: string | null };
const num = (v: unknown) => String(v ?? '').trim().toLowerCase();
/**
 * Zusatz „offene Posten“ der Rechnungsliste: Ein Posten entfällt nur, wenn dieselbe Rechnungsnummer bereits
 * für dieselbe Gesellschaft bekannt ist. Ist die Gesellschaft auf einer Seite unbekannt, entfällt er ebenfalls
 * (kein möglicher Doppelposten); eine andere Gesellschaft mit gleicher Nummer verdrängt ihn nicht.
 */
export function unpaidNotAlreadyKnown<U extends Known>(unpaid: readonly U[], known: readonly Known[]): U[] {
  const byNumber = new Map<string, (string | null)[]>();
  for (const k of known) { const n = num(k.invoice_number); byNumber.set(n, [...(byNumber.get(n) ?? []), k.tenant_id ?? null]); }
  return unpaid.filter((u) => !(byNumber.get(num(u.invoice_number)) ?? []).some((t) => !t || !u.tenant_id || t === u.tenant_id));
}
