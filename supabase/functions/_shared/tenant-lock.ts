/** Tenants closed for new documents; mirrored by public.tenant_source_locked() in the database. */
export const LOCKED_TENANT_SOURCES: readonly string[] = ['zoho_eu_2'];
export const TENANT_LOCK_MESSAGE = 'Alix Austria ist für neue Aufträge, Rechnungen und Belege gesperrt. Bestandsdaten bleiben lesbar.';

/** True when the document itself, its order or its customer belongs to a locked tenant. */
export function isTenantLocked(...sources: Array<string | null | undefined>): boolean {
  return sources.some((s) => !!s && LOCKED_TENANT_SOURCES.includes(s));
}
/** Display name of the tenant a new document is booked under (unknown sources map to Germany, as in the database). */
export function tenantLabel(...sources: Array<string | null | undefined>): string {
  return isTenantLocked(...sources) ? 'Alix Austria' : 'Alix Deutschland';
}
/** Creation requires an open tenant and an explicit confirmation; returns the reason to refuse, else null. */
export function tenantCreationBlock(confirmed: boolean, ...sources: Array<string | null | undefined>): string | null {
  if (isTenantLocked(...sources)) return TENANT_LOCK_MESSAGE;
  return confirmed ? null : 'Bitte zuerst den Mandanten bestätigen.';
}
