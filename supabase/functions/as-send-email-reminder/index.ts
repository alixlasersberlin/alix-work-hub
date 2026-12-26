import { FIXED_AFTERSALES } from '../_shared/fixed-messages.ts';
import { requireProcessAccess } from '../_shared/process-access.ts';
// as-send-email-reminder
// Sendet eine After-Sales-Erinnerung per Email an den Kunden eines Falls
// und protokolliert die Aktion in as_reminders + as_timeline_events.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

type Kind = "app" | "nisv" | "schulung" | "mediapaket" | "feedback" | "callback" | "generic";

const KIND_TO_REMINDER: Record<Kind, string> = {
  app: "app", nisv: "nisv", schulung: "schulung",
  mediapaket: "mediapaket", feedback: "feedback",
  callback: "callback", generic: "callback",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, ['Super Admin', 'Admin', 'After Sales']);
  if ('response' in access) return access.response;

  try {
    const userId = access.userId;

    const body = await req.json().catch(() => ({}));
    const { case_id, kind = "generic", recipient_email, custom_message, cta_url, cta_label } = body ?? {};
    if (!case_id) return json({ error: "case_id fehlt" }, 400);
    if (typeof case_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(case_id)) return json({ error: 'Invalid case_id' }, 400);
    let parentQuery = access.client.from('as_cases').select('id,tenant_id').eq('id', case_id);
    if (!access.machine) parentQuery = parentQuery.in('tenant_id', access.tenantIds);
    const { data: parent, error: parentError } = await parentQuery.maybeSingle();
    if (parentError || !parent || !parent.tenant_id) return json({ error: 'Fall nicht verfügbar' }, 404);

    // Load case + customer + order context
    const { data: c, error: caseErr } = await admin
      .from("as_cases_list_v" as any).select("*").eq("id", case_id).maybeSingle();
    if (caseErr || !c) return json({ error: "Fall nicht gefunden" }, 404);

    const to = (c as any).customer_email;
    if (recipient_email != null && String(recipient_email).trim().toLowerCase() !== String(to ?? '').trim().toLowerCase()) return json({ error: 'Empfänger stimmt nicht mit der Kundenakte überein' }, 400);
    if (!Object.hasOwn(KIND_TO_REMINDER, kind) || (custom_message != null && (typeof custom_message !== 'string' || custom_message.length > 10000))) return json({ error: 'Invalid reminder input' }, 400);
    if (!to) return json({ error: "Keine Empfänger-Email gefunden" }, 400);

    const templateData = {
      customerName: (c as any).customer_contact ?? (c as any).customer_company ?? "",
      kind,
      orderNumber: (c as any).order_number ?? (c as any).internal_number ?? "",
      deviceModel: (c as any).device_model ?? "",
      ctaUrl: "https://alixwork.de",
      ctaLabel: "AlixWork",
      customMessage: FIXED_AFTERSALES,
    };

    // Invoke send-transactional-email via internal HTTP call (service role)
    const sendUrl = `${SUPABASE_URL}/functions/v1/send-transactional-email`;
    const resp = await fetch(sendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_ROLE}`,
        apikey: SERVICE_ROLE,
      },
      body: JSON.stringify({
        templateName: "as-customer-reminder",
        recipientEmail: to,
        idempotencyKey: `as-${case_id}-${kind}-${new Date().toISOString().slice(0, 10)}`,
        templateData,
      }),
    });
    const sendOk = resp.ok;
    let sendInfo: any = null;
    try { sendInfo = await resp.json(); } catch { /* noop */ }

    // Log reminder + timeline
    await access.client.from("as_reminders" as any).insert({
      case_id,
      kind: KIND_TO_REMINDER[kind as Kind] ?? "callback",
      scheduled_at: new Date().toISOString(),
      sent_at: sendOk ? new Date().toISOString() : null,
      channel: "email",
    });

    await access.client.from("as_timeline_events" as any).insert({
      case_id,
      event_type: "email_reminder",
      title: sendOk ? `Email gesendet (${kind}) → ${to}` : `Email-Versand fehlgeschlagen (${kind})`,
      body: sendOk ? null : (sendInfo?.error ?? `HTTP ${resp.status}`),
      source: userId ? "user" : "system",
      created_by: userId,
    });

    if (!sendOk) return json({ ok: false, error: sendInfo?.error ?? `HTTP ${resp.status}` }, 502);
    return json({ ok: true, to, kind });
  } catch (e: any) {
    return json({ error: e?.message ?? "Unbekannter Fehler" }, 500);
  }
});
