// Hetzner-Sicherung. Dieser Dienst listet keine Buckets mehr und ruft sich nie selbst auf:
//  - alte Aufrufe (Nachtjob, Vollsicherung) reihen nur einen Lauf in die Warteschlange ein,
//  - action "work" bearbeitet einen kleinen reservierten Stapel (angestoßen vom Taktgeber in der Datenbank),
//  - action "alerts" versendet offene Warnungen an genau einen Empfänger,
//  - verify:true bleibt der lesende Abgleich älterer Sicherungen für Admins.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { machineAuthorized, requireJobAccess } from "../_shared/job-auth.ts";
import { intentOf } from "./rules.ts";
import { hetznerConfigured, hetznerStore } from "./s3.ts";
import { runWorker, type SourceObject } from "./worker.ts";
import { sendAlerts } from "./alerts.ts";
import { legacyVerify } from "./legacy-verify.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const intent = intentOf(await req.clone().json().catch(() => ({})));
  const machine = machineAuthorized(req, Deno.env.get("CRON_SECRET") ?? "", serviceKey);
  if (!machine) {
    if (intent.action !== "verify") return json({ error: "Unauthorized" }, 401);
    const denied = await requireJobAccess(req, corsHeaders, ["Admin", "Super Admin"]);
    if (denied) return denied;
  }
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data;
  };

  try {
    if (intent.action === "enqueue") {
      const run = await rpc("backup_start_run", { p_source: intent.source, p_legacy_backup_id: intent.backupId, p_force: false });
      return json({ success: true, queued: true, ...run }, 202);
    }
    if (intent.action === "status") {
      const { data, error } = await admin.from("backup_runs")
        .select("id,status,trigger_source,started_at,verified_at,last_progress_at,items_total,bytes_total,error,restore_status")
        .order("started_at", { ascending: false }).limit(5);
      if (error) throw new Error(error.message);
      return json({ success: true, runs: data });
    }
    if (intent.action === "alerts") {
      const result = await sendAlerts(rpc, async (body) => {
        const res = await fetch(`${supabaseUrl}/functions/v1/send-transactional-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        });
        await res.body?.cancel();
        return res.status;
      });
      return json({ success: true, ...result });
    }
    if (!hetznerConfigured()) return json({ success: false, error: "Sicherungsziel ist nicht eingerichtet" }, 500);
    if (intent.action === "verify") return await legacyVerify(admin, { backup_id: intent.backupId }, json);

    const source = async (bucket: string, name: string): Promise<SourceObject | null> => {
      const path = name.split("/").map(encodeURIComponent).join("/");
      const res = await fetch(`${supabaseUrl}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${path}`, {
        headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
      });
      if (res.status === 404 || res.status === 400) { await res.body?.cancel(); return null; }
      if (!res.ok) { await res.body?.cancel(); throw new Error(`Quelle nicht lesbar: HTTP ${res.status}`); }
      return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "application/octet-stream" };
    };
    const work = runWorker({ rpc, s3: hetznerStore(), source, owner: `w-${crypto.randomUUID()}`, now: () => Date.now(), budgetMs: 40_000 })
      .then((s) => { console.log("backup worker", JSON.stringify(s)); return s; });
    if (intent.wait) return json({ success: true, ...(await work) });
    // Der Taktgeber wartet nicht auf die Antwort; die Arbeit läuft begrenzt im Hintergrund zu Ende.
    // @ts-ignore EdgeRuntime ist in der Supabase-Laufzeit vorhanden
    EdgeRuntime.waitUntil(work.catch((e) => console.error("backup worker failed", e instanceof Error ? e.message : "error")));
    return json({ success: true, accepted: true }, 202);
  } catch (e) {
    console.error("sync-backup-to-hetzner", e instanceof Error ? e.message : "error");
    return json({ success: false, error: e instanceof Error ? e.message : "Fehler" }, 500);
  }
});
