// Alixsales.com inbound webhook → sales_leads
// Mirrors zoho-forms-import but with source="alixsales" and ALIXSALES_WEBHOOK_KEY.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-api-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SHARED_KEY = Deno.env.get("ALIXSALES_WEBHOOK_KEY") ?? "";

function pick(obj: Record<string, any>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && String(v).trim().length > 0) {
      return String(v).trim();
    }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false },
  });

  try {
    // Auth: entweder gültiger x-api-key ODER eingeloggter interner User
    // (Super Admin / Admin / Vertriebsleitung / Vertrieb) für den In-App-Tester.
    const provided = req.headers.get("x-api-key") ?? "";
    let authorized = !!SHARED_KEY && provided === SHARED_KEY;
    let authMethod: "api_key" | "user_jwt" = "api_key";

    if (!authorized) {
      const authHeader = req.headers.get("Authorization") ?? "";
      const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
      if (jwt) {
        const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
          global: { headers: { Authorization: `Bearer ${jwt}` } },
          auth: { persistSession: false },
        });
        const { data: claims } = await userClient.auth.getClaims(jwt);
        const userId = claims?.claims?.sub;
        if (userId) {
          const { data: roleRows } = await supabase
            .from("user_roles")
            .select("roles!inner(name)")
            .eq("user_id", userId);
          const names = (roleRows ?? []).map((r: any) => r.roles?.name);
          if (names.some((n: string) =>
            ["Super Admin", "Admin", "Vertriebsleitung", "Vertrieb"].includes(n)
          )) {
            authorized = true;
            authMethod = "user_jwt";
          }
        }
      }
    }

    if (!authorized) {
      await supabase.from("integration_logs").insert({
        source: "alixsales",
        event: "webhook_auth_failed",
        status: "error",
        message: "Invalid or missing x-api-key / unauthorized user",
      });
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }


    const body = await req.json().catch(() => ({} as any));
    const data: Record<string, any> = body?.data ?? body ?? {};

    const external_id =
      pick(data, [
        "id", "lead_id", "submission_id", "record_id",
        "form_id", "request_id", "uuid",
      ]) ?? crypto.randomUUID();
    const form_name = pick(data, [
      "form_name", "formName", "form", "source_form", "campaign", "kampagne",
    ]);
    const first_name = pick(data, ["first_name", "firstName", "vorname", "Vorname"]);
    const last_name = pick(data, ["last_name", "lastName", "nachname", "Nachname"]);
    const full_name = pick(data, ["name", "full_name", "ansprechpartner", "Name"]);
    let fn = first_name;
    let ln = last_name;
    if (!fn && !ln && full_name) {
      const parts = full_name.split(/\s+/);
      fn = parts[0];
      ln = parts.slice(1).join(" ") || null;
    }
    const company = pick(data, ["company", "firma", "Firma", "company_name", "organization"]);
    const email = pick(data, ["email", "Email", "e_mail", "E_Mail"]);
    const phone = pick(data, ["phone", "telefon", "Telefon", "mobile", "Mobil"]);
    const street = pick(data, ["street", "strasse", "Strasse", "address", "address1"]);
    const zip = pick(data, ["zip", "plz", "PLZ", "postal_code", "postcode"]);
    const city = pick(data, ["city", "ort", "Ort", "town"]);
    const country = pick(data, ["country", "land", "Land"]);
    const requested_products = pick(data, [
      "product", "products", "produktinteresse", "Produktinteresse",
      "interest", "geraet", "device",
    ]);
    const message = pick(data, [
      "message", "nachricht", "Nachricht", "comment", "kommentar", "notes",
    ]);
    const device_category = pick(data, [
      "device_category", "geraeteklasse", "Geräteklasse", "device_class", "category",
    ]);
    const customer_goal = pick(data, [
      "customer_goal", "ziel", "Ziel", "goal", "kundenziel",
    ]);
    const implementation_period = pick(data, [
      "implementation_period", "umsetzung", "umsetzungszeitraum",
      "Umsetzungszeitraum", "timeline",
    ]);
    let additional_services: any =
      data?.additional_services ?? data?.zusatzleistungen ?? data?.services ?? null;
    if (typeof additional_services === "string") {
      additional_services = additional_services
        .split(/[;,|]/)
        .map((s: string) => s.trim())
        .filter(Boolean);
    }
    const ratingRaw = pick(data, ["rating", "bewertung", "service_rating", "stars"]);
    const service_rating = ratingRaw
      ? Math.max(1, Math.min(5, parseInt(ratingRaw, 10))) || null
      : null;

    const payload = {
      external_id,
      source: "alixsales",
      form_name,
      first_name: fn,
      last_name: ln,
      company,
      email: email?.toLowerCase() ?? null,
      phone,
      street,
      zip,
      city,
      country,
      requested_products,
      message,
      device_category,
      customer_goal,
      implementation_period,
      additional_services,
      service_rating,
      lead_status: "Importiert - Angebot offen",
      metadata: data,
      updated_at: new Date().toISOString(),
    };

    // Signed-in staff may add a lead but never overwrite an existing one.
    if (authMethod === "user_jwt") {
      const { data: existing, error: existingError } = await supabase.from("sales_leads")
        .select("id").eq("source", "alixsales").eq("external_id", external_id).limit(1);
      if (existingError) throw existingError;
      if (existing?.length) {
        return new Response(JSON.stringify({ error: "lead_exists" }), {
          status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const { data: upserted, error: upErr } = await supabase
      .from("sales_leads")
      .upsert(payload, { onConflict: "source,external_id", ignoreDuplicates: authMethod === 'user_jwt' })
      .select("id")
      .single();

    if (upErr) throw upErr;

    await supabase.from("integration_logs").insert({
      source: "alixsales",
      event: "lead_upserted",
      external_id,
      status: "ok",
      message: `Lead ${upserted?.id}`,
      payload: data,
    });

    // In-App-Benachrichtigung an Vertriebs-Rollen
    const { data: notifyUsers } = await supabase
      .from("user_roles")
      .select("user_id, roles!inner(name)")
      .in("roles.name", ["Super Admin", "Admin", "Vertriebsleitung", "Vertrieb"]);

    const uniqUsers = [...new Set((notifyUsers ?? []).map((r: any) => r.user_id))];
    if (uniqUsers.length > 0) {
      await supabase.from("mail_notifications").insert(
        uniqUsers.map((uid) => ({
          user_id: uid,
          type: "sales_lead",
          title: "Neue Anfrage von Alixsales.com",
          body: `${company ?? [fn, ln].filter(Boolean).join(" ") ?? "Neue Anfrage"} – ${requested_products ?? form_name ?? "Alixsales"}`,
          link: `/verkauf/anfragen/${upserted?.id}`,
          is_read: false,
        })),
      );
    }

    return new Response(JSON.stringify({ ok: true, lead_id: upserted?.id }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e: any) {
    await supabase.from("integration_logs").insert({
      source: "alixsales",
      event: "webhook_error",
      status: "error",
      message: e?.message ?? String(e),
    });
    return new Response(JSON.stringify({ error: e?.message ?? "error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
