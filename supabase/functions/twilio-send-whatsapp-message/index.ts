// Sendet WhatsApp-Nachrichten via Twilio Programmable Messaging API
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCallerAccess } from "../_shared/caller-access.ts";

// Mirrors the wasc_conv_update / wasc_msg_insert policies: only these roles may write to conversations.
const SEND_ROLES = ["Super Admin", "Admin", "Kundenservice"];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const TWILIO_ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID") ?? "";
const TWILIO_AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
const TWILIO_FROM = Deno.env.get("TWILIO_WHATSAPP_FROM_NUMBER") ?? "";

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhone(raw: string): string {
  return (raw ?? "").replace(/^whatsapp:/i, "").trim();
}

function ensureWhatsappPrefix(raw: string): string {
  const n = (raw ?? "").trim();
  if (!n) return "";
  return n.toLowerCase().startsWith("whatsapp:") ? n : `whatsapp:${n.startsWith("+") ? n : "+" + n}`;
}

async function twilioSend(to: string, body: string) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM) {
    throw new Error("Twilio Secrets fehlen (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_WHATSAPP_FROM_NUMBER).");
  }
  const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;
  const auth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);
  const form = new URLSearchParams({
    To: ensureWhatsappPrefix(to),
    From: ensureWhatsappPrefix(TWILIO_FROM),
    Body: body,
  });
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Twilio ${res.status}: ${data?.message ?? JSON.stringify(data)}`);
  }
  return data as { sid: string; status: string };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    // Active account with a role that may write WhatsApp conversations.
    const access = await requireCallerAccess(req, corsHeaders, SEND_ROLES);
    if ("response" in access) return access.response;
    const senderName = access.user.email ?? "Agent";

    const body = await req.json().catch(() => ({}));
    const action = body.action ?? "send";

    // Connection test
    if (action === "test_connection") {
      if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
        return json({ ok: false, error: "Secrets fehlen" }, 200);
      }
      const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}.json`;
      const auth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);
      const r = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
      const j = await r.json();
      return json({
        ok: r.ok,
        status: r.status,
        account_status: j?.status ?? null,
        friendly_name: j?.friendly_name ?? null,
        from_number: TWILIO_FROM || null,
        error: r.ok ? null : (j?.message ?? "Verbindung fehlgeschlagen"),
      });
    }

    // Sends only inside a conversation the caller may read; recipient and ticket come from that conversation.
    const conversationId: string | null = typeof body.conversation_id === "string" ? body.conversation_id : null;
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) return json({ error: "conversation_id erforderlich" }, 400);
    const text: string = String(body.message ?? body.text ?? "").trim();
    if (text.length > 1600) return json({ error: "Nachricht zu lang" }, 400);

    const { data: conv, error: cErr } = await access.caller
      .from("whatsapp_sc_conversations")
      .select("id, customer_phone, opt_out, linked_ticket_id")
      .eq("id", conversationId)
      .maybeSingle();
    if (cErr || !conv) return json({ error: "Conversation nicht gefunden" }, 404);
    if (conv.opt_out) return json({ error: "Opt-out aktiv" }, 400);
    const to: string | null = conv.customer_phone ?? null;
    const ticketId: string | null = conv.linked_ticket_id ?? null;

    let finalText = text;
    if (!finalText && typeof body.template_key === "string") {
      const { data: tpl } = await access.caller
        .from("whatsapp_sc_templates")
        .select("body")
        .eq("key", body.template_key)
        .maybeSingle();
      if (tpl?.body) finalText = tpl.body;
    }

    if (!to || !finalText) return json({ error: "Empfänger und Nachricht erforderlich" }, 400);

    // Send via Twilio
    let twilioSid: string | null = null;
    let sendStatus: "sent" | "error" = "sent";
    let errorMessage: string | null = null;
    try {
      const res = await twilioSend(to, finalText);
      twilioSid = res.sid;
    } catch (e) {
      sendStatus = "error";
      errorMessage = String((e as Error)?.message ?? e);
    }

    // Persist outbound message
    {
      await admin.from("whatsapp_sc_messages").insert({
        conversation_id: conversationId,
        ticket_id: ticketId,
        direction: "out",
        sender_name: senderName,
        sender_phone: normalizePhone(TWILIO_FROM),
        receiver_phone: normalizePhone(to),
        message_text: finalText,
        status: sendStatus,
        whatsapp_message_id: twilioSid,
        twilio_message_sid: twilioSid,
      });

      await admin
        .from("whatsapp_sc_conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", conversationId);
    }

    // Mirror to ticket_messages (only successful sends, never internal)
    if (ticketId && sendStatus === "sent") {
      await admin.from("ticket_messages").insert({
        ticket_id: ticketId,
        external_message_id: twilioSid,
        sender_type: "agent",
        sender_name: senderName,
        message: finalText,
        is_internal: false,
        source_system: "twilio_whatsapp",
      });
    }

    await admin.from("whatsapp_sync_logs").insert({
      event_type: "outbound",
      status: sendStatus,
      conversation_id: conversationId,
      ticket_id: ticketId,
      error_message: errorMessage,
      payload: { to, twilioSid },
    });

    if (sendStatus === "error") return json({ ok: false, error: errorMessage }, 502);
    return json({ ok: true, sid: twilioSid });
  } catch (err) {
    console.error("twilio-send error", err);
    return json({ error: "Senden fehlgeschlagen" }, 500);
  }
});
