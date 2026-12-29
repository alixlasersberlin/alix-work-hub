// Reine Regeln der Hetzner-Sicherung (ohne Netz, ohne Datenbank) – in rules_test.ts geprüft.

export const ALERT_RECIPIENT = "rde@alix-lasers.com";
/** Dateien werden vollständig im Arbeitsspeicher geprüft; größere werden als Fehler gemeldet statt still ausgelassen. */
export const MAX_OBJECT_BYTES = 150 * 1024 * 1024;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Prüfsumme eines mehrteiligen Eintrags: SHA-256 über die aneinandergereihten Teil-Prüfsummen (wie in der Datenbank). */
export function treeHash(partHashes: string[]): Promise<string> {
  return sha256Hex(new TextEncoder().encode(partHashes.join("")));
}

export function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

export function partKey(dest: string, part: number): string {
  return `${dest}/part-${String(part).padStart(6, "0")}.ndjson`;
}

export type Intent =
  | { action: "work"; wait: boolean }
  | { action: "alerts" }
  | { action: "status" }
  | { action: "verify"; backupId: string }
  | { action: "enqueue"; source: string; backupId: string | null; force: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Alte Aufrufe (Nachtjob, Vollsicherung) tragen keine action und werden in die Warteschlange eingereiht. */
export function intentOf(body: unknown): Intent {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const id = typeof b.backup_id === "string" && UUID.test(b.backup_id) ? b.backup_id : null;
  if (b.verify === true) return { action: "verify", backupId: id ?? "" };
  if (b.action === "work") return { action: "work", wait: b.wait === true };
  if (b.action === "alerts") return { action: "alerts" };
  if (b.action === "status") return { action: "status" };
  const source = typeof b.source === "string" && b.source ? b.source.slice(0, 40) : id ? "create-full-backup" : "legacy-call";
  return { action: "enqueue", source, backupId: id, force: false };
}

export interface NdjsonCheck { rows: number; error: string | null }

/** Liest NDJSON vollständig ein: jede Zeile muss ein Objekt mit den Schlüsselspalten sein, Schlüssel dürfen sich nicht wiederholen. */
export function checkNdjson(text: string, pk: string[] | null): NdjsonCheck {
  if (text === "") return { rows: 0, error: null };
  if (!text.endsWith("\n")) return { rows: 0, error: "Datei endet nicht mit Zeilenende" };
  const lines = text.slice(0, -1).split("\n");
  const seen = pk && pk.length ? new Set<string>() : null;
  for (let i = 0; i < lines.length; i++) {
    let row: unknown;
    try { row = JSON.parse(lines[i]); } catch { return { rows: i, error: `Zeile ${i + 1} ist kein gültiges JSON` }; }
    if (!row || typeof row !== "object" || Array.isArray(row)) return { rows: i, error: `Zeile ${i + 1} ist kein Datensatz` };
    if (seen) {
      const rec = row as Record<string, unknown>;
      const parts: string[] = [];
      for (const k of pk!) {
        if (rec[k] === undefined || rec[k] === null) return { rows: i, error: `Zeile ${i + 1} ohne Schlüssel ${k}` };
        parts.push(JSON.stringify(rec[k]));
      }
      const key = parts.join("\u0001");
      if (seen.has(key)) return { rows: i, error: `Zeile ${i + 1} wiederholt einen Schlüssel` };
      seen.add(key);
    }
  }
  return { rows: lines.length, error: null };
}

/** Fehlermeldungen für Protokolle: kurz, ohne Adressen mit Zugangsdaten. */
export function safeError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/https?:\/\/\S+/g, "[Adresse]").replace(/Bearer\s+\S+/gi, "[entfernt]").replace(/(AWS4-HMAC-SHA256|Signature=|Credential=)\S*/gi, "[entfernt]").slice(0, 500);
}

export type MailOutcome = "sent" | "failed" | "uncertain";

/** Nur eine ausdrückliche Ablehnung (4xx) gilt als nicht gesendet; alles Unklare wird nie erneut versendet. */
export function mailOutcome(status: number | null): MailOutcome {
  if (status !== null && status >= 200 && status < 300) return "sent";
  if (status !== null && status >= 400 && status < 500) return "failed";
  return "uncertain";
}

export function alertLabel(kind: string): string {
  return ({
    run_failed: "Hetzner-Sicherung fehlgeschlagen",
    stalled: "Hetzner-Sicherung steht still",
    no_verified_backup: "Keine geprüfte Sicherung seit über 24 Stunden",
    restore_failed: "Wiederherstellungstest nicht bestanden",
    restore_stalled: "Wiederherstellungstest steht still",
  } as Record<string, string>)[kind] ?? "Warnung zur Datensicherung";
}
