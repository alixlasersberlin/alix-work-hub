/** Rollen, für die der Lieferschein ohne Auslieferungsfreigabe nutzbar ist (Nutzerentscheid 08.12.2026). */
export const LIEFERSCHEIN_RELEASE_EXEMPT_ROLES = ['Admin', 'Super Admin'] as const;

/** true = Lieferschein darf ohne die drei Freigaben geöffnet und ausgegeben werden. */
export function lieferscheinSkipsRelease(hasRole: (role: string) => boolean): boolean {
  return LIEFERSCHEIN_RELEASE_EXEMPT_ROLES.some((r) => hasRole(r));
}
