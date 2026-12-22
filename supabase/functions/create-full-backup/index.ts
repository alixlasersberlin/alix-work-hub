import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { deleteFailedBackups } from "./cleanup.ts";

type BackupAdminClient = any;

type BackupFileEntry = {
  table: string;
  path: string;
  rows: number;
  size_bytes: number;
  sha256?: string;
};

type BackupState = {
  phase: "tables" | "storage" | "finalizing";
  tableIndex: number;
  rowOffset: number;
  partIndex: number;
  bucketIndex: number;
  counts: Record<string, number>;
  files: BackupFileEntry[];
  storageIndexFiles: string[];
  totalSize: number;
  storageFileCount: number;
  // Keyset-Pagination: letzte gelesene id der aktuellen Tabelle.
  // Vermeidet Deep-OFFSET-Timeouts bei großen Tabellen (audit_logs & Co.).
  lastId?: string | null;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const BACKUP_TABLES = [
  "academy_bookings","academy_sessions","ai_service_analyses","ai_service_logs",
  "aic_analysis_runs","aic_forecasts","aic_insights","aic_report_schedules","aic_reports","aic_tasks",
  "alix_sign_audit_log","alix_sign_requests","alix_sign_signatures",
  "alixdocs_ai_jobs","alixdocs_approval_chains","alixdocs_approval_states",
  "alixdocs_audit_log","alixdocs_categories","alixdocs_document_links",
  "alixdocs_documents","alixdocs_match_feedback","alixdocs_matching_rules",
  "alixdocs_portal_shares","alixdocs_share_links","alixdocs_smart_config",
  "alixdocs_versions",
  "alixsmart_migration_logs","alixsmart_migration_map","alixsmart_products",
  "api_rate_limits","app_settings","audit_findings","audit_logs",
  "backup_notifications","backup_schedules","backup_settings","backups_metadata",
  "bank_financing_requests","bugs","capa_actions","capas",
  "copilot_audit_log","copilot_departments","copilot_import_jobs","copilot_knowledge_entries",
  "copilot_module_access","copilot_settings","copilot_source_files","copilot_sources",
  "customer_communication_log","customer_notes",
  "customer_portal_document_downloads","customer_portal_quote_responses",
  "customer_portal_ticket_messages","customer_portal_tickets","customer_portal_users",
  "customer_sms_logs","customers","deleted_customers","departments",
  "device_health_scores","device_lifecycle","device_maintenance",
  "dispatch_attachments","dispatch_checklist_runs","dispatch_checklists",
  "dispatch_signatures","dispatch_used_parts","dispatch_vehicles",
  "email_send_log","email_templates","email_unsubscribe_tokens",
  "finance_accounts","finance_ai_insights","finance_anomalies","finance_approvals",
  "finance_asset_depreciations","finance_assets","finance_automation_runs","finance_automations",
  "finance_bank_accounts","finance_bank_lines","finance_bank_statements","finance_budgets",
  "finance_cashflow_items","finance_cashflow_plans","finance_consolidation_items","finance_consolidation_runs",
  "finance_contracts","finance_documents","finance_forecasts","finance_fx_rates",
  "finance_goods_receipts","finance_history","finance_incoming_invoices",
  "finance_intercompany_matches","finance_intercompany_relations","finance_liquidity_entries",
  "finance_management_packs","finance_payment_approvals",
  "finance_purchase_order_items","finance_purchase_orders",
  "finance_purchase_requisition_items","finance_purchase_requisitions",
  "finance_records","finance_reminder_items","finance_reminders",
  "finance_report_schedules","finance_reports","finance_sepa_mandates",
  "finance_sepa_run_items","finance_sepa_runs","finance_stakeholder_access_logs",
  "finance_stakeholders","finance_tax_filing_lines","finance_tax_filings",
  "finance_three_way_matches","finance_transactions","finance_year_end_runs",
  "goods_receipts","goodwill_cases","integration_logs","invoice_workflow_states",
  "iso_audit_findings_ext","iso_audits","iso_change_controls",
  "iso_supplier_evaluations","iso_training_records","iso_trainings",
  "item_category_assignments","lager_devices","loaner_device_assignments","login_sessions",
  "mail_attachments","mail_audit_logs","mail_automation_runs","mail_automations",
  "mail_campaigns","mail_domains","mail_events","mail_followups","mail_internal_messages",
  "mail_messages","mail_notes","mail_notifications","mail_phone_notes",
  "mail_recipients","mail_tasks","mail_templates","mail_unsubscribes",
  "maintenance_confirmations","maintenance_plans","maintenance_reminder_log",
  "mdr_vigilance_reports","migration_backup_logs","mobile_push_subscriptions",
  "model_manuals","number_ranges","offers",
  "order_additional_deposits","order_at_approval","order_at_purchase",
  "order_documents","order_import_logs","order_items","order_notes","order_status_history","orders",
  "otp_challenges","product_categories","production_order_items","production_orders",
  "qm_attachments","qm_comments",
  "repair_attachments","repair_communications","repair_delivery_handover","repair_finance_handover",
  "repair_invoice_proposals","repair_orders","repair_parts","repair_quote_history",
  "repair_quote_items","repair_quotes","repair_signatures","repair_spare_parts",
  "repair_status_history","repair_work_orders","repair_workshop_intake",
  "restore_jobs","review_email_logs","reviews","roles","route_plans",
  "sales_followups","sales_lead_history","sales_leads",
  "service_ai_analyses","service_ai_feedback","service_ai_repair_guides",
  "service_communication_log","service_knowledge_base",
  "sms_settings","sms_templates",
  "spare_part_consumption","spare_part_order_items","spare_part_orders",
  "suppliers","support_videos","suppressed_emails","system_maintenance",
  "technician_skills","technician_stock","technician_stock_movements",
  "tenants","ticket_attachments","ticket_category_rules","ticket_messages",
  "ticket_outbound_sync_logs","ticket_sync_alerts","ticket_sync_logs","tickets",
  "user_invitations","user_profiles","user_roles","user_tenant_access",
  "warranty_claims","warranty_cost_items","warranty_decisions","warranty_records",
  "whatsapp_automations","whatsapp_consents","whatsapp_messages",
  "whatsapp_sc_conversations","whatsapp_sc_messages","whatsapp_sc_templates",
  "whatsapp_sync_logs","whatsapp_templates",
  "zoho_invoices","zoho_items","zoho_recurring_invoices","zoho_recurring_profiles","zoho_unpaid_invoices",
  // GoBD-Nachweise (Phase 15: Sicherung muss zur Rekonstruktion ausreichen)
  "finance_periods","invoice_audit_log","invoice_corrections","invoice_number_audit",
  "invoice_number_migrations","invoice_number_ranges",
  "gobd_audit_unified","gobd_change_log","gobd_data_classes","gobd_deletion_requests",
  "gobd_export_log","gobd_four_eyes_recommendations","gobd_legal_hold_items","gobd_legal_holds",
  "gobd_permission_matrix","gobd_procedure_docs","gobd_restore_checks","gobd_restore_runs",
  "gobd_retention_audit","gobd_retention_rule_log","gobd_sync_conflicts",
  // Phase 15B: Zahlungen, Bankbelege und der zentrale Finanz-Audit-Trail
  "finance_audit_trail","bank_accounts","bank_audit_log","bank_imports",
  "bank_transactions","bank_transaction_allocations","bank_transaction_matches",
  "bank_return_debits","bank_return_debit_allocations",
  // PRODUCT HUB (alle ph_*-Tabellen; Prompt 1.1, 27.11.2026)
  "ph_attribute_values","ph_attributes","ph_canary_batches","ph_canary_snapshots",
  "ph_catalog_items","ph_catalog_media","ph_catalog_pages","ph_catalog_templates",
  "ph_catalog_versions","ph_catalogs","ph_channels","ph_compliance","ph_conflicts",
  "ph_documents","ph_field_history","ph_glossary","ph_lang_sync_fields","ph_lang_sync_map",
  "ph_lang_sync_runs","ph_lang_sync_targets","ph_marketing","ph_master_fields","ph_media",
  "ph_price_history","ph_prices","ph_product_channels","ph_product_translations","ph_products",
  "ph_publish_queue","ph_publish_rollbacks","ph_roles","ph_scope_items","ph_seo","ph_settings",
  "ph_sync_log","ph_translation_qa","ph_validation_runs","ph_variants","ph_workflow_steps",
];

// All Storage Buckets (außer `backups` – das ist das Ziel selbst).
// Wir indexieren hier UND spiegeln die echten Dateien danach via sync-backup-to-hetzner
// (mirror_buckets=true) direkt nach Hetzner S3 unter dem Prefix `bucket-mirror/<bucket>/`.
const STORAGE_BUCKETS = [
  "alix-sign-pdfs",
  "alixdocs-private",
  "bank-offers",
  "bug-capa-attachments",
  "finance-documents",
  "order-invoices",
  "production-orders",
  "production-photos",
  "repair-files",
  "product-hub-docs",
  "ph-catalog-media",
];
const DB_PAGE_SIZE = 120;
// Tabellen mit großen JSON-Payloads (details/raw_data/attachments) → deutlich
// kleinere Seiten, sonst OOM (HTTP 546) im Edge-Worker beim Serialisieren.
const HEAVY_TABLES = new Set<string>([
  "audit_logs",
  "mail_audit_logs",
  "mail_events",
  "mail_messages",
  "mail_attachments",
  "mail_recipients",
  "ticket_messages",
  "ticket_attachments",
  "orders",
  "production_orders",
  "repair_orders",
  "sales_leads",
  "finance_documents",
  "finance_incoming_invoices",
  "finance_journal",
  "finance_history",
  "ai_service_analyses",
  "service_ai_analyses",
  "service_knowledge_base",
  "copilot_knowledge_entries",
  "alix_sign_signatures",
  "alix_sign_requests",
  "alix_sign_audit_log",
  "alixdocs_documents",
  "alixdocs_versions",
  "alixdocs_ai_jobs",
  "alixdocs_audit_log",
  "zoho_items",
  "zoho_invoices",
  "zoho_recurring_profiles",
  "zoho_recurring_invoices",
]);
// Extra-schwere Tabellen (sehr große jsonb-Payloads) bekommen die kleinste Seite.
const XL_TABLES = new Set<string>([
  "mail_messages",
  "mail_attachments",
  "finance_documents",
  "ai_service_analyses",
  "service_ai_analyses",
]);
// Nano-Tabellen mit potenziell mehreren MB pro Row (z. B. Base64-Bilder in einer Zelle).
const NANO_TABLES = new Set<string>([
  "alix_sign_signatures",
]);
// Tabellen mit vielen, aber moderat großen Zeilen (Logs): größere Seiten, sonst
// erzeugt der Export Hunderttausende Einzelabfragen und blockiert die DB.
const LOG_TABLES = new Set<string>([
  "audit_logs",
  "mail_audit_logs",
  "mail_events",
  "alix_sign_audit_log",
  "alixdocs_audit_log",
]);
const HEAVY_PAGE_SIZE = 60;
const XL_PAGE_SIZE = 8;
// Signaturzeilen sind unkomprimiert bis ~7,3 MB; zwei Zeilen je Seite plus
// mehrere Seiten pro Worker brachten den Edge-Worker ab 06.11. zum Absturz.
const NANO_PAGE_SIZE = 1;
// Performance: Log-Zeilen sind schmal — größere Seiten reduzieren die Anzahl
// der Einzelabfragen um Faktor 6 und entlasten die Datenbank spürbar.
// WICHTIG: PostgREST liefert maximal 1000 Zeilen pro Anfrage. Eine größere
// Seitengröße wurde als "letzte Seite" interpretiert — dadurch wurden Log-Tabellen
// nach 1000 Zeilen abgebrochen (GoBD Phase 15 Befund). Daher < 1000.
const LOG_PAGE_SIZE = 900;
const pageSizeFor = (table: string) =>
  NANO_TABLES.has(table) ? NANO_PAGE_SIZE
    : LOG_TABLES.has(table) ? LOG_PAGE_SIZE
      : XL_TABLES.has(table) ? XL_PAGE_SIZE
        : HEAVY_TABLES.has(table) ? HEAVY_PAGE_SIZE
          : DB_PAGE_SIZE;


// Konservativ pro Seite (Memory), aber viele Seiten pro Invocation (Speed).
const BATCH_MAX_MS = 40_000;
const BATCH_MAX_BYTES = 25 * 1024 * 1024; // 25 MB Uploads pro Worker

const STORAGE_LIST_LIMIT = 250;
const encoder = new TextEncoder();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function tick() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function uploadJson(
  adminClient: BackupAdminClient,
  path: string,
  payload: unknown,
  upsert = false,
) {
  const bytes = encoder.encode(JSON.stringify(payload));
  const size = bytes.byteLength;
  let lastErr: string | null = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const { error } = await adminClient.storage
      .from("backups")
      .upload(path, bytes, {
        contentType: "application/json",
        upsert,
      });
    if (!error) return size;
    lastErr = error.message || String(error);
    const transient = /Service Unavailable|503|502|504|520|521|522|524|fetch failed|network|timeout|<!DOCTYPE|<html|Web server|Cloudflare|Unexpected token|not valid JSON/i.test(lastErr);
    if (!transient || attempt === 6) throw new Error(`Upload ${path}: ${lastErr}`);
    await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** (attempt - 1), 8000)));
  }
  throw new Error(`Upload ${path}: ${lastErr ?? "unknown error"}`);
}

async function readJson<T>(adminClient: BackupAdminClient, path: string): Promise<T> {
  // Storage download kann nach einem upsert (eventually consistent) kurzzeitig
  // 404/leer liefern. Daher mit Backoff bis zu 5x retryen, bevor wir aufgeben.
  let lastErr: string | null = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const { data, error } = await adminClient.storage.from("backups").download(path);
    if (!error && data) {
      const text = await data.text();
      if (text && text.trim().length > 0) {
        try {
          return JSON.parse(text) as T;
        } catch (e) {
          lastErr = `invalid JSON: ${(e as Error).message}`;
        }
      } else {
        lastErr = "empty file";
      }
    } else {
      const raw = error ? (error.message || JSON.stringify(error)) : "missing file";
      lastErr = raw && raw !== "{}" ? raw : "transient storage read error";
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)));
  }
  throw new Error(`Read ${path}: ${lastErr ?? "unknown error"}`);
}

async function uploadNdjsonPart(
  adminClient: BackupAdminClient,
  path: string,
  rows: Record<string, unknown>[],
) {
  const lines = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    lines[i] = JSON.stringify(rows[i]);
  }
  const bytes = encoder.encode(`${lines.join("\n")}\n`);
  const size = bytes.byteLength;
  const sha256 = await sha256Hex(bytes);
  let lastErr: string | null = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const { error } = await adminClient.storage
      .from("backups")
      .upload(path, bytes, {
        contentType: "application/x-ndjson",
        upsert: true,
      });
    if (!error) return { size, sha256 };
    lastErr = error.message || String(error);
    const transient = /Service Unavailable|503|502|504|520|521|522|524|fetch failed|network|timeout|<!DOCTYPE|<html|Web server|Cloudflare|Unexpected token|not valid JSON/i.test(lastErr);
    if (!transient || attempt === 6) throw new Error(`Upload ${path}: ${lastErr}`);
    await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** (attempt - 1), 8000)));
  }
  throw new Error(`Upload ${path}: ${lastErr ?? "unknown error"}`);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fmtMb(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Progress text parsed by the backup page: keep the "Tabelle i/n" / "Speicher i/n" markers. */
function progressText(state: BackupState, detail: string) {
  const tablesLeft = Math.max(BACKUP_TABLES.length - state.tableIndex - 1, 0);
  const bucketsLeft = state.phase === "tables" ? STORAGE_BUCKETS.length : Math.max(STORAGE_BUCKETS.length - state.bucketIndex - 1, 0);
  return `Backup läuft · ${detail} · ${state.files.length} Dateien · ${fmtMb(state.totalSize)} gesichert · ausstehend: ${state.phase === "tables" ? tablesLeft : 0} Tabellen, ${bucketsLeft} Speicher`;
}

async function listBucketEntries(
  adminClient: BackupAdminClient,
  bucket: string,
) {
  const entries: Array<Record<string, unknown>> = [];
  const stack: string[] = [""];

  while (stack.length > 0) {
    const current = stack.pop() ?? "";
    const { data, error } = await adminClient.storage
      .from(bucket)
      .list(current, {
        limit: STORAGE_LIST_LIMIT,
        sortBy: { column: "name", order: "asc" },
      });
    if (error) {
      throw new Error(`Storage ${bucket}/${current}: ${error.message}`);
    }
    if (!data?.length) continue;

    for (const entry of data) {
      const path = current ? `${current}/${entry.name}` : entry.name;
      const isFolder = entry.id === null;
      if (isFolder) stack.push(path);
      entries.push({
        bucket,
        path,
        name: entry.name,
        is_folder: isFolder,
        created_at: entry.created_at ?? null,
        updated_at: entry.updated_at ?? null,
        last_accessed_at: entry.last_accessed_at ?? null,
        metadata: entry.metadata ?? null,
      });
    }

    await tick();
  }

  return entries;
}

async function updateBackupMessage(
  adminClient: BackupAdminClient,
  backupId: string,
  message: string,
  extra: Record<string, unknown> = {},
) {
  const { error } = await adminClient
    .from("backups_metadata")
    .update({ message, ...extra })
    .eq("id", backupId);
  if (error) {
    console.error("Failed to update backup message:", error.message);
  }
}

function summarizeUpstreamError(status: number, text: string): string {
  const trimmed = (text || "").trim();
  // Strip HTML error pages — only keep a short hint
  if (trimmed.startsWith("<")) {
    return `Gateway-Fehler (HTTP ${status}, HTML-Antwort vom Edge-Runtime)`;
  }
  try {
    const obj = JSON.parse(trimmed);
    const msg = obj?.error || obj?.message || obj?.msg;
    if (msg) return `HTTP ${status}: ${String(msg).slice(0, 240)}`;
  } catch (_) { /* ignore */ }
  return `HTTP ${status} ${trimmed.slice(0, 240)}`;
}

async function queueNextStep(params: {
  supabaseUrl: string;
  serviceRoleKey: string;
  backupId: string;
  folderPath: string;
  manifestPath: string;
  notify: boolean;
  notifyEmail: string | null;
  source: string;
  scope: "full" | "db_only";
  startedAt: string;
}) {
  const body = JSON.stringify({
    internal: true,
    backup_id: params.backupId,
    folder_path: params.folderPath,
    manifest_path: params.manifestPath,
    notify: params.notify,
    notify_email: params.notifyEmail,
    source: params.source,
    scope: params.scope,
    started_at: params.startedAt,
  });

  // Retry on transient gateway/boot errors (HTML 5xx, 502/503/504, 546 compute,
  // network errors). Give the Edge Worker pool a moment to free CPU/memory
  // between the finished step and the next boot — Supabase returns HTTP 546
  // ("not enough compute resources") when we chain invocations too tightly.
  const maxAttempts = 8;
  // Kurzer Cooldown vor dem ersten Invoke — reicht meist, damit der vorherige
  // Worker seine Ressourcen freigibt. Bei 546 (compute exhausted) backen wir
  // weiter unten länger zurück.
  await new Promise((r) => setTimeout(r, 500));
  let lastErr = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(`${params.supabaseUrl}/functions/v1/create-full-backup`, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.serviceRoleKey}`,
        },
        body,
      });

      if (res.ok) {
        await res.text();
        return;
      }

      const text = await res.text();
      lastErr = summarizeUpstreamError(res.status, text);
      // HTTP 546 = compute-exhausted on next boot → always retriable, needs long backoff.
      const isCompute546 = res.status === 546;
      const retriable = res.status >= 500 || res.status === 429;
      console.error(`queueNextStep attempt ${attempt}/${maxAttempts} failed: ${lastErr}`);
      if (!retriable || attempt === maxAttempts) {
        throw new Error(`Nächster Backup-Schritt konnte nicht gestartet werden: ${lastErr}`);
      }
      // Für 546 (compute exhausted) etwas längerer Backoff, sonst kurz.
      const base = isCompute546 ? 3000 : 400;
      const delay = Math.min(base * 2 ** (attempt - 1), 30000);
      await new Promise((r) => setTimeout(r, delay));
      continue;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErr = msg;
      console.error(`queueNextStep attempt ${attempt}/${maxAttempts} network error: ${msg}`);
      if (attempt === maxAttempts) {
        throw new Error(`Nächster Backup-Schritt konnte nicht gestartet werden: ${msg}`);
      }
      const delay = Math.min(1000 * 2 ** (attempt - 1), 30000);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}


function triggerNextStep(
  adminClient: BackupAdminClient,
  params: {
    supabaseUrl: string;
    serviceRoleKey: string;
    backupId: string;
    folderPath: string;
    manifestPath: string;
    notify: boolean;
    notifyEmail: string | null;
    source: string;
    scope: "full" | "db_only";
    startedAt: string;
  },
) {
  const promise = queueNextStep(params).catch(async (error) => {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.error("Failed to queue next backup step:", errorMsg);
    await failBackup({
      adminClient,
      backupId: params.backupId,
      source: params.source,
      scope: params.scope,
      errorMsg,
    });
  });
  // Keep the background fetch alive after the parent returns 202 — cron /
  // pg_net close the connection immediately and would otherwise cancel it.
  try {
    // @ts-ignore EdgeRuntime is provided by Supabase Edge Runtime
    EdgeRuntime.waitUntil(promise);
  } catch (_) {
    // no-op when EdgeRuntime is unavailable
  }
}

async function sendFailureAlert(params: {
  adminClient: BackupAdminClient;
  backupId: string;
  source: string;
  scope: "full" | "db_only";
  errorMsg: string;
  occurredAt?: string;
  failureKind?: string;
}) {
  try {
    await params.adminClient.functions.invoke("send-transactional-email", {
      body: {
        templateName: "backup-failure-alert",
        recipientEmail: "rde@alix-lasers.com",
        idempotencyKey: `backup-fail-${params.backupId}`,
        templateData: {
          backup_id: params.backupId,
          backup_type: params.source === "cron" ? "automated" : "manual",
          backup_scope: params.scope,
          failure_kind: params.failureKind ?? "Backup fehlgeschlagen",
          backup_status: "failed",
          integrity_status: "invalid",
          error_message: params.errorMsg,
          occurred_at: params.occurredAt ?? new Date().toISOString(),
          source:
            params.source === "cron"
              ? "cron (create-full-backup)"
              : "manual (create-full-backup)",
        },
      },
    });
  } catch (alertErr) {
    console.error("Failed to send backup failure alert:", alertErr);
  }
}

async function failBackup(params: {
  adminClient: BackupAdminClient;
  backupId: string;
  source: string;
  scope: "full" | "db_only";
  errorMsg: string;
}) {
  await params.adminClient
    .from("backups_metadata")
    .update({
      backup_status: "failed",
      completed_at: new Date().toISOString(),
      integrity_status: "invalid",
      message: `Backup fehlgeschlagen: ${params.errorMsg}`,
    })
    .eq("id", params.backupId);

  await sendFailureAlert(params);
}

async function runPostBackupTasks(params: {
  supabaseUrl: string;
  serviceRoleKey: string;
  backupId: string;
  folderPath: string;
  notify: boolean;
  notifyEmail: string | null;
  downloadUrl: string | null;
  sizeBytes: number;
  storageFileCount: number;
  source: string;
  startedAt: string;
}) {
  const {
    supabaseUrl,
    serviceRoleKey,
    backupId,
    folderPath,
    notify,
    notifyEmail,
    downloadUrl,
    sizeBytes,
    storageFileCount,
    source,
    startedAt,
  } = params;

  try {
    const syncRes = await fetch(
      `${supabaseUrl}/functions/v1/sync-backup-to-hetzner`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({
          folder_path: folderPath,
          backup_id: backupId,
          mirror_buckets: true,
        }),
      },
    );
    if (!syncRes.ok) {
      console.error("Hetzner sync failed:", await syncRes.text());
    } else {
      await syncRes.text();
    }
  } catch (error) {
    console.error("Hetzner sync exception:", error);
  }

  // SICHERHEIT: Der Versand von Backup-Benachrichtigungen mit Download-Link
  // ist dauerhaft deaktiviert. Sicherungen dürfen ausschließlich über einen
  // angemeldeten Super-Admin-Account (Passwort-Bestätigung) und nur
  // AES-256-verschlüsselt heruntergeladen werden.
  if (notify || notifyEmail || downloadUrl) {
    console.log(
      `Backup ${backupId}: E-Mail-Versand deaktiviert (Download nur über Benutzerkonto).`,
    );
  }

}

async function processBackupStep(params: {
  adminClient: BackupAdminClient;
  supabaseUrl: string;
  serviceRoleKey: string;
  backupId: string;
  folderPath: string;
  manifestPath: string;
  notify: boolean;
  notifyEmail: string | null;
  source: string;
  scope: "full" | "db_only";
  startedAt: string;
}) {
  const {
    adminClient,
    supabaseUrl,
    serviceRoleKey,
    backupId,
    folderPath,
    manifestPath,
    notify,
    notifyEmail,
    source,
    scope,
    startedAt,
  } = params;

  const statePath = `${folderPath}/state.json`;

  try {
    const state = await readJson<BackupState>(adminClient, statePath);

    if (state.phase === "tables") {
      if (state.tableIndex >= BACKUP_TABLES.length) {
        state.phase = scope === "full" ? "storage" : "finalizing";
        await uploadJson(adminClient, statePath, state, true);
        triggerNextStep(adminClient, params);
        return { success: true, accepted: true, backup_id: backupId, backup_status: "running" };
      }

      // Batch-Loop: mehrere Seiten pro Worker-Invocation verarbeiten, bis das
      // Zeit- oder Byte-Budget aufgebraucht ist. Spart den 500 ms – 3 s
      // Overhead zwischen Function-Invocations pro Seite.
      const batchStart = Date.now();
      let batchBytes = 0;
      let pagesProcessed = 0;

      while (state.tableIndex < BACKUP_TABLES.length) {
        const table = BACKUP_TABLES[state.tableIndex];
        if (pagesProcessed === 0 || pagesProcessed % 5 === 0) {
          await updateBackupMessage(
            adminClient,
            backupId,
            progressText(state, `Tabelle ${state.tableIndex + 1}/${BACKUP_TABLES.length}: ${table} ab Datensatz ${state.rowOffset + 1}`),
            { backup_size_bytes: state.totalSize },
          );
        }

        const pageSize = pageSizeFor(table);
        // Für schwere Tabellen: Keyset-Pagination statt Deep-OFFSET.
        // Deep OFFSET (range 200000+) läuft in `statement_timeout` — Keyset
        // nutzt den PK-Index und bleibt konstant schnell.
        const useKeyset = HEAVY_TABLES.has(table);
        // Retry mit Backoff — fängt transiente Cloudflare-5xx (520/521/522/524) ab.
        let data: unknown[] | null = null;
        let lastErr: string | null = null;
        for (let attempt = 1; attempt <= 5; attempt++) {
          try {
            let q = adminClient.from(table).select("*");
            if (useKeyset) {
              q = q.order("id", { ascending: true }).limit(pageSize);
              if (state.lastId) q = q.gt("id", state.lastId);
            } else {
              q = q.range(state.rowOffset, state.rowOffset + pageSize - 1);
            }
            const res = await q;
            if (res.error) {
              lastErr = res.error.message;
              const transient = /502|503|504|520|521|522|524|<!DOCTYPE|<html|Web server|Cloudflare|fetch failed|network|timeout|Unexpected token|not valid JSON/i.test(lastErr);
              if (!transient || attempt === 5) throw new Error(`Tabelle ${table}: ${lastErr}`);
            } else {
              data = res.data as unknown[];
              break;
            }
          } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
            const transient = /502|503|504|520|521|522|524|<!DOCTYPE|<html|Web server|Cloudflare|fetch failed|network|timeout|Unexpected token|not valid JSON/i.test(lastErr);
            if (!transient || attempt === 5) throw new Error(`Tabelle ${table}: ${lastErr}`);
          }
          await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** (attempt - 1), 8000)));
        }

        const pageRows = data?.length ?? 0;
        if (pageRows === 0) {
          state.counts[table] = state.counts[table] ?? 0;
          state.tableIndex += 1;
          state.rowOffset = 0;
          state.partIndex = 0;
          state.lastId = null;
        } else {
          const partName = `part-${String(state.partIndex).padStart(5, "0")}.ndjson`;
          const partPath = `${folderPath}/tables/${table}/${partName}`;
          const { size, sha256 } = await uploadNdjsonPart(
            adminClient,
            partPath,
            data as Record<string, unknown>[],
          );

          state.files.push({ table, path: partPath, rows: pageRows, size_bytes: size, sha256 });
          state.counts[table] = (state.counts[table] ?? 0) + pageRows;
          state.totalSize += size;
          state.partIndex += 1;
          batchBytes += size;

          if (pageRows < pageSize) {
            state.tableIndex += 1;
            state.rowOffset = 0;
            state.partIndex = 0;
            state.lastId = null;
          } else {
            state.rowOffset += pageRows;
            if (useKeyset) {
              const lastRow = (data as Record<string, unknown>[])[pageRows - 1];
              state.lastId = (lastRow?.id as string | undefined) ?? state.lastId ?? null;
            }
          }
        }

        pagesProcessed += 1;
        await tick();

        // Budget-Check: nach großen Uploads / Zeit ausbrechen und neu triggern.
        if (Date.now() - batchStart >= BATCH_MAX_MS) break;
        if (batchBytes >= BATCH_MAX_BYTES) break;
        // Sehr große Zeilen: genau eine Seite je Worker, damit Speicher freigegeben wird.
        if (NANO_TABLES.has(table)) break;
      }

      await uploadJson(adminClient, statePath, state, true);
      triggerNextStep(adminClient, params);
      return { success: true, accepted: true, backup_id: backupId, backup_status: "running" };
    }


    if (state.phase === "storage") {
      if (state.bucketIndex >= STORAGE_BUCKETS.length) {
        state.phase = "finalizing";
        await uploadJson(adminClient, statePath, state, true);
        triggerNextStep(adminClient, params);
        return { success: true, accepted: true, backup_id: backupId, backup_status: "running" };
      }

      const bucket = STORAGE_BUCKETS[state.bucketIndex];
      await updateBackupMessage(
        adminClient,
        backupId,
        progressText(state, `Speicher ${state.bucketIndex + 1}/${STORAGE_BUCKETS.length}: ${bucket}`),
        { backup_size_bytes: state.totalSize },
      );

      const entries = await listBucketEntries(adminClient, bucket);
      const inventoryPath = `${folderPath}/storage/${bucket}.json`;
      await uploadJson(adminClient, inventoryPath, entries);
      state.storageFileCount += entries.length;
      state.storageIndexFiles.push(inventoryPath);
      state.bucketIndex += 1;

      await uploadJson(adminClient, statePath, state, true);
      await tick();
      triggerNextStep(adminClient, params);
      return { success: true, accepted: true, backup_id: backupId, backup_status: "running" };
    }

    await updateBackupMessage(adminClient, backupId, "Backup wird finalisiert");
    const manifest = {
      meta: {
        backup_id: backupId,
        created_at: startedAt,
        source,
        scope,
        project_ref: "xmrmkgfgpoundfwhnxfs",
        version: 5,
        checksum: "sha256 per table part (files[].sha256)",
      },
      counts: state.counts,
      files: state.files,
      storage_index_files: state.storageIndexFiles,
      storage_file_count: state.storageFileCount,
      total_db_size_bytes: state.totalSize,
    };

    const manifestSize = await uploadJson(adminClient, manifestPath, manifest);
    // Keine signierten Download-Links mehr – Zugriff ausschließlich über
    // authentifizierten Super-Admin-Download (verschlüsselt).
    const sizeBytes = state.totalSize + manifestSize;

    const completedAt = new Date().toISOString();

    await adminClient
      .from("backups_metadata")
      .update({
        backup_status: "success",
        completed_at: completedAt,
        backup_size_bytes: sizeBytes,
        file_count: state.storageFileCount,
        integrity_status: "valid",
        message: `Backup erfolgreich. ${BACKUP_TABLES.length} Tabellen (NDJSON, ${state.files.filter((f) => f.sha256).length}/${state.files.length} Teile mit SHA-256), ${state.storageFileCount} Storage-Dateien indexiert, ${fmtMb(sizeBytes)}.`,
      })
      .eq("id", backupId);

    const postPromise = runPostBackupTasks({
      supabaseUrl,
      serviceRoleKey,
      backupId,
      folderPath,
      notify,
      notifyEmail,
      downloadUrl: null,
      sizeBytes,
      storageFileCount: state.storageFileCount,
      source,
      startedAt,
    }).catch((error) => console.error("Post-backup task failed:", error));
    try {
      // @ts-ignore EdgeRuntime is provided by Supabase Edge Runtime
      EdgeRuntime.waitUntil(postPromise);
    } catch (_) { /* ignore */ }

    return {
      success: true,
      backup_id: backupId,
      storage_path: manifestPath,
      folder_path: folderPath,
      size_bytes: sizeBytes,
      counts: state.counts,
      storage_file_count: state.storageFileCount,
      download_url: null,
      expires_in_seconds: null,
      email_sent: false,
      notify_email: notifyEmail,
      hetzner_sync: { queued: true },
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("Backup step failed:", errorMsg);
    const transient = /502|503|504|520|521|522|524|<!DOCTYPE|<html|Web server|Cloudflare|fetch failed|network|timeout|Unexpected token|not valid JSON|invalid JSON|empty file|transient storage/i.test(errorMsg);
    if (transient) {
      // Re-queue instead of marking the whole run failed — Supabase Storage /
      // Cloudflare gateway HTML responses are recoverable.
      await updateBackupMessage(
        adminClient,
        backupId,
        `Transienter Fehler, wird erneut versucht: ${errorMsg.slice(0, 200)}`,
      );
      await new Promise((r) => setTimeout(r, 5000));
      triggerNextStep(adminClient, params);
      return { success: true, accepted: true, backup_id: backupId, backup_status: "running" };
    }
    await failBackup({ adminClient, backupId, source, scope, errorMsg });
    throw err;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const cronSecret = Deno.env.get("CRON_SECRET");
  // Technischer Ausloeser fuer GoBD-Nachweise (Phase 15B): dediziertes Secret
  const gobdToken = Deno.env.get("GOBD_RESTORE_TEST_TOKEN");
  const authHeader = req.headers.get("Authorization") ?? "";
  const isCronCall = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`) ||
    Boolean(gobdToken && authHeader === `Bearer ${gobdToken}`);
  const isServiceCall = authHeader === `Bearer ${serviceRoleKey}`;

  let body: any = {};
  try {
    body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  } catch {
    body = {};
  }

  const isInternal = body.internal === true;
  let callerUserId: string | null = null;
  let callerIsSuperAdmin = false;
  let notifyEmail: string | null = null;
  let source = body.source === "cron" ? "cron" : "manual";
  let notify = body.notify === true;
  let scope: "full" | "db_only" = body.scope === "db_only" ? "db_only" : "full";

  if (typeof body.notify_email === "string" && body.notify_email.trim()) {
    notifyEmail = body.notify_email.trim();
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  if (isInternal) {
    if (!isServiceCall) {
      return json({ error: "Forbidden" }, 403);
    }

    try {
      const result = await processBackupStep({
        adminClient,
        supabaseUrl,
        serviceRoleKey,
        backupId: String(body.backup_id ?? ""),
        folderPath: String(body.folder_path ?? ""),
        manifestPath: String(body.manifest_path ?? ""),
        notify,
        notifyEmail,
        source,
        scope,
        startedAt: String(body.started_at ?? new Date().toISOString()),
      });
      return json(result, result.success && result.accepted ? 202 : 200);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      return json({ success: false, error: errorMsg }, 500);
    }
  }

  if (!isCronCall) {
    const token = authHeader.replace("Bearer ", "");
    if (!token) return json({ error: "Unauthorized" }, 401);

    const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
    if (userErr || !userData.user) {
      return json({ error: "Invalid session" }, 401);
    }
    callerUserId = userData.user.id;

    const { data: roleRows } = await adminClient
      .from("user_roles")
      .select("roles!inner(name)")
      .eq("user_id", callerUserId);
    const roleNames = (roleRows ?? [])
      .map((row: any) => row.roles?.name)
      .filter(Boolean);
    if (!roleNames.includes("Admin") && !roleNames.includes("Super Admin")) {
      return json({ error: "Forbidden – Admin role required" }, 403);
    }
    callerIsSuperAdmin = roleNames.includes("Super Admin");

    if (notify && !notifyEmail) {
      const { data: profile } = await adminClient
        .from("user_profiles")
        .select("email")
        .eq("id", callerUserId)
        .maybeSingle();
      notifyEmail = profile?.email ?? null;
    }
  }

  // Fehlgeschlagene Sicherungen samt Teildateien entfernen – Löschen ist Super Admin vorbehalten.
  if (body.delete_failed === true) {
    if (!isCronCall && !callerIsSuperAdmin) return json({ error: "Nur Super Admin darf Sicherungen löschen" }, 403);
    try {
      return json(await deleteFailedBackups(adminClient));
    } catch (err) {
      return json({ success: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  // Watchdog-Abbrüche (SQL, ohne Mail) nachträglich melden; idempotent je Backup-ID.
  try {
    const { data: stuck } = await adminClient
      .from("backups_metadata")
      .select("id,backup_type,backup_scope,message,started_at")
      .eq("backup_status", "failed")
      .ilike("message", "%watchdog%")
      .gte("started_at", new Date(Date.now() - 3 * 86400_000).toISOString());
    for (const row of stuck ?? []) {
      await sendFailureAlert({
        adminClient,
        backupId: row.id,
        source: row.backup_type === "automated" ? "cron" : "manual",
        scope: row.backup_scope === "db_only" ? "db_only" : "full",
        errorMsg: String(row.message ?? "Watchdog: Sicherung hängengeblieben").slice(0, 500),
        // Nachmeldung: ursprünglichen Startzeitpunkt zeigen, nicht den Zeitpunkt des aktuellen Laufs.
        occurredAt: row.started_at ?? undefined,
        failureKind: "Nachmeldung: früherer Backup-Lauf fehlgeschlagen",
      });
    }
  } catch (alertErr) {
    console.error("watchdog alert scan failed:", alertErr);
  }

  // Wiederaufnahme einer unterbrochenen Sicherung ab gespeichertem Zwischenstand.
  if (typeof body.resume_backup_id === "string" && body.resume_backup_id) {
    const { data: row } = await adminClient
      .from("backups_metadata")
      .select("id,backup_status,backup_scope,backup_type,storage_path,created_at,message")
      .eq("id", body.resume_backup_id)
      .maybeSingle();
    if (!row || row.backup_status !== "failed" || !row.storage_path) {
      return json({ success: false, error: "Nur fehlgeschlagene Sicherungen mit Zwischenstand können fortgesetzt werden." }, 400);
    }
    const resumeFolder = String(row.storage_path).replace(/\/manifest\.json$/, "");
    try {
      const st = await readJson<BackupState>(adminClient, `${resumeFolder}/state.json`);
      if (!st?.phase) throw new Error("Zwischenstand fehlt");
    } catch (e) {
      return json({ success: false, error: `Zwischenstand nicht lesbar: ${e instanceof Error ? e.message : String(e)}` }, 409);
    }
    const resumedAt = new Date().toISOString();
    await adminClient.from("backups_metadata").update({
      backup_status: "running",
      started_at: resumedAt,
      completed_at: null,
      integrity_status: null,
      message: `Sicherung fortgesetzt am ${resumedAt} (vorher: ${String(row.message ?? "").slice(0, 160)})`,
    }).eq("id", row.id);
    triggerNextStep(adminClient, {
      supabaseUrl, serviceRoleKey, backupId: row.id, folderPath: resumeFolder,
      manifestPath: String(row.storage_path), notify: false, notifyEmail: null,
      source: row.backup_type === "automated" ? "cron" : "manual",
      scope: row.backup_scope === "db_only" ? "db_only" : "full",
      startedAt: String(row.created_at ?? resumedAt),
    });
    return json({ success: true, accepted: true, resumed: true, backup_id: row.id }, 202);
  }

  const backupId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const dateStr = startedAt.replace(/[:.]/g, "-");
  const folderPath = `${dateStr.slice(0, 10)}/backup-${dateStr}-${backupId.slice(0, 8)}`;
  const manifestPath = `${folderPath}/manifest.json`;
  const statePath = `${folderPath}/state.json`;

  const { error: insErr } = await adminClient.from("backups_metadata").insert({
    id: backupId,
    backup_type: source === "cron" ? "automated" : "manual",
    backup_scope: scope,
    backup_status: "running",
    started_at: startedAt,
    storage_location: "supabase_storage:backups",
    storage_path: manifestPath,
    notify_email: notifyEmail,
    created_by: callerUserId,
    message:
      source === "cron"
        ? "Automatisches wöchentliches Backup gestartet"
        : "Manuelles Backup gestartet",
  });
  if (insErr) {
    console.error("backups_metadata insert failed:", insErr);
    return json({ success: false, error: `Metadata-Insert: ${insErr.message}` }, 500);
  }

  try {
    const initialState: BackupState = {
      phase: "tables",
      tableIndex: 0,
      rowOffset: 0,
      partIndex: 0,
      bucketIndex: 0,
      counts: {},
      files: [],
      storageIndexFiles: [],
      totalSize: 0,
      storageFileCount: 0,
    };

    await uploadJson(adminClient, statePath, initialState, false);
    triggerNextStep(adminClient, {
      supabaseUrl,
      serviceRoleKey,
      backupId,
      folderPath,
      manifestPath,
      notify,
      notifyEmail,
      source,
      scope,
      startedAt,
    });

    return json({
      success: true,
      accepted: true,
      backup_id: backupId,
      storage_path: manifestPath,
      folder_path: folderPath,
      backup_status: "running",
      notify_email: notifyEmail,
      message: "Backup gestartet. Verarbeitung läuft im Hintergrund.",
    }, 202);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await failBackup({ adminClient, backupId, source, scope, errorMsg });
    return json({ success: false, error: errorMsg }, 500);
  }
});
