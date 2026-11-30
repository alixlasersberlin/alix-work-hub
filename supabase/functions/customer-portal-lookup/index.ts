// Public edge function: customer portal status lookup.
// Validates order_number + zip + email against existing records and
// returns a SAFE, derived status payload. No auth required.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { z } from "https://esm.sh/zod@3.23.8";
import { buildJourney } from "../_shared/delivery-journey.ts";
import { issuePortalToken } from '../_shared/portal-session.ts';
import { issueCodeChallenge, verifyCodeChallenge } from '../_shared/portal-otp.ts';
import { sixDigitCode } from '../_shared/otp-code.ts';
import { escapeHtml, maskEmail } from '../_shared/security-core.ts';
import '../_shared/global-bcc.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BodySchema = z.object({
  order_number: z.string().trim().min(1).max(64),
  zip: z.string().trim().min(2).max(16),
  email: z.string().trim().email().max(255),
  // Second step: six-digit code from the e-mail plus the challenge returned by the first step.
  code: z.string().trim().regex(/^\d{6}$/).optional(),
  challenge: z.string().trim().max(120).optional(),
}).refine(b => !b.code === !b.challenge, { message: 'code_and_challenge_required', path: ['code'] });

const CODE_SEND_MAX = 3, CODE_SEND_WINDOW_SEC = 900;
const CODE_VERIFY_MAX = 5, CODE_VERIFY_WINDOW_SEC = 600;

async function sendCodeMail(to: string, code: string, name: string | null): Promise<boolean> {
  const lovableKey = Deno.env.get('LOVABLE_API_KEY'), resendKey = Deno.env.get('RESEND_API_KEY');
  if (!lovableKey || !resendKey) return false;
  const html = `<p>${name ? `Guten Tag ${escapeHtml(name)},` : 'Guten Tag,'}</p>
<p>Ihr Bestätigungscode für die Statusabfrage lautet:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>
<p>Der Code ist 10 Minuten gültig. Falls Sie keine Abfrage gestartet haben, können Sie diese E-Mail ignorieren.</p>
<p>Ihr Alix Lasers Team</p>`;
  try {
    const res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lovableKey}`, 'X-Connection-Api-Key': resendKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Alix Lasers <noreply@alixwork.de>', to: [to], subject: `Ihr Bestätigungscode: ${code}`, html,
        headers: { 'X-Alix-No-System-Copies': '1' } }),
    });
    await res.body?.cancel();
    return res.ok;
  } catch { return false; }
}

const STATUS_TEXTS: Record<string, { code: number; label: string; text: string }> = {
  awaiting_deposit: {
    code: 1, label: "Warten auf Anzahlung",
    text: "Wir warten aktuell noch auf den Eingang Ihrer Anzahlung. Sobald die Zahlung verbucht wurde, wird Ihre Bestellung weiterbearbeitet.",
  },
  received: {
    code: 2, label: "Bestellung eingegangen",
    text: "Ihre Bestellung wurde erfolgreich erfasst und befindet sich aktuell in Bearbeitung.",
  },
  financing_check: {
    code: 3, label: "Prüfung Finanzierung / Vertrag",
    text: "Ihre Finanzierung bzw. Ihre Vertragsunterlagen werden derzeit geprüft.",
  },
  confirmed: {
    code: 4, label: "Bestellung bestätigt",
    text: "Ihre Bestellung wurde bestätigt und für die weitere Bearbeitung freigegeben.",
  },
  in_production: {
    code: 5, label: "In Produktion",
    text: "Ihr Gerät befindet sich aktuell in Produktion.",
  },
  qc: {
    code: 6, label: "Qualitätskontrolle",
    text: "Ihr Gerät befindet sich derzeit in der Qualitätskontrolle.",
  },
  shipping_prep: {
    code: 7, label: "Versandvorbereitung",
    text: "Ihr Gerät wird aktuell für den Versand vorbereitet.",
  },
  shipping_planned: {
    code: 8, label: "Versand / Lieferung geplant",
    text: "Ihre Lieferung befindet sich in Planung. Sie erhalten in Kürze weitere Informationen zum Liefertermin.",
  },
  delivered: {
    code: 9, label: "Ausgeliefert",
    text: "Ihre Bestellung wurde ausgeliefert. Vielen Dank für Ihr Vertrauen in Alix Lasers.",
  },
  needs_info: {
    code: 10, label: "Rückfrage erforderlich",
    text: "Für die weitere Bearbeitung Ihrer Bestellung benötigen wir noch zusätzliche Informationen. Bitte kontaktieren Sie unseren Support.",
  },
};

function normZip(v: any): string {
  return String(v ?? "").replace(/\s+/g, "").trim();
}
function normEmail(v: any): string {
  return String(v ?? "").trim().toLowerCase();
}
function normOrderNumber(v: any): string {
  // Strip Austria UI suffix "-AT" if user typed it; DB stores raw Zoho number.
  return String(v ?? "").trim().replace(/-AT$/i, "");
}

// Kunden tippen die Nummer oft unvollständig: "04350", "2026-04350", "ab 2026-04350".
// Wir bauen daraus mehrere Kandidaten und suchen zusätzlich per Suffix-Match.
function orderNumberCandidates(input: string): { exact: string[]; suffix: string | null } {
  const base = input.replace(/\s+/g, "").toUpperCase();
  const stripped = base.replace(/^AB-?/, "");
  const set = new Set<string>([base, stripped, `AB-${stripped}`]);
  // reiner Ziffernblock am Ende, z.B. "04350"
  const m = stripped.match(/(\d{3,})$/);
  const suffix = m ? m[1] : null;
  return { exact: [...set].filter(Boolean), suffix };
}


// Rate-Limit für öffentlichen Portal-Lookup
const PORTAL_MAX = 15;
const PORTAL_WINDOW_SEC = 300; // 5 min

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(JSON.stringify({ ok: false, error: "invalid_input" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const orderNumber = normOrderNumber(parsed.data.order_number);
    const zip = normZip(parsed.data.zip);
    const email = normEmail(parsed.data.email);

    if (!orderNumber || !zip || !email) {
      return new Response(JSON.stringify({ ok: false, error: "missing_fields" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
    const ua = req.headers.get('user-agent') ?? '';

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Rate-Limit gegen Brute-Force auf Bestellnummern
    try {
      const bucket = `portal-lookup:${ip || email || 'anon'}`;
      const { data: limited } = await supabase.rpc('check_rate_limit', {
        _bucket: bucket,
        _max: PORTAL_MAX,
        _window_seconds: PORTAL_WINDOW_SEC,
      });
      if (limited === true) {
        try {
          await supabase.rpc('log_audit_event', {
            _action: 'rate_limit_hit',
            _module: 'customer_portal',
            _record_id: null,
            _details: { endpoint: 'customer-portal-lookup', ip, email } as any,
            _ip_address: ip || null,
            _user_agent: ua || null,
          });
        } catch { /* ignore */ }
        return new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), {
          status: 429,
          headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': String(PORTAL_WINDOW_SEC) },
        });
      }
    } catch { /* never block on limiter errors */ }

    const ORDER_COLS =
      "id, order_number, order_status, order_date, updated_at, deposit_ok, expected_shipment_date, billing_address, shipping_address, customer_id, source_system";

    const { exact, suffix } = orderNumberCandidates(orderNumber);

    let order: any = null;
    {
      const { data } = await supabase
        .from("orders")
        .select(ORDER_COLS)
        .in("order_number", exact)
        .limit(2);
      if (data && data.length === 1) order = data[0];
      else if (data && data.length > 1) order = data[0];
    }

    // Fallback: Kunde hat nur den Zahlenteil eingegeben (z. B. "04350")
    if (!order && suffix) {
      const { data } = await supabase
        .from("orders")
        .select(ORDER_COLS)
        .ilike("order_number", `%${suffix}`)
        .limit(5);
      if (data && data.length > 0) {
        // Nur eindeutig zuordenbar, wenn zusätzlich PLZ/E-Mail passen (weiter unten geprüft)
        order = data.length === 1 ? data[0] : null;
        if (!order) {
          // Mehrdeutig: den Treffer nehmen, dessen Kunde die E-Mail trägt
          const ids = data.map((o: any) => o.customer_id).filter(Boolean);
          const { data: custs } = await supabase
            .from("customers")
            .select("id, email")
            .in("id", ids);
          const match = (custs ?? []).find((c: any) => normEmail(c.email) === email);
          if (match) order = data.find((o: any) => o.customer_id === match.id) ?? null;
        }
      }
    }

    if (!order) {
      return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }


    const { data: customer } = await supabase
      .from("customers")
      .select("email, company_name, contact_name, billing_address, shipping_address")
      .eq("id", order.customer_id)
      .maybeSingle();

    const billZip = normZip(
      (order.billing_address as any)?.zip ?? (customer?.billing_address as any)?.zip,
    );
    const shipZip = normZip(
      (order.shipping_address as any)?.zip ?? (customer?.shipping_address as any)?.zip,
    );
    const custEmail = normEmail(customer?.email);

    const zipOk = zip && (zip === billZip || zip === shipZip);
    const emailOk = email && email === custEmail;

    if (!zipOk || !emailOk) {
      return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- E-Mail-Code (Nutzerentscheid 30.11.2026): Status erst nach korrektem Code ----
    const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), {
      status, headers: { ...corsHeaders, "Content-Type": "application/json", ...extra },
    });
    const limitedFor = async (bucket: string, max: number, windowSec: number, failClosed: boolean) => {
      try {
        const { data, error } = await supabase.rpc('check_rate_limit', { _bucket: bucket, _max: max, _window_seconds: windowSec });
        return error ? failClosed : data === true;
      } catch { return failClosed; }
    };
    if (!parsed.data.code) {
      if (await limitedFor(`portal-code-send:${order.id}`, CODE_SEND_MAX, CODE_SEND_WINDOW_SEC, false)) {
        return reply({ ok: false, error: 'rate_limited' }, 429, { 'Retry-After': String(CODE_SEND_WINDOW_SEC) });
      }
      const code = sixDigitCode();
      const challenge = await issueCodeChallenge(order.id, code);
      if (!(await sendCodeMail(custEmail, code, customer?.contact_name || customer?.company_name || null))) {
        return reply({ ok: false, error: 'code_send_failed' });
      }
      return reply({ ok: true, step: 'code_required', challenge, email_hint: maskEmail(custEmail) });
    }
    // Verification attempts are capped per order; limiter failures block instead of allowing guesses.
    if (await limitedFor(`portal-code-verify:${order.id}`, CODE_VERIFY_MAX, CODE_VERIFY_WINDOW_SEC, true)) {
      return reply({ ok: false, error: 'rate_limited' }, 429, { 'Retry-After': String(CODE_VERIFY_WINDOW_SEC) });
    }
    if (!(await verifyCodeChallenge(parsed.data.challenge, order.id, parsed.data.code))) {
      return reply({ ok: false, error: 'invalid_code' });
    }

    // Derive portal status
    const os = String(order.order_status || "").toLowerCase();
    let key = "received";

    if (os === "storniert") {
      key = "needs_info";
    } else if (os === "hold" || os === "anwalt") {
      key = "needs_info";
    } else if (os === "geliefert" || os === "abgeschlossen") {
      key = "delivered";
    } else if (os === "teilgeliefert") {
      key = "shipping_planned";
    } else {
      // Production state
      const { data: po } = await supabase
        .from("production_orders")
        .select("status, approval_status, sent_at")
        .eq("order_id", order.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const hasApprovedPO = po && po.approval_status === "approved" && po.status === "gesendet";

      // Financing check
      const { data: bf } = await supabase
        .from("bank_financing_requests")
        .select("status")
        .eq("order_id", order.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (hasApprovedPO) {
        if (order.expected_shipment_date) key = "shipping_prep";
        else key = "in_production";
      } else if (bf && bf.status === "pending") {
        key = "financing_check";
      } else if (!order.deposit_ok) {
        key = "awaiting_deposit";
      } else {
        key = "confirmed";
      }
    }

    // Optional tracking note (stored in order_notes with note_type='portal_tracking')
    const { data: trackNote } = await supabase
      .from("order_notes")
      .select("note_text")
      .eq("order_id", order.id)
      .eq("note_type", "portal_tracking")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // ---- Erweiterter Lieferstatus (Delivery Journey) ----
    let delivery: any = null;
    try {
      const [ods, appr, po2, appt, items, odEvents, odBlockers] = await Promise.all([
        supabase.from("order_delivery_status").select("*").eq("order_id", order.id).maybeSingle(),
        supabase.from("delivery_approvals").select("*").eq("order_id", order.id).maybeSingle(),
        supabase.from("production_orders").select("status, approval_status, seriennummer, liefertermin")
          .eq("order_id", order.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("delivery_appointments")
          .select("id, status, planned_date, time_window_start, time_window_end, confirmed_at, delivered_at, serial_number, device_name")
          .eq("order_id", order.id).order("planned_date", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("order_items").select("item_name, quantity, item_order").eq("order_id", order.id).order("item_order"),
        supabase.from("order_delivery_events").select("title, description, created_at")
          .eq("order_id", order.id).eq("visible_to_customer", true).order("created_at", { ascending: false }).limit(50),
        supabase.from("order_delivery_blockers").select("blocker_status, customer_visible_message")
          .eq("order_id", order.id).neq("blocker_status", "resolved"),
      ]);


      let tourStop: any = null;
      let trackingEvents: any[] = [];
      if (appt.data?.id) {
        const [stopRes, evRes] = await Promise.all([
          supabase.from("delivery_tour_stops")
            .select("position, planned_arrival, actual_arrival, stop_status, delivery_tours(status, tour_date)")
            .eq("appointment_id", appt.data.id).maybeSingle(),
          supabase.from("delivery_tracking_events").select("event_type, message, created_at")
            .eq("appointment_id", appt.data.id).eq("visible_to_customer", true)
            .order("created_at", { ascending: false }).limit(30),
        ]);
        tourStop = stopRes.data
          ? { ...stopRes.data, tour_status: (stopRes.data as any).delivery_tours?.status ?? null }
          : null;
        trackingEvents = evRes.data ?? [];
      }

      delivery = buildJourney({
        order,
        status: ods.data ?? null,
        approvals: appr.data ?? null,
        productionOrder: po2.data ?? null,
        appointment: appt.data ?? null,
        tourStop,
        trackingEvents,
        items: items.data ?? [],
        events: odEvents.data ?? [],
        blockers: odBlockers.data ?? [],
      });
    } catch (e) {
      console.error("[customer-portal-lookup] delivery journey", e);
    }

    const status = STATUS_TEXTS[key];

    const payload = {
      ok: true,
      portal_token: await issuePortalToken(order.id),
      order_number: order.order_number,
      status_code: status.code,
      status_label: status.label,
      status_text: status.text,
      expected_delivery: order.expected_shipment_date,
      tracking_number: trackNote?.note_text || null,
      customer_name: customer?.contact_name || customer?.company_name || null,
      order_date: (order as any).order_date ?? null,
      delivery,
    };

    return new Response(JSON.stringify(payload), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("[customer-portal-lookup]", e);
    return new Response(JSON.stringify({ ok: false, error: "server_error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
