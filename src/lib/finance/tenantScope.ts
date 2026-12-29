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

type Known = { invoice_number?: string | null; tenant_id?: string | null; zoho_invoice_id?: string | null };
type UnpaidLike = { invoice_number?: string | null; tenant_id?: string | null; invoice_id?: string | null };
const num = (v: unknown) => String(v ?? '').trim().toLowerCase();
/**
 * Zusatz „offene Posten“ der Rechnungsliste: zeigt ausschließlich Posten, die in den führenden Rechnungsquellen
 * nachweislich noch fehlen.
 * - Ohne eindeutige Gesellschaft oder ohne jede Kennung (weder Original-ID noch Nummer) wird ein Posten nicht zur
 *   Forderung: Er wird zurückgehalten und gezählt.
 * - Er entfällt, wenn die Original-ID der Quelle bereits geführt wird, oder wenn dieselbe Gesellschaft (bzw. eine
 *   Rechnung ohne belegte Gesellschaft) die Nummer bereits führt. Eine andere Gesellschaft mit gleicher Nummer
 *   verdrängt ihn nicht.
 * - Derselbe Posten derselben Gesellschaft erscheint nur einmal.
 * `known` muss die führenden Quellen unabhängig von Regions- und Mietkauf-Filter enthalten.
 */
export function unpaidSupplement<U extends UnpaidLike>(unpaid: readonly U[], known: readonly Known[]): { rows: U[]; withheld: number } {
  const ids = new Set<string>();
  const byNumber = new Map<string, string[]>();
  for (const k of known) {
    const id = num(k.zoho_invoice_id); if (id) ids.add(id);
    const n = num(k.invoice_number); if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), num(k.tenant_id)]);
  }
  const seen = new Set<string>();
  const rows: U[] = [];
  let withheld = 0;
  for (const u of unpaid) {
    const t = num(u.tenant_id), id = num(u.invoice_id), n = num(u.invoice_number);
    if (!t || (!id && !n)) { withheld += 1; continue; }
    if (id && ids.has(id)) continue;
    if (n && (byNumber.get(n) ?? []).some((kt) => !kt || kt === t)) continue;
    const keys = [id && `${t}|id:${id}`, n && `${t}|n:${n}`].filter(Boolean) as string[];
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    rows.push(u);
  }
  return { rows, withheld };
}
/** Wie unpaidSupplement, nur die anzuzeigenden Posten. */
export function unpaidNotAlreadyKnown<U extends UnpaidLike>(unpaid: readonly U[], known: readonly Known[]): U[] {
  return unpaidSupplement(unpaid, known).rows;
}
