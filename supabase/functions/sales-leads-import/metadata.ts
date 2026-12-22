// Die Zusatzangaben einer eingehenden Anfrage werden zur Nachvollziehbarkeit am
// Lead gespeichert – aber nur begrenzt: keine beliebig großen oder tief
// verschachtelten Inhalte in den Kundendaten.
export const META_MAX_BYTES = 32_000;
const MAX_DEPTH = 4;
const MAX_KEYS = 100;
const MAX_ITEMS = 100;
const MAX_TEXT = 4_000;
const MAX_KEY = 100;

function clean(value: unknown, depth: number): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
  if (typeof value !== "object" || depth >= MAX_DEPTH) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((v) => clean(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
    if (k === "__proto__") continue;
    out[k.slice(0, MAX_KEY)] = clean(v, depth + 1);
  }
  return out;
}

export function boundedMetadata(body: unknown): Record<string, unknown> {
  const cleaned = clean(body, 0);
  if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) return {};
  const size = new TextEncoder().encode(JSON.stringify(cleaned)).length;
  if (size > META_MAX_BYTES) return { truncated: true, keys: Object.keys(cleaned).slice(0, MAX_KEYS) };
  return cleaned as Record<string, unknown>;
}
