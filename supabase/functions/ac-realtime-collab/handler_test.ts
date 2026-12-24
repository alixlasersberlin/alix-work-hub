import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handleCollab } from "./handler.ts";

const names = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
const active = { is_active: true, account_status: "active", invitation_status: "accepted", password_reset_required: false };
const DE = { id: "de", code: "DE", zoho_source_system: "zoho_eu_1" }, AT = { id: "at", code: "AT", zoho_source_system: "zoho_eu_2" };
const C = "11111111-1111-4111-8111-111111111111", O = "22222222-2222-4222-8222-222222222222";
const customer = (source: string) => ({ id: C, company_name: "Synthetic", contact_name: "S", email: "s@example.invalid", phone: "0", source_system: source });

type Setup = { roles?: string[]; tenants?: any[]; profile?: any; customer?: any; order?: any; orders?: any[]; tickets?: any[] };
function world(s: Setup) {
  const read: string[] = [];
  const factory = (() => ({
    auth: { getUser: async () => ({ data: { user: { id: "synthetic" } }, error: null }) },
    from: (table: string) => {
      read.push(table);
      const tenants = s.tenants ?? [DE];
      const list = table === "user_roles" ? (s.roles ?? ["Admin"]).map((name) => ({ roles: { name } }))
        : table === "user_tenant_access" ? tenants.map((t) => ({ tenant_id: t.id }))
        : table === "tenants" ? ((s.roles ?? []).includes("Super Admin") ? [DE, AT] : tenants)
        : table === "orders" ? (s.orders ?? []) : table === "tickets" ? (s.tickets ?? []) : [];
      const single = table === "user_profiles" ? (s.profile === undefined ? active : s.profile) : table === "customers" ? (s.customer ?? null) : table === "orders" ? (s.order ?? null) : null;
      const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: single, error: null }), then: (f: any) => Promise.resolve({ data: list, error: null }).then(f) };
      return q;
    },
  })) as any;
  return { factory, read };
}
async function call(s: Setup, body: unknown, token: string | null = "session") {
  const old = names.map((n) => Deno.env.get(n));
  names.forEach((n, i) => Deno.env.set(n, ["https://example.invalid", "synthetic-anon", "synthetic-service"][i]));
  try {
    const w = world(s);
    const r = await handleCollab(new Request("https://example.invalid", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }), w.factory);
    return { status: r.status, data: await r.json().catch(() => null), read: w.read };
  } finally { names.forEach((n, i) => old[i] === undefined ? Deno.env.delete(n) : Deno.env.set(n, old[i]!)); }
}

Deno.test("A3 rejects missing sign-in and service/anon keys", async () => {
  assertEquals((await call({}, {}, null)).status, 401);
  for (const t of ["synthetic-anon", "synthetic-service"]) assertEquals((await call({}, {}, t)).status, 401);
});
Deno.test("A3 rejects other roles, inactive accounts and admins without company", async () => {
  assertEquals((await call({ roles: ["Order"] }, { customer_id: C })).status, 403);
  assertEquals((await call({ profile: { ...active, is_active: false } }, { customer_id: C })).status, 403);
  assertEquals((await call({ tenants: [] }, { customer_id: C })).status, 403);
});
Deno.test("A3 own-company customer is returned without internal source", async () => {
  const r = await call({ customer: customer("zoho_eu_1"), tickets: [{ id: "t" }], orders: [{ id: "o", source_system: "zoho_eu_1" }] }, { customer_id: C });
  assertEquals(r.status, 200);
  assertEquals(r.data.customer.company_name, "Synthetic");
  assertEquals("source_system" in r.data.customer, false);
  assertEquals(r.data.recent_orders, [{ id: "o" }]);
  assertEquals(r.data.recent_tickets, [{ id: "t" }]);
});
Deno.test("A3 AlixWork-created customer belongs to Germany only", async () => {
  assertEquals((await call({ customer: customer("manual") }, { customer_id: C })).status, 200);
  assertEquals((await call({ tenants: [AT], customer: customer("manual") }, { customer_id: C })).status, 404);
});
Deno.test("A3 foreign-company customer answers like an unknown one and reads no orders or tickets", async () => {
  const foreign = await call({ customer: customer("zoho_eu_2"), orders: [{ id: "o", source_system: "zoho_eu_2" }], tickets: [{ id: "t" }] }, { customer_id: C });
  const unknown = await call({}, { customer_id: C });
  assertEquals([foreign.status, foreign.data], [404, { error: "not_found" }]);
  assertEquals([unknown.status, unknown.data], [404, { error: "not_found" }]);
  assertEquals(foreign.read.includes("orders") || foreign.read.includes("tickets"), false);
});
Deno.test("A3 orders of another company are dropped from an own customer", async () => {
  const r = await call({ customer: customer("zoho_eu_1"), orders: [{ id: "a", source_system: "zoho_eu_2" }, { id: "b", source_system: "zoho_eu_1" }, { id: "c", source_system: null }] }, { customer_id: C });
  assertEquals(r.data.recent_orders, [{ id: "b" }]);
});
Deno.test("A3 tickets are read only through own-company orders", async () => {
  const none = await call({ customer: customer("zoho_eu_1"), orders: [{ id: "a", source_system: "zoho_eu_2" }], tickets: [{ id: "t" }] }, { customer_id: C });
  assertEquals([none.status, none.data.recent_tickets, none.read.includes("tickets")], [200, [], false]);
});
Deno.test("A3 selects only columns that exist in the schema", async () => {
  const source = await Deno.readTextFile(new URL("./handler.ts", import.meta.url));
  for (const gone of ["customer_name", "city, country", "currency_code", " notes,", '.eq("customer_id", customerId).order("created_at", { ascending: false }).limit(5)']) assertEquals(source.includes(gone), false, gone);
});
Deno.test("A3 focus order of another company is refused, own one returned", async () => {
  assertEquals((await call({ order: { id: O, order_number: "n", source_system: "zoho_eu_2" } }, { order_id: O })).status, 404);
  const own = await call({ order: { id: O, order_number: "n", source_system: "manual" } }, { order_id: O });
  assertEquals([own.status, own.data.focus_order], [200, { id: O, order_number: "n" }]);
});
Deno.test("A3 Super Admin stays cross-company", async () => {
  const r = await call({ roles: ["Super Admin"], tenants: [], customer: customer("zoho_eu_2"), orders: [{ id: "o", source_system: "zoho_eu_2" }] }, { customer_id: C });
  assertEquals([r.status, r.data.recent_orders], [200, [{ id: "o" }]]);
});
Deno.test("A3 malformed identifiers and unknown actions are rejected before any record read", async () => {
  for (const body of [{ customer_id: "x" }, { order_id: "AB-2026-1" }, { action: "export_all" }, null]) {
    const r = await call({ customer: customer("zoho_eu_1") }, body);
    assertEquals(r.status, 400);
    assertEquals(r.read.includes("customers") || r.read.includes("orders"), false);
  }
});
