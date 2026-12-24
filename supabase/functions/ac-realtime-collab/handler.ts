// ALIX CONNECT Phase 43 — Realtime Collaboration context aggregator
// Action: handover_context { customer_id?, order_id? } -> compact JSON, limited to the caller's companies (A3).
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.25.76";
import { requireDocumentAccess, tenantForSource } from "../_shared/document-access.ts";

const Body = z.object({
  action: z.literal("handover_context").default("handover_context"),
  customer_id: z.string().uuid().nullish(),
  order_id: z.string().uuid().nullish(),
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
const publicRow = ({ source_system: _source, ...row }: Record<string, unknown>) => row;

export async function handleCollab(req: Request, factory: typeof createClient = createClient): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const access = await requireDocumentAccess(req, corsHeaders, ["Admin", "Super Admin"], false, factory);
  if ("response" in access) return access.response;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "invalid_request", fields: parsed.error.flatten().fieldErrors });
  const { customer_id: customerId, order_id: orderId } = parsed.data;

  // Company of a record comes from the stored record, never from the request.
  const own = (source: unknown) => access.unrestricted || !!tenantForSource(access.tenants, source as string | null);
  const svc = factory(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });

  let customer: Record<string, unknown> | null = null;
  let orders: Record<string, unknown>[] = [];
  let tickets: Record<string, unknown>[] = [];
  let focus: Record<string, unknown> | null = null;

  if (customerId) {
    const { data, error } = await svc.from("customers").select("id, company_name, contact_name, email, phone, source_system").eq("id", customerId).maybeSingle();
    if (error) return json(503, { error: "unavailable" });
    // Same answer for unknown and foreign-company customers: no existence hint.
    if (!data || !own(data.source_system)) return json(404, { error: "not_found" });
    customer = publicRow(data);
  }
  if (orderId) {
    const { data, error } = await svc.from("orders").select("id, order_number, order_status, total_amount, source_system").eq("id", orderId).maybeSingle();
    if (error) return json(503, { error: "unavailable" });
    if (!data || !own(data.source_system)) return json(404, { error: "not_found" });
    focus = publicRow(data);
  }
  if (customerId) {
    const o = await svc.from("orders").select("id, order_number, order_status, created_at, total_amount, currency, source_system").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(20);
    if (o.error) return json(503, { error: "unavailable" });
    const ownOrders = (o.data ?? []).filter((row: any) => own(row.source_system));
    orders = ownOrders.slice(0, 5).map(publicRow);
    // Tickets carry no customer link and their source_system is the intake channel: follow the customer's own-company orders.
    if (ownOrders.length) {
      const t = await svc.from("tickets").select("id, subject, status, priority, created_at").in("order_id", ownOrders.map((row: any) => row.id)).order("created_at", { ascending: false }).limit(5);
      if (t.error) return json(503, { error: "unavailable" });
      tickets = t.data ?? [];
    }
  }

  return json(200, { generated_at: new Date().toISOString(), customer, recent_orders: orders, recent_tickets: tickets, focus_order: focus });
}
