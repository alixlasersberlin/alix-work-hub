import { sameTicketSender } from "../_shared/provider-auth.ts";
import { inboundMailPayload } from './payload.ts';
// Alix MailCenter – Inbound mail webhook.
// Eingehende E-Mails landen NICHT mehr im MailCenter-Posteingang, sondern
// werden direkt als Tickets in der CUSTOMER SERVICE / Ticketliste (/tickets)
// angelegt. Das Reply-To-Mapping bleibt für die Weiterleitung an die
// externen Mailboxen erhalten.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { maskEmail } from '../_shared/security-core.ts';
import { recordLoInbound } from '../_shared/last-offer-inbound.ts';
import { mailRefIds } from '../_shared/last-offer-rules.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret, svix-id, svix-timestamp, svix-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Reply-To Mapping (nur Doku – Zustellung übernimmt der Mailprovider)
const FORWARD_MAP: Record<string, string> = {
  "finance@alixwork.de": "k.trinh@alix-operation.de",
  "vertrieb@alixwork.de": "rde@alix-lasers.com",
  "service@alixwork.de": "support@alix-lasers.com",
  "news@alixwork.de": "support@alix-operation.de",
};

const MAILBOX_TO_DEPARTMENT: Record<string, string> = {
  "finance@alixwork.de": "Finance",
  "vertrieb@alixwork.de": "Vertrieb",
  "service@alixwork.de": "Service",
  "news@alixwork.de": "Marketing",
};

function pickEmail(v: any): string {
  if (!v) return "";
  if (Array.isArray(v)) return pickEmail(v[0]);
  if (typeof v === "object") return String(v.email ?? v.address ?? "");
  return String(v);
}

function pickName(v: any): string {
  if (!v) return "";
  if (Array.isArray(v)) return pickName(v[0]);
  if (typeof v === "object") return String(v.name ?? v.full_name ?? "");
  return "";
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });
    let payload: any;
    try {
      payload = inboundMailPayload(req, await req.text(), {
        cronSecret: Deno.env.get('CRON_SECRET') ?? '',
        serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
        resendSecret: Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '',
      });
    } catch {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    const data = (payload as any)?.data ?? payload;

    const fromEmail = pickEmail(data?.from);
    const fromName = pickName(data?.from);
    const toEmail = pickEmail(data?.to).toLowerCase();
    const subject = String(data?.subject ?? "(ohne Betreff)").slice(0, 500);
    const bodyText: string = data?.text ?? data?.body_text ?? data?.plain ?? "";
    const bodyHtml: string = data?.html ?? data?.body_html ?? "";
    const description = bodyText || (bodyHtml ? bodyHtml.replace(/<[^>]+>/g, " ").slice(0, 4000) : "");

    const department = MAILBOX_TO_DEPARTMENT[toEmail] ?? "Service";
    const forwardTo = FORWARD_MAP[toEmail] ?? null;

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceKey) throw new Error('Mail service configuration unavailable');
    const supabase = createClient(supabaseUrl, serviceKey);

    // ALIX Last Offer Management: Antwort auf ein Sonderangebot über In-Reply-To/References oder die Sonderangebotsnummer.
    {
      const h = data?.headers ?? {};
      const hv = (k: string) => Array.isArray(h) ? h.find((x: any) => String(x?.name).toLowerCase() === k)?.value : (h?.[k] ?? h?.[k.replace(/(^|-)([a-z])/g, (_m: string, a: string, b: string) => a + b.toUpperCase())]);
      const mid = String(data?.message_id ?? data?.email_id ?? data?.id ?? hv('message-id') ?? '').replace(/[<>]/g, '').slice(0, 255);
      if (mid && fromEmail) {
        await recordLoInbound(supabase as any, { provider: 'resend', channel: 'email', messageId: mid, from: fromEmail, to: toEmail || null, text: `${subject}\n${description}`, replyIds: mailRefIds(data?.in_reply_to, hv('in-reply-to'), hv('references')) });
      }
    }

    // Kunden-Zuordnung per Absender-Email (best effort)
    let customerId: string | null = null;
    let companyName: string | null = null;
    let customerName: string | null = fromName || null;
    if (fromEmail) {
      const { data: cust } = await supabase
        .from("customers")
        .select("id, company_name, contact_name")
        .ilike("email", fromEmail)
        .maybeSingle();
      if (cust) {
        customerId = cust.id;
        companyName = cust.company_name ?? null;
        customerName = cust.contact_name ?? customerName;
      }
    }

    // Ticket-Nummer im Betreff / Body erkennen (Format: AW-YYMMDD-XXXX)
    const searchText = `${subject}\n${description}`;
    const numMatch = searchText.match(/AW-\d{6}-[A-Z0-9]{3,}/i);
    if (numMatch) {
      const detected = numMatch[0].toUpperCase();
      const { data: existing } = await supabase
        .from("tickets")
        .select("id, ticket_number, status, customer_email")
        .eq("ticket_number", detected)
        .maybeSingle();

      if (existing?.id && sameTicketSender(fromEmail, existing.customer_email)) {
        // Als Kunden-Antwort an bestehendes Ticket anhängen
        await supabase.from("ticket_messages").insert({
          ticket_id: existing.id,
          sender_type: "customer",
          sender_name: customerName || fromEmail || null,
          sender_email: fromEmail || null,
          message: description,
          is_internal: false,
          source_system: "email_inbound",
        });

        // Ggf. wieder öffnen, wenn geschlossen
        if (existing.status === "geschlossen" || existing.status === "gelöst") {
          await supabase.from("tickets").update({
            status: "offen",
            customer_visible_status: "Kunde hat geantwortet",
          }).eq("id", existing.id);
        }

        console.log("inbound-mail: appended to existing ticket", detected);
        return new Response(
          JSON.stringify({ success: true, appended_to: existing.id, ticket_number: detected }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    const externalId =
      String(data?.message_id ?? data?.id ?? data?.headers?.["message-id"] ?? crypto.randomUUID())
        .replace(/[<>]/g, "")
        .slice(0, 255);

    // Idempotenz: gleiche Mail (message-id) darf kein zweites Ticket erzeugen
    const { data: dupe } = await supabase
      .from("tickets")
      .select("id, ticket_number")
      .eq("external_ticket_id", externalId)
      .maybeSingle();
    if (dupe?.id) {
      console.log("inbound-mail: duplicate message-id, skipping", externalId);
      return new Response(
        JSON.stringify({ success: true, duplicate: true, ticket_id: dupe.id, ticket_number: dupe.ticket_number }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: ticket, error } = await supabase
      .from("tickets")
      .insert({
        source_system: "email_inbound",
        external_ticket_id: externalId,
        department,
        status: "offen",
        priority: "Normal",
        customer_visible_status: "Ticket eingegangen",
        title: subject,
        description,
        customer_email: fromEmail || null,
        customer_name: customerName,
        company_name: companyName,
        internal_note: `Eingegangen an ${toEmail}${forwardTo ? ` (Reply-To → ${forwardTo})` : ""}`,
      })
      .select("id, ticket_number")
      .single();

    if (error) {
      // Race-Fall: parallele Zustellung derselben message-id
      if ((error as any).code === "23505") {
        const { data: existing2 } = await supabase
          .from("tickets")
          .select("id, ticket_number")
          .eq("external_ticket_id", externalId)
          .maybeSingle();
        if (existing2?.id) {
          return new Response(
            JSON.stringify({ success: true, duplicate: true, ticket_id: existing2.id, ticket_number: existing2.ticket_number }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
      console.error("inbound-mail: ticket insert failed", error);
      return new Response(
        JSON.stringify({ success: false, error: error.message }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }


    console.log("inbound-mail: ticket created", { ticket_id: ticket?.id, to: maskEmail(toEmail), from: maskEmail(fromEmail) });

    return new Response(
      JSON.stringify({ success: true, ticket_id: ticket?.id, ticket_number: ticket?.ticket_number }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("inbound-mail error", err);
    return new Response(
      JSON.stringify({ success: false, error: String((err as Error)?.message ?? err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
