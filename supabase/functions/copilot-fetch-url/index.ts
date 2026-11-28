// Fetch a public web page and return its text content (HTML stripped).
// Härtungen:
//  - Auth required (JWT)
//  - Nur http/https
//  - SSRF-Schutz: Host-Resolve + Block für localhost / private / link-local /
//    loopback / cloud-metadata IPs (auch nach Redirects)
//  - Max 5 Redirects, manueller Follow mit Re-Validierung
//  - Größen-Limit 3 MB, Timeout 12s
//  - Einfacher per-User Rate-Limit (in-memory, 20 req / 5 min)
import { requireCallerAccess } from "../_shared/caller-access.ts";
import { assertPublicUrl } from "../_shared/outbound-url.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 12_000;

// ----- Rate Limit (per Edge-Instanz, best effort) -----
const RL_WINDOW_MS = 5 * 60 * 1000;
const RL_MAX = 20;
const rl = new Map<string, number[]>();
function rateLimited(userId: string): boolean {
  const now = Date.now();
  const arr = (rl.get(userId) ?? []).filter((t) => now - t < RL_WINDOW_MS);
  if (arr.length >= RL_MAX) { rl.set(userId, arr); return true; }
  arr.push(now); rl.set(userId, arr); return false;
}

// ----- SSRF helpers -----
async function assertSafeUrl(u: URL): Promise<void> {
  await assertPublicUrl(u.toString(), ["http:", "https:"]);
}

async function safeFetchOnce(url: URL, signal: AbortSignal): Promise<Response> {
  await assertSafeUrl(url);
  return await fetch(url.toString(), {
    method: "GET",
    redirect: "manual",
    signal,
    headers: {
      "User-Agent": "AlixWorkCopilotBot/1.0 (+https://alixwork.de)",
      "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8",
    },
  });
}

async function safeFetch(startUrl: URL): Promise<{ res: Response; finalUrl: URL }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let current = startUrl;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await safeFetchOnce(current, ctrl.signal);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return { res, finalUrl: current };
        const next = new URL(loc, current);
        current = next;
        continue;
      }
      return { res, finalUrl: current };
    }
    throw new Error("too many redirects");
  } finally {
    clearTimeout(timer);
  }
}

async function readLimited(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let total = 0;
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { try { reader.cancel(); } catch { /**/ } throw new Error("response too large"); }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

function htmlToText(html: string): { title: string; text: string } {
  let s = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
              .replace(/<style[\s\S]*?<\/style>/gi, " ")
              .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
              .replace(/<!--([\s\S]*?)-->/g, " ");
  const titleMatch = s.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
       .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
       .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  s = s.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return { title, text: s };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    // Auth check
    const access = await requireCallerAccess(req, corsHeaders);
    if ("response" in access) return access.response;
    const userId = access.user.id;

    if (rateLimited(userId)) return json({ error: "Rate limit exceeded. Bitte später erneut versuchen." }, 429);

    const body = await req.json().catch(() => ({}));
    const url = typeof body?.url === "string" ? body.url.trim() : "";
    if (!url) return json({ error: "url is required" }, 400);
    if (url.length > 2048) return json({ error: "url too long" }, 400);

    let u: URL;
    try { u = new URL(url); } catch { return json({ error: "invalid URL" }, 400); }

    const { res, finalUrl } = await safeFetch(u);
    if (!res.ok) return json({ error: `Fetch failed: HTTP ${res.status}` }, 502);

    const ct = res.headers.get("content-type") || "";
    const raw = await readLimited(res);
    let title = ""; let text = "";
    if (ct.includes("html") || raw.trim().startsWith("<")) {
      const out = htmlToText(raw);
      title = out.title; text = out.text;
    } else if (ct.includes("text/") || ct.includes("json") || ct.includes("xml") || ct === "") {
      text = raw;
    } else {
      return json({ error: `unsupported content-type: ${ct}` }, 415);
    }
    if (text.length > 200_000) text = text.slice(0, 200_000);

    return json({ url: finalUrl.toString(), title, text, length: text.length, content_type: ct });
  } catch (e: any) {
    const msg = e?.message || "unknown error";
    const blocked = /not allowed|not resolvable|invalid url|private IP|too many redirects|too large|only http/.test(msg);
    return json({ error: msg }, blocked ? 400 : 500);
  }
});
