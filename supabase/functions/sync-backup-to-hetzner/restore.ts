// Wiederherstellungstest: liest ausschließlich aus dem Sicherungsziel (ReadOnlyStore), baut die Daten nur im
// Arbeitsspeicher wieder auf und meldet Ergebnisse über die übergebene Schnittstelle. Dieses Modul kennt keinen
// Datenbank- oder Speicherzugang der Produktion und ruft keine fremden Dienste auf.
import type { ReadOnlyStore } from "./s3.ts";
import { checkNdjson, sha256Hex, treeHash } from "./rules.ts";

export interface ManifestPart { n: number; key: string; size: number; sha256: string; rows: number }
export interface ManifestEntry {
  id: number; kind: "schema" | "table" | "object"; schema: string; name: string; key: string; status: string;
  size: number | null; sha256: string | null; rows: number | null; pk: string[] | null; parts: ManifestPart[] | null;
}
export interface RestoreRun { manifest_key: string; manifest_sha256: string; items_total: number }
export interface RestoreItem { id: number; kind: string; restore_mode: string | null; restore_detail: Record<string, unknown> | null }
export interface RestoreOutcome { ok: boolean; paused?: boolean; retry?: boolean; detail: Record<string, unknown> }

export class RestoreMismatch extends Error {}

/** Lädt das Manifest aus dem Ziel und prüft es gegen die beim Abschluss festgehaltene Prüfsumme. */
export async function loadManifest(store: ReadOnlyStore, run: RestoreRun): Promise<Map<number, ManifestEntry>> {
  const raw = await store.get(run.manifest_key);
  if (await sha256Hex(raw) !== run.manifest_sha256) throw new RestoreMismatch("Manifest weicht von der festgehaltenen Prüfsumme ab");
  const manifest = JSON.parse(new TextDecoder().decode(raw));
  const entries = new Map<number, ManifestEntry>();
  for (const f of manifest.entry_files ?? []) {
    const bytes = await store.get(f.key);
    if (bytes.byteLength !== f.size || await sha256Hex(bytes) !== f.sha256) throw new RestoreMismatch(`Manifestteil ${f.key} weicht ab`);
    for (const line of new TextDecoder().decode(bytes).split("\n")) {
      if (!line) continue;
      const e = JSON.parse(line) as ManifestEntry;
      entries.set(Number(e.id), e);
    }
  }
  if (entries.size !== manifest.totals?.entries || entries.size !== run.items_total) {
    throw new RestoreMismatch(`Manifest nennt ${entries.size} Einträge, erwartet ${run.items_total}`);
  }
  return entries;
}

export interface RestoreBudget { over(): boolean; add(bytes: number): void }

export async function restoreItem(
  store: ReadOnlyStore, entry: ManifestEntry | undefined, item: RestoreItem, budget: RestoreBudget,
  progress: (detail: Record<string, unknown>) => Promise<boolean>,
): Promise<RestoreOutcome> {
  const bad = (error: string, detail: Record<string, unknown> = {}): RestoreOutcome => ({ ok: false, detail: { ...detail, error } });
  if (!entry || entry.status !== "verified") return bad("Eintrag fehlt im Manifest");
  try {
    if (entry.kind === "object") {
      const info = await store.head(entry.key);
      if (!info) return bad("Datei fehlt im Sicherungsziel");
      if (info.size !== entry.size) return bad("Dateigröße weicht ab");
      if (info.sha256 !== entry.sha256) return bad("Hinterlegte Prüfsumme weicht ab");
      if (item.restore_mode !== "full") return { ok: true, detail: { mode: "head", bytes: 0 } };
      const bytes = await store.get(entry.key);
      budget.add(bytes.byteLength);
      if (bytes.byteLength !== entry.size || await sha256Hex(bytes) !== entry.sha256) return bad("Inhalt weicht von der Prüfsumme ab");
      return { ok: true, detail: { mode: "full", bytes: bytes.byteLength } };
    }
    const parts = entry.parts ?? [];
    if (!parts.length) return bad("Keine Teile im Manifest");
    if (await treeHash(parts.map((p) => p.sha256)) !== entry.sha256) return bad("Gesamtprüfsumme passt nicht zu den Teilen");
    const prev = item.restore_detail ?? {};
    let done = Number(prev.parts ?? 0), rows = Number(prev.rows ?? 0), read = Number(prev.bytes ?? 0);
    for (let i = done; i < parts.length; i++) {
      if (budget.over()) {
        await progress({ parts: done, rows, bytes: read });
        return { ok: false, paused: true, detail: { parts: done, rows, bytes: read } };
      }
      const p = parts[i];
      const bytes = await store.get(p.key);
      budget.add(bytes.byteLength);
      if (bytes.byteLength !== p.size || await sha256Hex(bytes) !== p.sha256) return bad(`Teil ${p.n} weicht von der Prüfsumme ab`, { parts: done, rows, bytes: read });
      const check = checkNdjson(new TextDecoder().decode(bytes), entry.pk);
      if (check.error) return bad(`Teil ${p.n}: ${check.error}`, { parts: done, rows, bytes: read });
      if (check.rows !== p.rows) return bad(`Teil ${p.n}: ${check.rows} statt ${p.rows} Datensätze`, { parts: done, rows, bytes: read });
      done += 1; rows += check.rows; read += bytes.byteLength;
      if (i % 5 === 4 && !(await progress({ parts: done, rows, bytes: read }))) return { ok: false, paused: true, detail: { parts: done, rows, bytes: read } };
    }
    if (rows !== Number(entry.rows ?? 0)) return bad(`${rows} statt ${entry.rows} Datensätze wiederhergestellt`, { parts: done, rows, bytes: read });
    return { ok: true, detail: { mode: "full", parts: done, rows, bytes: read } };
  } catch (e) {
    return { ok: false, retry: true, detail: { error: e instanceof Error ? e.message.slice(0, 300) : "Lesefehler" } };
  }
}
