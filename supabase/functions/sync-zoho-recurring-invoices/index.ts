import { createClient } from "npm:@supabase/supabase-js@2";

import { cleanName } from "../_shared/clean-name.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Payload = {
  source_system?: "zoho_eu_1" | "zoho_eu_2" | "zoho_us_1";
  date_from?: string; // YYYY-MM-DD, default 2025-01-01
  page?: number;
  per_page?: number;
  fetch_details?: boolean; // if true, fetch each invoice's detail (line_items + address)
  max_pages?: number; // safety cap per call
  /** 'all' = alle, 'CH' = nur Schweiz-Rechnungen, 'EU' = nur EU-Rechnungen */
  region_filter?: "all" | "EU" | "CH";
  /** Einzelimport: Name (Kunde/Firma) oder Auftrags-/Referenznummer */
  search?: string;
  /** Vorschau-Modus: nichts schreiben, nur Änderungen gegen Bestand ermitteln */
  dry_run?: boolean;
};

/** Felder, die im Vorschau-Modus mit dem Bestand verglichen werden */
const DIFF_FIELDS = [
  "invoice_number", "reference_number", "customer_name", "device_name", "city",
  "invoice_date", "due_date", "currency", "total", "balance", "status",
  "payment_status", "last_payment_date", "accounting_region",
] as const;

function sameValue(a: unknown, b: unknown): boolean {
  if (a == null && b == null) return true;
  if (typeof a === "number" || typeof b === "number") {
    const na = Number(a ?? 0), nb = Number(b ?? 0);
    if (Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 0.005;
  }
  return String(a ?? "") === String(b ?? "");
}

function norm(v: unknown) {
  return (v ?? "").toString().toLowerCase().trim();
}

function profileMatchesSearch(p: any, needle: string): boolean {
  const n = norm(needle);
  if (!n) return true;
  const fields = [
    p?.customer_name, p?.company_name, p?.recurrence_name, p?.reference_number,
    p?.email, p?.salesperson_name, p?.entity_name, p?.recurring_invoice_id,
  ].map(norm);
  return fields.some((f) => f && f.includes(n));
}


const CH_BRANCH_ID = "116240000000287001";
const CH_MARKERS = ["alix lasers ® schweiz", "alix lasers (r) schweiz", "alix lasers schweiz"];

function detectInvoiceRegion(inv: any): "EU" | "CH" {
  if (inv?.branch_id && String(inv.branch_id) === CH_BRANCH_ID) return "CH";
  if ((inv?.currency_code ?? "").toString().toUpperCase() === "CHF") return "CH";
  const hay = JSON.stringify(inv ?? {}).toLowerCase();
  if (CH_MARKERS.some((m) => hay.includes(m))) return "CH";
  const country = (inv?.billing_address?.country ?? inv?.billing_address?.country_code ?? "").toString().toLowerCase();
  if (country === "ch" || country.includes("schweiz") || country.includes("switzerland")) return "CH";
  return "EU";
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}


function getZohoConfig(source: string) {
  const map: Record<string, { prefix: string; accountsBase: string; apiBase: string }> = {
    zoho_eu_1: { prefix: "ZOHO_EU_1", accountsBase: "https://accounts.zoho.eu", apiBase: "https://www.zohoapis.eu/books/v3" },
    zoho_eu_2: { prefix: "ZOHO_EU_2", accountsBase: "https://accounts.zoho.eu", apiBase: "https://www.zohoapis.eu/books/v3" },
    zoho_us_1: { prefix: "ZOHO_US_1", accountsBase: "https://accounts.zoho.com", apiBase: "https://www.zohoapis.com/books/v3" },
  };
  const c = map[source];
  if (!c) return null;
  const getEnv = (key: string) => (Deno.env.get(key) ?? "").trim();
  return {
    clientId: (source === "zoho_eu_2" ? getEnv("ZOHO_EU_1_CLIENT_ID") : getEnv(`${c.prefix}_CLIENT_ID`)),
    clientSecret: (source === "zoho_eu_2" ? getEnv("ZOHO_EU_1_CLIENT_SECRET") : getEnv(`${c.prefix}_CLIENT_SECRET`)),
    refreshToken: (source === "zoho_eu_2" ? getEnv("ZOHO_EU_1_REFRESH_TOKEN") : getEnv(`${c.prefix}_REFRESH_TOKEN`)),
    organizationId: getEnv(`${c.prefix}_ORGANIZATION_ID`),
    accountsBaseUrl: c.accountsBase,
    booksApiBaseUrl: c.apiBase,
  };
}

// Module-level token cache: survives across warm invocations, dramatically
// reducing calls to Zoho's heavily rate-limited /oauth/v2/token endpoint.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const tokenRequestCache = new Map<string, Promise<string>>();

class ZohoRateLimitError extends Error {
  retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds = 90) {
    super(message);
    this.name = "ZohoRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getAccessToken(cfg: ReturnType<typeof getZohoConfig>) {
  if (!cfg) throw new Error("Zoho config missing");
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken || !cfg.organizationId) {
    throw new Error("Zoho config incomplete for selected source system");
  }
  const cacheKey = `${cfg.accountsBaseUrl}|${cfg.clientId}|${cfg.refreshToken}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  const inFlight = tokenRequestCache.get(cacheKey);
  if (inFlight) return await inFlight;

  const requestPromise = (async () => {
    let data: any = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(`${cfg.accountsBaseUrl}/oauth/v2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          refresh_token: cfg.refreshToken,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          grant_type: "refresh_token",
        }),
      });

      data = await res.json();
      const errDesc = (data?.error_description ?? "").toString().toLowerCase();
      const isRateLimited = errDesc.includes("too many requests") || errDesc.includes("try again after some time");

      if (data?.access_token) {
        const ttlMs = ((data.expires_in ?? 3600) as number) * 1000;
        tokenCache.set(cacheKey, { token: data.access_token, expiresAt: Date.now() + ttlMs });
        return data.access_token as string;
      }

      if (data?.error === "invalid_code") {
        throw new Response(JSON.stringify({
          error: "Zoho refresh token invalid or revoked",
          code: "ZOHO_REFRESH_TOKEN_INVALID",
          hint: "Please generate a fresh long-lived refresh token for the same Zoho region and OAuth client, then update the project secret.",
        }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (isRateLimited) {
        if (cached && cached.expiresAt > Date.now() + 5_000) {
          return cached.token;
        }

        if (attempt < 3) {
          await sleep(3_000 * (attempt + 1));
          continue;
        }

        throw new ZohoRateLimitError("Zoho blockiert aktuell Token-Anfragen", 90);
      }

      break;
    }

    if (cached && cached.expiresAt > Date.now() + 5_000) {
      return cached.token;
    }

    throw new Error(`Zoho token error: ${JSON.stringify(data)}`);
  })();

  tokenRequestCache.set(cacheKey, requestPromise);

  try {
    return await requestPromise;
  } finally {
    tokenRequestCache.delete(cacheKey);
  }
}

function payStatusFromInvoice(inv: any): string {
  const s = (inv.status ?? "").toLowerCase();
  if (s === "paid") return "Bezahlt";
  if (s === "partially_paid") return "Teilweise bezahlt";
  if (s === "overdue") return "Überfällig";
  if (s === "sent" || s === "viewed") return "Offen";
  if (s === "draft") return "Entwurf";
  if (s === "void") return "Storniert";
  return inv.status ?? "Unbekannt";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

    // Auth: admin only (or scheduled service role)
    if (authHeader !== `Bearer ${serviceKey}`) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return json({ error: "Unauthorized" }, 401);
      const { data: roleRows } = await admin
        .from("user_roles").select("roles!inner(name)").eq("user_id", user.id);
      const names = (roleRows ?? []).map((r: any) => r.roles?.name);
      if (!names.includes("Admin") && !names.includes("Super Admin")) {
        return json({ error: "Forbidden" }, 403);
      }
    }

    const body = (await req.json().catch(() => ({}))) as Payload;
    const sourceSystem = body.source_system ?? "zoho_eu_1";
    const dateFrom = body.date_from ?? "2025-01-01";
    const perPage = Math.min(Math.max(body.per_page ?? 50, 1), 100);
    const profilesPage = body.page ?? 1;
    const maxProfilePages = Math.min(Math.max(body.max_pages ?? 1, 1), 5);
    const regionFilter = body.region_filter ?? "all";
    const search = (body.search ?? "").toString().trim();
    const dryRun = body.dry_run === true;



    const cfg = getZohoConfig(sourceSystem);
    if (!cfg) return json({ error: "Invalid source_system" }, 400);

    let token: string;
    try {
      token = await getAccessToken(cfg);
    } catch (e) {
      if (e instanceof ZohoRateLimitError) {
        return json({
          success: false,
          retryable: true,
          error: "Zoho API-Limit erreicht",
          message: "Zoho blockiert gerade neue Token-Anfragen. Bitte nach kurzer Wartezeit erneut versuchen.",
          retry_after_seconds: e.retryAfterSeconds,
          imported: 0,
          updated: 0,
          failed: 0,
          profiles_processed: 0,
          last_profile_page: Math.max(0, profilesPage - 1),
          profiles_have_more: true,
        }, 200);
      }

      throw e;
    }

    const authH = { Authorization: `Zoho-oauthtoken ${token}` };

    let imported = 0, updated = 0, failed = 0, duplicates = 0;
    let unchanged = 0;
    const changes: Array<{
      kind: "new" | "update";
      invoice_number: string | null;
      customer_name: string | null;
      invoice_date: string | null;
      total: number | null;
      currency: string | null;
      diffs: Array<{ field: string; old: unknown; new: unknown }>;
    }> = [];
    let skippedRegion = 0, importedCh = 0;

    let profilesProcessed = 0;
    let pPage = profilesPage;
    let profilesHaveMore = true;
    const startedAt = Date.now();
    const SOFT_DEADLINE_MS = 60_000; // be conservative to avoid worker resource limits

    while (profilesHaveMore && pPage <= profilesPage + maxProfilePages - 1) {
      if (Date.now() - startedAt > SOFT_DEADLINE_MS) break;

      const profUrl = `${cfg.booksApiBaseUrl}/recurringinvoices?organization_id=${cfg.organizationId}` +
        `&page=${pPage}&per_page=${perPage}`;
      const pRes = await fetch(profUrl, { headers: authH });
      if (!pRes.ok) {
        const t = await pRes.text();
        return json({ error: `Zoho recurring profiles error page ${pPage}: ${t.substring(0, 400)}` }, 502);
      }
      const pData = await pRes.json();
      const profiles: any[] = pData.recurring_invoices ?? [];
      profilesHaveMore = pData.page_context?.has_more_page === true;

      for (const profile of profiles) {
        if (Date.now() - startedAt > SOFT_DEADLINE_MS) { profilesHaveMore = true; break; }
        profilesProcessed++;
        if (search && !profileMatchesSearch(profile, search)) continue;
        const recurringId = String(profile.recurring_invoice_id);



        // Derive device_name from profile (single source of truth, no per-invoice detail call)
        const profLineItems: any[] = profile.line_items ?? [];
        const profileDeviceName = profLineItems.length > 0
          ? profLineItems.map((li) => li.name ?? li.description).filter(Boolean).join(", ").substring(0, 500)
          : (profile.entity_name ?? null);

        // List invoices generated from this recurring profile
        let iPage = 1;
        let iHasMore = true;
        while (iHasMore) {
          if (Date.now() - startedAt > SOFT_DEADLINE_MS) { profilesHaveMore = true; break; }
          const invUrl = `${cfg.booksApiBaseUrl}/invoices?organization_id=${cfg.organizationId}` +
            `&page=${iPage}&per_page=${perPage}` +
            `&date_after=${dateFrom}` +
            `&filter_by=Status.All` +
            `&recurring_invoice_id=${recurringId}`;
          const iRes = await fetch(invUrl, { headers: authH });
          if (!iRes.ok) { await iRes.text(); break; }
          const iData = await iRes.json();
          const invoices: any[] = iData.invoices ?? [];
          iHasMore = iData.page_context?.has_more_page === true;

          for (const inv of invoices) {
            const region = detectInvoiceRegion(inv);
            if (regionFilter !== "all" && region !== regionFilter) { skippedRegion++; continue; }
            if (region === "CH") importedCh++;
            try {

              const invId = String(inv.invoice_id);
              const invNumber: string | null = inv.invoice_number ?? null;
              const billing = inv.billing_address ?? null;
              const city = billing?.city ?? inv.billing_city ?? null;
              const d = (v: unknown) => {
                const s = typeof v === "string" ? v.trim() : v;
                return s ? (s as string) : null;
              };

              const payload = {
                source_system: sourceSystem,
                zoho_invoice_id: invId,
                zoho_recurring_invoice_id: recurringId,
                invoice_number: invNumber,
                reference_number: inv.reference_number ?? null,
                customer_name: cleanName(inv.customer_name ?? profile.customer_name),
                customer_id: (inv.customer_id ?? profile.customer_id)?.toString() ?? null,
                device_name: profileDeviceName,
                city,
                billing_address: billing,
                invoice_date: d(inv.date),
                due_date: d(inv.due_date),
                currency: inv.currency_code ?? null,
                total: Number(inv.total ?? 0),
                balance: Number(inv.balance ?? 0),
                status: inv.status ?? null,
                payment_status: payStatusFromInvoice(inv),
                last_payment_date: d(inv.last_payment_date),
                raw_data: inv,
                accounting_region: region,
                synced_at: new Date().toISOString(),

              };

              // Duplikatscheck: gleiche Rechnungsnummer bereits vorhanden?
              if (invNumber) {
                const { data: dupNum } = await admin
                  .from("zoho_recurring_invoices")
                  .select("id, zoho_invoice_id")
                  .eq("source_system", sourceSystem)
                  .eq("invoice_number", invNumber)
                  .neq("zoho_invoice_id", invId)
                  .limit(1)
                  .maybeSingle();
                if (dupNum) {
                  console.warn(
                    `Duplikat übersprungen (recurring): invoice_number=${invNumber} existiert bereits als zoho_invoice_id=${dupNum.zoho_invoice_id}`,
                  );
                  duplicates++;
                  continue;
                }
                const { data: dupOnce } = await admin
                  .from("zoho_invoices")
                  .select("id")
                  .eq("source_system", sourceSystem)
                  .eq("invoice_number", invNumber)
                  .limit(1)
                  .maybeSingle();
                if (dupOnce) {
                  console.warn(
                    `Duplikat übersprungen (recurring): invoice_number=${invNumber} existiert bereits als einmalige Rechnung`,
                  );
                  duplicates++;
                  continue;
                }
              }

              if (dryRun) {
                // Vorschau: bestehenden Datensatz laden und Feld-Änderungen ermitteln
                const { data: existing } = await admin
                  .from("zoho_recurring_invoices")
                  .select(DIFF_FIELDS.join(", "))
                  .eq("source_system", sourceSystem)
                  .eq("zoho_invoice_id", invId)
                  .maybeSingle();
                if (!existing) {
                  imported++;
                  changes.push({
                    kind: "new",
                    invoice_number: invNumber,
                    customer_name: payload.customer_name,
                    invoice_date: payload.invoice_date,
                    total: payload.total,
                    currency: payload.currency,
                    diffs: [],
                  });
                } else {
                  const diffs = DIFF_FIELDS
                    .filter((f) => !sameValue((existing as any)[f], (payload as any)[f]))
                    .map((f) => ({ field: f, old: (existing as any)[f], new: (payload as any)[f] }));
                  if (diffs.length === 0) {
                    unchanged++;
                  } else {
                    updated++;
                    changes.push({
                      kind: "update",
                      invoice_number: invNumber,
                      customer_name: payload.customer_name,
                      invoice_date: payload.invoice_date,
                      total: payload.total,
                      currency: payload.currency,
                      diffs,
                    });
                  }
                }
                continue;
              }

              const { data: upserted, error } = await admin
                .from("zoho_recurring_invoices")
                .upsert(payload, { onConflict: "source_system,zoho_invoice_id" })
                .select("id, created_at, updated_at")
                .single();
              if (error) throw error;
              if (upserted && upserted.created_at && upserted.updated_at
                  && new Date(upserted.updated_at).getTime() - new Date(upserted.created_at).getTime() < 2000) {
                imported++;
              } else {
                updated++;
              }
            } catch (e: any) {
              console.error("Recurring invoice sync failed:", e?.message);
              failed++;
            }
          }
          iPage++;
        }
      }

      pPage++;
    }

    return json({
      success: true,
      dry_run: dryRun,
      imported,
      updated,
      unchanged,
      failed,
      duplicates,
      changes: dryRun ? changes.slice(0, 500) : undefined,
      changes_truncated: dryRun ? changes.length > 500 : undefined,
      region_filter: regionFilter,
      skipped_region: skippedRegion,
      ch_count: importedCh,

      profiles_processed: profilesProcessed,
      last_profile_page: pPage - 1,
      profiles_have_more: profilesHaveMore,
      hint: profilesHaveMore ? "Mehr Profile vorhanden — erneut mit page=" + pPage + " starten." : undefined,
    });

  } catch (e: any) {
    if (e instanceof Response) return e;
    console.error(e);
    return json({ error: e?.message ?? "Unknown error" }, 500);
  }
});
