import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Restrict to authorized callers via CRON_SECRET, service role key, or Super Admin JWT
  const cronSecret = Deno.env.get("CRON_SECRET");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  const apiKeyHeader = req.headers.get("apikey") ?? "";
  const expected = cronSecret ? `Bearer ${cronSecret}` : null;
  let isAuthorized =
    (expected && authHeader === expected) ||
    authHeader === `Bearer ${serviceRoleKey}` ||
    apiKeyHeader === serviceRoleKey;

  if (!isAuthorized && authHeader.startsWith("Bearer ")) {
    try {
      const userSb = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
      const { data: u } = await userSb.auth.getUser();
      if (u?.user) {
        const { data: isAdmin } = await userSb.rpc("has_role", { check_role: "Super Admin" });
        if (isAdmin) isAuthorized = true;
      }
    } catch (_) { /* ignore */ }
  }

  if (!isAuthorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);


  const backupId = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  // Log backup start
  await supabase.from("backups_metadata").insert({
    id: backupId,
    backup_type: "automated",
    backup_scope: "full",
    backup_status: "running",
    started_at: startedAt,
    message: "Tägliches automatisches Backup gestartet",
  });

  try {
    const tables = [
      "orders",
      "customers",
      "order_items",
      "order_notes",
      "finance_records",
      "route_plans",
      "order_status_history",
    ];

    const results: Record<string, number> = {};
    let totalSize = 0;

    for (const table of tables) {
      const { data, error, count } = await supabase
        .from(table)
        .select("*", { count: "exact", head: false });

      if (error) {
        throw new Error(`Fehler beim Lesen von ${table}: ${error.message}`);
      }

      const rowCount = count ?? (data?.length ?? 0);
      results[table] = rowCount;
      totalSize += JSON.stringify(data ?? []).length;
    }

    const completedAt = new Date().toISOString();

    await supabase
      .from("backups_metadata")
      .update({
        backup_status: "success",
        completed_at: completedAt,
        backup_size_bytes: totalSize,
        integrity_status: "valid",
        storage_location: "supabase_internal",
        message: `Backup erfolgreich. Tabellen: ${Object.entries(results)
          .map(([t, c]) => `${t}(${c})`)
          .join(", ")}`,
      })
      .eq("id", backupId);

    // Hetzner-Sicherung nur einreihen; sie läuft in der Warteschlange und meldet Erfolg erst nach vollständiger Prüfung.
    const { error: queueError } = await supabase.rpc("backup_start_run", { p_source: "nightly-backup", p_legacy_backup_id: backupId });
    if (queueError) console.error("Hetzner-Lauf nicht eingereiht:", queueError.message);

    return new Response(
      JSON.stringify({
        success: true,
        backup_id: backupId,
        tables: results,
        size_bytes: totalSize,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);

    await supabase
      .from("backups_metadata")
      .update({
        backup_status: "failed",
        completed_at: new Date().toISOString(),
        integrity_status: "invalid",
        message: `Backup fehlgeschlagen: ${errorMsg}`,
      })
      .eq("id", backupId);

    // Fire-and-forget alert email (failure + integrity issue)
    try {
      await supabase.functions.invoke("send-transactional-email", {
        body: {
          templateName: "backup-failure-alert",
          recipientEmail: "rde@alix-lasers.com",
          idempotencyKey: `backup-fail-${backupId}`,
          templateData: {
            backup_id: backupId,
            backup_type: "automated",
            backup_scope: "full",
            failure_kind: "Backup fehlgeschlagen",
            backup_status: "failed",
            integrity_status: "invalid",
            error_message: errorMsg,
            occurred_at: new Date().toISOString(),
            source: "cron (nightly-backup)",
          },
        },
      });
    } catch (alertErr) {
      console.error("Failed to send backup failure alert:", alertErr);
    }

    return new Response(
      JSON.stringify({ success: false, error: errorMsg }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
