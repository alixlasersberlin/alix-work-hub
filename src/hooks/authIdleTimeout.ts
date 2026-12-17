/** Exact Super Admin membership controls the longer inactivity window. */
export function authIdleMinutes(isSuperAdmin: boolean, isPrivileged: boolean, isMobile: boolean): number {
  return isSuperAdmin ? 24 * 60 : (isMobile && !isPrivileged ? 15 : 30);
}