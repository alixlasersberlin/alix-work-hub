import { createClient } from "npm:@supabase/supabase-js@2";
import { cleanName } from "../_shared/clean-name.ts";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { getTenantScope, sourceInScope } from "../_shared/tenant-scope.ts";

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getZohoConfig(sourceSystem: string) {
  const configs: Record<string, { prefix: string; accountsBase: string; apiBase: string }> = {
    zoho_eu_1: { prefix: "ZOHO_EU_1", accountsBase: "https://accounts.zoho.eu", apiBase: "https://www.zohoapis.eu/books/v3" },
    zoho_eu_2: { prefix: "ZOHO_EU_2", accountsBase: "https://accounts.zoho.eu", apiBase: "https://www.zohoapis.eu/books/v3" },
    zoho_us_1: { prefix: "ZOHO_US_1", accountsBase: "https://accounts.zoho.com", apiBase: "https://www.zohoapis.com/books/v3" },
  };
  const cfg = configs[sourceSystem];
  if (!cfg) return null;
  return {
    clientId: (sourceSystem === "zoho_eu_2" ? Deno.env.get("ZOHO_EU_1_CLIENT_ID") ?? "" : Deno.env.get(`${cfg.prefix}_CLIENT_ID`) ?? ""),
    clientSecret: (sourceSystem === "zoho_eu_2" ? Deno.env.get("ZOHO_EU_1_CLIENT_SECRET") ?? "" : Deno.env.get(`${cfg.prefix}_CLIENT_SECRET`) ?? ""),
    refreshToken: (sourceSystem === "zoho_eu_2" ? Deno.env.get("ZOHO_EU_1_REFRESH_TOKEN") ?? "" : Deno.env.get(`${cfg.prefix}_REFRESH_TOKEN`) ?? ""),
    organizationId: Deno.env.get(`${cfg.prefix}_ORGANIZATION_ID`) ?? "",
    accountsBaseUrl: cfg.accountsBase,
    booksApiBaseUrl: cfg.apiBase,
  };
}

async function getAccessToken(config: any): Promise<string> {
  const res = await fetch(`${config.accountsBaseUrl}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: config.refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`Token refresh failed: ${await res.text()}`);
  const data = await res.json();
  if (!data.access_token) throw new Error("Access token missing");
  return data.access_token;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const authHeader = req.headers.get("Authorization");

    if (!supabaseUrl || !anonKey || !serviceRoleKey) return jsonResponse({ error: "Missing server configuration" }, 500);
    if (!authHeader) return jsonResponse({ error: "Missing authorization header" }, 401);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return jsonResponse({ error: "Unauthorized" }, 401);

    const { data: callerRoles } = await adminClient.from("user_roles").select("roles!inner(name)").eq("user_id", user.id);
    const roleNames = (callerRoles ?? []).map((r: any) => r.roles?.name).filter(Boolean);
    if (!roleNames.includes("Admin") && !roleNames.includes("Super Admin")) {
      return jsonResponse({ error: "Forbidden" }, 403);
    }

    const body = await req.json();
    const { source_system, external_customer_id } = body;

    if (!source_system || !external_customer_id) {
      return jsonResponse({ error: "source_system and external_customer_id are required" }, 400);
    }
    if (!["zoho_eu_1", "zoho_eu_2", "zoho_us_1"].includes(source_system)) {
      return jsonResponse({ error: "Invalid source_system" }, 400);
    }

    const scope = await getTenantScope(req);
    if (!sourceInScope(scope, source_system)) {
      return jsonResponse({ error: "Kein Zugriff auf diesen Mandanten" }, 403);
    }

    const zohoConfig = getZohoConfig(source_system);
    if (!zohoConfig) return jsonResponse({ error: "Config not found" }, 500);

    const accessToken = await getAccessToken(zohoConfig);

    // Resolve contact_id: accept either Zoho contact_id (numeric) OR customer number (e.g. "CUS-25967")
    const rawInput = String(external_customer_id).trim();
    let resolvedContactId = rawInput;
    const isNumericId = /^\d+$/.test(rawInput);

    if (!isNumericId) {
      const authHeaders = { Authorization: `Zoho-oauthtoken ${accessToken}` };
      const base = `${zohoConfig.booksApiBaseUrl}`;
      const org = zohoConfig.organizationId;

      // 1) Lookup by contact_number (customer number like CUS-25967)
      let found: string | null = null;
      const lookupRes = await fetch(
        `${base}/contacts?organization_id=${org}&contact_number=${encodeURIComponent(rawInput)}`,
        { headers: authHeaders }
      );
      if (lookupRes.ok) {
        const lookupJson = await lookupRes.json();
        const matches = Array.isArray(lookupJson.contacts) ? lookupJson.contacts : [];
        if (matches.length > 0) found = String(matches[0].contact_id);
      }

      // 2) Fallback: input may be a sales order number (e.g. SO-3590) -> resolve its customer
      if (!found) {
        const soRes = await fetch(
          `${base}/salesorders?organization_id=${org}&salesorder_number=${encodeURIComponent(rawInput)}`,
          { headers: authHeaders }
        );
        if (soRes.ok) {
          const soJson = await soRes.json();
          const sos = Array.isArray(soJson.salesorders) ? soJson.salesorders : [];
          if (sos.length > 0 && sos[0].customer_id) found = String(sos[0].customer_id);
        }
      }

      // 3) Fallback: input may be an invoice number
      if (!found) {
        const invRes = await fetch(
          `${base}/invoices?organization_id=${org}&invoice_number=${encodeURIComponent(rawInput)}`,
          { headers: authHeaders }
        );
        if (invRes.ok) {
          const invJson = await invRes.json();
          const invs = Array.isArray(invJson.invoices) ? invJson.invoices : [];
          if (invs.length > 0 && invs[0].customer_id) found = String(invs[0].customer_id);
        }
      }

      if (!found) {
        return jsonResponse({
          error: "Customer not found in Zoho",
          message: `Kein Kontakt für "${rawInput}" in ${source_system} gefunden (weder als Kundennummer, Auftrags- noch Rechnungsnummer).`,
        }, 404);
      }

      resolvedContactId = found;
      console.log(`[sync-single-customer] Resolved ${rawInput} -> contact_id ${resolvedContactId}`);
    }


    const contactRes = await fetch(
      `${zohoConfig.booksApiBaseUrl}/contacts/${resolvedContactId}?organization_id=${zohoConfig.organizationId}`,
      { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } }
    );

    if (!contactRes.ok) {
      const text = await contactRes.text();
      return jsonResponse({ error: "Zoho API error", message: text }, 502);
    }

    const contactData = await contactRes.json();
    const contact = contactData.contact;
    if (!contact) return jsonResponse({ error: "Contact not found in Zoho response" }, 404);

    const customerPayload = {
      external_customer_id: contact.contact_id?.toString(),
      source_system,
      company_name: cleanName(contact.company_name),
      contact_name: cleanName(contact.contact_name),
      email: contact.email ?? null,
      phone: contact.mobile || contact.phone || null,
      billing_address: contact.billing_address ?? null,
      shipping_address: contact.shipping_address ?? null,
      raw_data: contact,
    };

    const { data: upserted, error: upsertError } = await adminClient
      .from("customers")
      .upsert(customerPayload, { onConflict: "external_customer_id,source_system" })
      .select("id, external_customer_id, company_name, contact_name")
      .single();

    if (upsertError) {
      return jsonResponse({ error: "Customer upsert failed", message: upsertError.message }, 500);
    }

    await adminClient.from("audit_logs").insert({
      user_id: user.id,
      action: "sync_single_customer",
      module: "import_management",
      details: { source_system, external_customer_id, customer_id: upserted.id },
    });

    return jsonResponse({
      success: true,
      customer: upserted,
      source_system,
    });
  } catch (error: any) {
    console.error("sync-single-customer error:", error);
    return jsonResponse({ error: "Internal server error", message: error?.message ?? null }, 500);
  }
});
