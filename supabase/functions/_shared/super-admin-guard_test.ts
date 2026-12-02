import { assertEquals } from "jsr:@std/assert@1";
import { superAdminRoleViolation } from "./super-admin-guard.ts";

const SA = "sa-role";
Deno.test("Admin cannot grant the Super Admin role", () => {
  assertEquals(typeof superAdminRoleViolation({ callerIsSuperAdmin: false, superAdminRoleIds: [SA], requestedRoleIds: ["x", SA], targetIsSuperAdmin: false }), "string");
});
Deno.test("Admin cannot change an existing Super Admin", () => {
  assertEquals(typeof superAdminRoleViolation({ callerIsSuperAdmin: false, superAdminRoleIds: [SA], requestedRoleIds: ["x"], targetIsSuperAdmin: true }), "string");
});
Deno.test("Admin may still assign ordinary roles", () => {
  assertEquals(superAdminRoleViolation({ callerIsSuperAdmin: false, superAdminRoleIds: [SA], requestedRoleIds: ["x"], targetIsSuperAdmin: false }), null);
});
Deno.test("Super Admin may grant Super Admin", () => {
  assertEquals(superAdminRoleViolation({ callerIsSuperAdmin: true, superAdminRoleIds: [SA], requestedRoleIds: [SA], targetIsSuperAdmin: true }), null);
});
