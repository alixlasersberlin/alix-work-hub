import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { inaccessibleParent } from "./parent-access.ts";

const client = (readable: Record<string, string[]>, calls: string[] = []) => ({
  from: (table: string) => ({ select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => {
    calls.push(table);
    return { data: (readable[table] ?? []).includes(id) ? { id } : null, error: null };
  } }) }) }),
});

Deno.test("mail is only attached to records the caller can read", async () => {
  assertEquals(await inaccessibleParent(client({}), {}), null);
  assertEquals(await inaccessibleParent(client({ customers: ["c1"], orders: ["o1"] }), { customer_id: "c1", order_id: "o1" }), null);
  assertEquals(await inaccessibleParent(client({ customers: ["c1"] }), { customer_id: "c2" }), "customer_id");
  assertEquals(await inaccessibleParent(client({ customers: ["c1"] }), { customer_id: "c1", ticket_id: "t9" }), "ticket_id");
  assertEquals(await inaccessibleParent(client({}), { repair_id: "r1" }), "repair_id");
});

Deno.test("a failing lookup denies", async () => {
  const failing = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "x" }, error: { message: "boom" } }) }) }) }) };
  assertEquals(await inaccessibleParent(failing, { order_id: "o1" }), "order_id");
});
