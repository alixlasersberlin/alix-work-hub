// Only a Super Admin may grant the Super Admin role or change an existing Super Admin's
// account/roles. Service-role writes bypass RLS, so edge functions must enforce this.
export const SUPER_ADMIN_ROLE = "Super Admin";

export function superAdminRoleViolation(input: {
  callerIsSuperAdmin: boolean;
  superAdminRoleIds: string[];
  requestedRoleIds: string[];
  targetIsSuperAdmin: boolean;
}): string | null {
  if (input.callerIsSuperAdmin) return null;
  if (input.targetIsSuperAdmin) return "Nur ein Super Admin darf einen Super Admin ändern.";
  if (input.requestedRoleIds.some((id) => input.superAdminRoleIds.includes(String(id)))) {
    return "Nur ein Super Admin darf die Rolle Super Admin vergeben.";
  }
  return null;
}

// deno-lint-ignore no-explicit-any
export async function loadSuperAdminContext(admin: any, callerId: string | null, targetUserId: string | null) {
  const { data: roles, error } = await admin.from("roles").select("id").eq("name", SUPER_ADMIN_ROLE);
  if (error) throw error;
  const superAdminRoleIds = ((roles ?? []) as { id: string }[]).map((r) => String(r.id));
  const holders = async (userId: string | null) => {
    if (!userId || !superAdminRoleIds.length) return false;
    const { data, error: e } = await admin.from("user_roles").select("role_id").eq("user_id", userId).in("role_id", superAdminRoleIds).limit(1);
    if (e) throw e;
    return (data ?? []).length > 0;
  };
  return {
    superAdminRoleIds,
    callerIsSuperAdmin: await holders(callerId),
    targetIsSuperAdmin: await holders(targetUserId),
  };
}
