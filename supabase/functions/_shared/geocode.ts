/**
 * Gemeinsame Geokodierung für Fahrzeit- und Tourenberechnung.
 *
 * Primär: OpenRouteService (Pelias) mit dem vorhandenen OPENROUTESERVICE_API_KEY.
 * Fallback: Photon (komoot) – blockiert Server-IPs zeitweise mit 403 und ist
 * daher nur Notlösung.
 */
export type LonLat = [number, number];

/**
 * HeiGIT hat api.openrouteservice.org am 24.11.2026 abgeschaltet (HTTP 410).
 * Gleicher Schlüssel, neue Pfade: Routing unter /openrouteservice, Geokodierung unter /pelias/v1.
 */
export const ORS_BASE = "https://api.heigit.org/openrouteservice";
export const ORS_GEOCODE_SEARCH = "https://api.heigit.org/pelias/v1/search";

/** Zu ungenaue Treffer (Land/Bundesland/Region) sind für Routen unbrauchbar. */
const COARSE = new Set([
  "country", "state", "region", "county", "continent",
  "macroregion", "macrocounty", "empire", "ocean", "marinearea", "dependency",
]);

type Attempt = LonLat | null | "retry" | "unavailable";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function parseFeature(json: unknown, rejectCoarse: boolean): LonLat | null {
  const f = (json as any)?.features?.[0];
  const c = f?.geometry?.coordinates;
  const type = String(f?.properties?.layer ?? f?.properties?.type ?? "");
  if (rejectCoarse && COARSE.has(type)) return null;
  if (Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
    return [Number(c[0]), Number(c[1])];
  }
  return null;
}

async function orsOnce(address: string, apiKey: string, rejectCoarse: boolean, fetchFn: typeof fetch): Promise<Attempt> {
  const url = `${ORS_GEOCODE_SEARCH}?size=1&text=${encodeURIComponent(address)}`;
  try {
    const r = await fetchFn(url, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 429 || r.status >= 500) { await r.body?.cancel(); return "retry"; }
    if (!r.ok) { await r.body?.cancel(); console.error("ORS geocode failed", r.status); return "unavailable"; }
    return parseFeature(await r.json(), rejectCoarse);
  } catch (e) {
    console.warn("ORS geocode exception", (e as Error).message);
    return "retry";
  }
}

async function photonOnce(address: string, userAgent: string, rejectCoarse: boolean, fetchFn: typeof fetch): Promise<Attempt> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(address)}&limit=1&lang=de`;
  try {
    const r = await fetchFn(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(8000) });
    if (r.status >= 500) { await r.body?.cancel(); return "retry"; }
    if (!r.ok) { await r.body?.cancel(); console.error("Photon geocode failed", r.status); return "unavailable"; }
    return parseFeature(await r.json(), rejectCoarse);
  } catch (e) {
    console.warn("Photon geocode exception", (e as Error).message);
    return "retry";
  }
}

async function withRetry(fn: () => Promise<Attempt>, attempts: number, deadline: number): Promise<Attempt> {
  let last: Attempt = "retry";
  for (let i = 0; i < attempts; i++) {
    if (Date.now() > deadline) return "retry";
    last = await fn();
    if (last !== "retry") return last;
    await sleep(400 * (i + 1));
  }
  return last;
}

export interface GeocodeOptions {
  orsApiKey?: string | null;
  userAgent?: string;
  rejectCoarse?: boolean;
  deadline?: number;
  fetchFn?: typeof fetch;
}

/** Liefert [lon, lat] oder null, wenn die Adresse nicht auffindbar ist bzw. kein Dienst antwortet. */
export async function geocodeAddress(address: string, opts: GeocodeOptions = {}): Promise<LonLat | null> {
  const rejectCoarse = opts.rejectCoarse ?? false;
  const deadline = opts.deadline ?? Date.now() + 30_000;
  const fetchFn = opts.fetchFn ?? fetch;

  if (opts.orsApiKey) {
    const ors = await withRetry(() => orsOnce(address, opts.orsApiKey!, rejectCoarse, fetchFn), 2, deadline);
    // Eindeutiges Ergebnis (Treffer oder "nicht gefunden") → kein Fallback nötig
    if (ors !== "retry" && ors !== "unavailable") return ors;
  }

  const photon = await withRetry(
    () => photonOnce(address, opts.userAgent ?? "AlixWork/1.0", rejectCoarse, fetchFn),
    2,
    deadline,
  );
  return photon === "retry" || photon === "unavailable" ? null : photon;
}
