/**
 * Frei befüllte Geräteangaben können interne Einträge enthalten (Redaktionsnotizen, Importherkunft).
 * Sie verlassen AlixWork nie – auf keiner Ebene dieser Felder (Entscheidung 22.12.2026).
 */
const INTERNAL_KEYS = new Set(["notes", "source_hash", "source_project"]);
const FREE_FIELDS = ["smart_ki", "tech_specs"];

function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([k]) => !INTERNAL_KEYS.has(k)).map(([k, v]) => [k, clean(v)]));
}

export function dropInternalNotes<T extends Record<string, unknown>>(row: T): T {
  if (!row) return row;
  const out: Record<string, unknown> = { ...row };
  for (const f of FREE_FIELDS) if (out[f] && typeof out[f] === "object") out[f] = clean(out[f]);
  return out as T;
}
