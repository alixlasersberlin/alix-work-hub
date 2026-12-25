// Public edge function for the AlixWork AI Sales Wizard.
// Validates input, verifies Turnstile, deduplicates against customers,
// runs Lovable AI lead-scoring, inserts sales_leads + follow-ups, notifies sales.
import { createClient } from "npm:@supabase/supabase-js@2";
import { Body, isPremium, requestMetadata, verifyPremiumTurnstile, type WizardInput } from "./contract.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};


async function verifyTurnstile(token: string | null | undefined, ip: string) {
  const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!secret) return true; // not configured -> allow
  if (!token) {
    // Widget konnte nicht geladen werden (z.B. Domain nicht freigegeben) -> Fail-Open
    console.warn("turnstile: no token supplied, failing open");
    return true;
  }
  try {
    const form = new FormData();
    form.append("secret", secret);
    form.append("response", token);
    form.append("remoteip", ip);
    const r = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body: form },
    );
    const j = await r.json().catch(() => ({ success: false }));
    if (!j.success) {
      const codes: string[] = j["error-codes"] || [];
      console.warn("turnstile failed", codes);
      // Konfigurationsfehler (Domain/Sitekey) sollen echte Leads nicht blockieren
      if (codes.some((c) =>
        ["invalid-input-secret", "invalid-input-response", "bad-request", "timeout-or-duplicate"].includes(c)
      )) return true;
    }
    return !!j.success;
  } catch (e) {
    console.error("turnstile error", e);
    return true;
  }
}

async function scoreLead(input: WizardInput): Promise<{
  score: number;
  category: string;
  priority: string;
  summary: string;
}> {
  const key = Deno.env.get("LOVABLE_API_KEY");
  // Rule-based fallback
  const ruleScore = (() => {
    let s = 30;
    s += Math.min(40, input.interests.length * 12);
    s += Math.min(20, input.additional_interests.length * 6);
    if (input.delivery_preference === "schnellstmöglich") s += 20;
    else if (input.delivery_preference === "2–4 Wochen") s += 12;
    else if (input.delivery_preference === "4–8 Wochen") s += 6;
    if (input.consultation_type === "Studio Beratung" ||
        input.consultation_type === "Alix Showroom") s += 10;
    if (input.consultation_type === "Videoberatung") s += 6;
    if (input.company) s += 5;
    return Math.max(0, Math.min(100, s));
  })();
  const cat = (s: number) =>
    s >= 85 ? "Sofortkontakt" : s >= 70 ? "Heiß" : s >= 45 ? "Warm" : "Kalt";

  if (!key || isPremium(input)) {
    return {
      score: ruleScore,
      category: cat(ruleScore),
      priority: ruleScore >= 80 ? "Hoch" : ruleScore >= 50 ? "Mittel" : "Niedrig",
      summary: "Regelbasierter Score (keine AI verfügbar).",
    };
  }
  try {
    const r = await fetch(
      "https://ai.gateway.lovable.dev/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: "google/gemini-3-flash-preview",
          messages: [
            {
              role: "system",
              content:
                "Du bist Vertriebs-KI für Alix Lasers. Antworte AUSSCHLIESSLICH mit kompaktem JSON: {score:0-100, category:'Kalt'|'Warm'|'Heiß'|'Sofortkontakt', priority:'Niedrig'|'Mittel'|'Hoch', summary:string (max 280 Zeichen, Deutsch)}. Score basiert auf Kaufabsicht, Interessenbreite, Lieferzeitraum (schneller = höher), Beratungsart (Studio/Showroom = höher), Vollständigkeit. Keine Markdown-Codefences.",
            },
            {
              role: "user",
              content: JSON.stringify({
                interests: input.interests,
                additional_interests: input.additional_interests,
                delivery_preference: input.delivery_preference,
                consultation_type: input.consultation_type,
                company: input.company,
                notes: input.notes,
                rule_score_hint: ruleScore,
              }),
            },
          ],
        }),
      },
    );
    if (!r.ok) throw new Error(`AI ${r.status}`);
    const j = await r.json();
    const txt: string = j?.choices?.[0]?.message?.content ?? "";
    const cleaned = txt.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);
    const score = Math.max(0, Math.min(100, Number(parsed.score) || ruleScore));
    return {
      score,
      category: String(parsed.category || cat(score)),
      priority: String(parsed.priority || (score >= 80 ? "Hoch" : "Mittel")),
      summary: String(parsed.summary || "").slice(0, 400),
    };
  } catch (e) {
    console.error("AI scoring failed", e);
    return {
      score: ruleScore,
      category: cat(ruleScore),
      priority: ruleScore >= 80 ? "Hoch" : ruleScore >= 50 ? "Mittel" : "Niedrig",
      summary: "Regelbasierter Score (AI-Fallback).",
    };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400, headers: corsHeaders });
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: "invalid_input", details: parsed.error.flatten().fieldErrors },
      { status: 400, headers: corsHeaders },
    );
  }
  const input = parsed.data;

  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "0.0.0.0";
  const isInternal = input.source === "alixwork_wizard_internal";
  if (!isInternal) {
    const ok = isPremium(input)
      ? await verifyPremiumTurnstile(input.turnstile_token, Deno.env.get("TURNSTILE_SECRET_KEY"), ip)
      : await verifyTurnstile(input.turnstile_token, ip);
    if (!ok) {
      return Response.json({ error: "captcha_failed" }, { status: 403, headers: corsHeaders });
    }
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(url, srv, { auth: { persistSession: false } });

  // Telefonnummer serverseitig normalisieren: "+<CC> <digits>" ohne führende 0
  {
    const cc = (input.country_code || "").trim();
    const raw = (input.phone || "").trim();
    let digits = raw.replace(/\D/g, "");
    if (raw.startsWith("+")) {
      const ccDigits = cc.replace(/\D/g, "");
      if (ccDigits && digits.startsWith(ccDigits)) digits = digits.slice(ccDigits.length);
    } else if (digits.startsWith("00")) {
      const ccDigits = cc.replace(/\D/g, "");
      digits = digits.slice(2);
      if (ccDigits && digits.startsWith(ccDigits)) digits = digits.slice(ccDigits.length);
    }
    digits = digits.replace(/^0+/, "");
    if (digits) input.phone = cc ? `${cc} ${digits}` : digits;
  }

  // Duplicate check (email → phone → company)
  let matched_customer_id: string | null = null;
  try {
    const e = input.email.toLowerCase();
    const { data: byEmail } = await supabase
      .from("customers").select("id").ilike("email", e).maybeSingle();
    if (byEmail?.id) matched_customer_id = byEmail.id;
    if (!matched_customer_id) {
      const { data: byPhone } = await supabase
        .from("customers").select("id").eq("phone", input.phone).maybeSingle();
      if (byPhone?.id) matched_customer_id = byPhone.id;
    }
    if (!matched_customer_id && input.company) {
      const { data: byCo } = await supabase
        .from("customers").select("id").ilike("company_name", input.company).maybeSingle();
      if (byCo?.id) matched_customer_id = byCo.id;
    }
  } catch (e) {
    console.warn("dupe check failed", e);
  }

  const ai = await scoreLead(input);

  const requestedProducts = [...input.interests, ...input.additional_interests]
    .filter(Boolean).join(", ") || null;

  const insertPayload = {
    source: input.source,
    form_name: isPremium(input) ? "ALIX Premium Beratung" : "Alix AI Sales Wizard",
    external_id: `wizard-${crypto.randomUUID()}`,
    first_name: input.first_name,
    last_name: input.last_name,
    company: input.company,
    email: input.email,
    phone: input.phone,
    country: null,
    country_code: input.country_code,
    requested_products: requestedProducts,
    message: input.notes,
    notes: input.notes,
    interests: input.interests,
    additional_interests: input.additional_interests,
    delivery_preference: input.delivery_preference,
    consultation_type: input.consultation_type,
    service_rating: input.service_rating ?? null,
    consent_data: input.consent_data,
    consent_contact: input.consent_contact,
    lead_score: ai.score,
    score_category: ai.category,
    ai_priority: ai.priority,
    ai_summary: ai.summary,
    lead_status: "Importiert - Angebot offen",
    // Öffentliches Formular: Kundenzuordnung nur als Hinweis, nie automatisch verknüpfen.
    converted_customer_id: null,
    metadata: { ip, user_agent: req.headers.get("user-agent") || null, possible_customer_id: matched_customer_id, ...requestMetadata(input) },
  };

  const { data: lead, error } = await supabase
    .from("sales_leads").insert(insertPayload).select("id").single();

  if (error || !lead) {
    console.error("insert lead failed", error);
    return Response.json({ error: "insert_failed", message: error?.message }, { status: 500, headers: corsHeaders });
  }

  // Auto follow-ups
  try {
    // The existing insert trigger labels every new lead as a callback.
    // Relabel only that fresh Premium task; never alter existing leads/tasks.
    if (isPremium(input)) {
      const { error: taskError } = await supabase.from("sales_followups")
        .update({ type: "Wiedervorlage", title: `Beratung über gewählten Weg: ${input.consultation_type}`, description: "Ausdrücklich angeforderte Premium-Beratung; keine Marketingeinwilligung." })
        .eq("lead_id", lead.id).eq("type", "Rückruf")
        .eq("title", "Kontaktaufnahme erforderlich")
        .eq("description", "Automatisch erzeugt nach Lead-Import");
      if (taskError) console.warn("premium followup labeling failed");
    }
    const tasks: Array<Record<string, unknown>> = [];
    if (ai.score >= 80) {
      tasks.push({
        lead_id: lead.id,
        type: isPremium(input) ? "Wiedervorlage" : "Rückruf",
        title: isPremium(input) ? `Beratung über gewählten Weg: ${input.consultation_type}` : "Sofort kontaktieren (Lead-Score hoch)",
        due_date: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        status: "Offen",
      });
    }
    if (isPremium(input) ? input.consultation_type.split(",").map((v) => v.trim()).includes("Videoberatung") : input.consultation_type === "Videoberatung") {
      tasks.push({
        lead_id: lead.id,
        type: "Termin",
        title: "Videoberatung planen",
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        status: "Offen",
      });
    }
    if (input.additional_interests?.includes("Finanzierungsmöglichkeiten") ||
        input.additional_interests?.includes("Mietkauf / Miete / Smart Impulse")) {
      tasks.push({
        lead_id: lead.id,
        type: "Wiedervorlage",
        title: "Finance Team informieren",
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        status: "Offen",
      });
    }
    if (input.additional_interests?.includes("NiSV Ausbildung") ||
        input.additional_interests?.includes("Laserschulung") ||
        input.interests?.some((value) => value === "Alix Academy" || value === "Professional Kurs")) {
      tasks.push({
        lead_id: lead.id,
        type: "Wiedervorlage",
        title: "Academy informieren",
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        status: "Offen",
      });
    }
    if (tasks.length) await supabase.from("sales_followups").insert(tasks);
  } catch (e) {
    console.warn("followups failed", e);
  }

  // Notify sales roles via mail_notifications
  try {
    const { data: salesUsers } = await supabase
      .from("user_roles")
      .select("user_id, role")
      .in("role", ["Vertrieb", "Vertriebsleitung", "Admin", "Super Admin"]);
    const ids = Array.from(new Set((salesUsers || []).map((r) => r.user_id)));
    if (ids.length) {
      const rows = ids.map((uid) => ({
        user_id: uid,
        title: `Neue Anfrage (Score ${ai.score} – ${ai.category})`,
        body: `${input.first_name} ${input.last_name}${input.company ? " · " + input.company : ""} – ${requestedProducts ?? "ohne Produktwunsch"}`,
        link: `/verkauf/anfragen/${lead.id}`,
        kind: "sales_lead",
        read: false,
      }));
      await supabase.from("mail_notifications").insert(rows);
    }
  } catch (e) {
    console.warn("notify failed", e);
  }

  // Integration log (best effort)
  try {
    await supabase.from("integration_logs").insert({
      source: input.source,
      kind: "sales_wizard_submit",
      status: "ok",
      payload: { lead_id: lead.id, score: ai.score, category: ai.category },
    });
  } catch { /* ignore */ }

  // Interne Benachrichtigung an Vertrieb (homebln + rde)
  try {
    await supabase.functions.invoke("send-transactional-email", {
      body: {
        templateName: "sales-lead-internal-notification",
        recipientEmail: "support@alix-lasers.com",
        idempotencyKey: `sales-lead-internal-${lead.id}`,
        extraCc: ["rde@alix-lasers.com"],
        skipDefaultCopies: true,
        templateData: {
          lead_id: lead.id,
          source: input.source,
          first_name: input.first_name,
          last_name: input.last_name,
          company: input.company,
          email: input.email,
          phone: input.phone,
          country_code: input.country_code,
          interests: input.interests,
          additional_interests: input.additional_interests,
          requested_products: requestedProducts,
          delivery_preference: input.delivery_preference,
          consultation_type: input.consultation_type,
          notes: input.notes,
          lead_score: ai.score,
          score_category: ai.category,
          ai_priority: ai.priority,
          ai_summary: ai.summary,
          app_base_url: "https://alixwork.de",
        },
      },
    });
  } catch (e) {
    console.warn("internal lead notification failed", e);
  }

  // Premium: no automatic customer email outside their selected consultation method.
  // Legacy confirmation remains unchanged.
  if (!isPremium(input)) try {
    await supabase.functions.invoke("send-transactional-email", {
      body: {
        templateName: "sales-wizard-confirmation",
        recipientEmail: input.email,
        idempotencyKey: `sales-wizard-${lead.id}`,
        extraCc: ["support@alix-lasers.com"],
        skipDefaultCopies: true,
        templateData: {
          first_name: input.first_name,
          last_name: input.last_name,
          company: input.company,
          email: input.email,
          phone: input.phone,
          country_code: input.country_code,
          interests: input.interests,
          additional_interests: input.additional_interests,
          delivery_preference: input.delivery_preference,
          consultation_type: input.consultation_type,
          notes: input.notes,
          service_rating: input.service_rating,
        },
      },
    });
  } catch (e) {
    console.warn("confirmation email failed", e);
  }

  // SMS-Benachrichtigung an alle Super Admins (Twilio) über neue Anfrage
  try {
    const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const token = Deno.env.get("TWILIO_AUTH_TOKEN");
    const from = Deno.env.get("TWILIO_SMS_FROM_NUMBER") ?? Deno.env.get("TWILIO_FROM_NUMBER");
    if (sid && token && from) {
      // Empfänger: Telefonnummern aller aktiven Super Admins + Fallback-Nummer
      const recipients = new Set<string>(["+491711651000"]);
      try {
        const { data: sa } = await supabase
          .from("user_roles").select("user_id").eq("role", "Super Admin");
        const ids = Array.from(new Set((sa || []).map((r) => r.user_id)));
        if (ids.length) {
          const { data: profs } = await supabase
            .from("user_profiles")
            .select("phone_number, is_active")
            .in("id", ids);
          for (const p of profs || []) {
            const n = (p as { phone_number?: string | null; is_active?: boolean });
            if (n.is_active === false) continue;
            const num = (n.phone_number || "").trim().replace(/[\s/()-]/g, "");
            if (/^\+\d{8,15}$/.test(num)) recipients.add(num);
          }
        }
      } catch (e) {
        console.warn("super admin phone lookup failed", e);
      }

      // Kurz & nur GSM-Zeichen: passt in 1 SMS statt 3 (kein "·", keine lange ID).
      const name = `${input.first_name ?? ""} ${input.last_name}`.trim();
      const gsm = (t: string) => t.normalize("NFKD").replace(/[^\x20-\x7E\n]/g, "");
      const body = gsm(
        `AlixWork Anfrage: ${name}${input.company ? `, ${input.company}` : ""}, ${input.phone ?? ""}, Score ${ai.score}. alixwork.de/verkauf/anfragen`,
      ).slice(0, 160);

      for (const to of recipients) {
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
          {
            method: "POST",
            headers: {
              Authorization: "Basic " + btoa(`${sid}:${token}`),
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ To: to, From: from, Body: body }).toString(),
          },
        );
        if (!res.ok) console.warn("twilio sms failed", res.status);
      }
    } else {
      console.warn("twilio sms skipped: secrets missing");
    }
  } catch (e) {
    console.warn("twilio sms error", e);
  }



  return Response.json(
    { ok: true, lead_id: lead.id, score: ai.score, category: ai.category },
    { headers: corsHeaders },
  );
});
