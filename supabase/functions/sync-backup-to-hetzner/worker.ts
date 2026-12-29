// Arbeiter der Hetzner-Sicherung: holt je Aufruf einen kleinen, reservierten Stapel aus der Warteschlange,
// kopiert, liest aus dem Ziel zurück und vergleicht SHA-256. Er listet keine Buckets, ruft sich nie selbst auf
// und gibt nicht bearbeitete Einträge am Ende zurück. Alle Zugriffe kommen über Deps (in Tests Attrappen).
import type { S3Store } from "./s3.ts";
import { readOnly } from "./s3.ts";
import { MAX_OBJECT_BYTES, partKey, safeError, sha256Hex } from "./rules.ts";
import { loadManifest, type ManifestEntry, restoreItem, RestoreMismatch } from "./restore.ts";

export interface SourceObject { bytes: Uint8Array; contentType: string }
export interface Deps {
  rpc(name: string, args: Record<string, unknown>): Promise<any>;
  s3: S3Store;
  source(bucket: string, name: string): Promise<SourceObject | null>;
  owner: string;
  now(): number;
  budgetMs: number;
}
export interface Summary { mode: string; rounds: number; verified: number; failed: number; paused: number; bytes: number; released: number; error?: string }

interface Item {
  id: number; kind: "schema" | "table" | "object"; source_schema: string; source_name: string; dest_key: string;
  expected_size: number | null; reuse_sha256: string | null; progress: Record<string, any> | null;
}
const MAX_ROUNDS = 40;
const enc = new TextEncoder();

export async function runWorker(d: Deps): Promise<Summary> {
  const started = d.now();
  const sum: Summary = { mode: "idle", rounds: 0, verified: 0, failed: 0, paused: 0, bytes: 0, released: 0 };
  let maxBytes = 40 * 1024 * 1024;
  const over = () => d.now() - started > d.budgetMs || sum.bytes >= maxBytes;
  const budget = { over, add: (n: number) => { sum.bytes += n; } };
  let manifest: { run: string; entries: Map<number, ManifestEntry> } | null = null;
  try {
    while (sum.rounds < MAX_ROUNDS && !over()) {
      const claim = await d.rpc("backup_claim_work", { p_owner: d.owner });
      sum.rounds += 1;
      sum.mode = claim?.mode ?? "idle";
      if (claim?.config?.max_bytes) maxBytes = Number(claim.config.max_bytes);
      if (sum.mode === "copy") {
        for (const item of claim.items as Item[]) {
          if (over()) break;
          const r = item.kind === "object" ? await copyObject(d, item, budget) : await copyDump(d, item, claim.config ?? {}, budget);
          if (r === "verified") sum.verified += 1; else if (r === "paused") sum.paused += 1; else if (r === "failed") sum.failed += 1;
        }
      } else if (sum.mode === "manifest") {
        if (!(await writeManifest(d, claim.run, budget))) break;
      } else if (sum.mode === "restore") {
        const store = readOnly(d.s3);
        if (!manifest || manifest.run !== claim.run.id) {
          try {
            manifest = { run: claim.run.id, entries: await loadManifest(store, claim.run) };
            if (!claim.run.manifest_checked) await d.rpc("backup_restore_manifest", { p_run: claim.run.id, p_ok: true, p_detail: { entries: manifest.entries.size } });
          } catch (e) {
            if (e instanceof RestoreMismatch) await d.rpc("backup_restore_manifest", { p_run: claim.run.id, p_ok: false, p_detail: { error: e.message } });
            else sum.error = safeError(e);
            break;
          }
        }
        for (const item of claim.items) {
          if (over()) break;
          const out = await restoreItem(store, manifest.entries.get(Number(item.id)), item, budget,
            (detail) => d.rpc("backup_restore_progress", { p_item: item.id, p_owner: d.owner, p_detail: detail }));
          if (out.paused) { sum.paused += 1; continue; }
          await d.rpc("backup_restore_result", { p_item: item.id, p_owner: d.owner, p_ok: out.ok, p_detail: out.detail, p_retry: out.retry === true });
          if (out.ok) sum.verified += 1; else sum.failed += 1;
        }
      } else break;
    }
  } catch (e) {
    sum.error = safeError(e);
  } finally {
    try { sum.released = Number(await d.rpc("backup_release", { p_owner: d.owner })) || 0; } catch (e) { sum.error ??= safeError(e); }
  }
  return sum;
}

type Result = "verified" | "failed" | "paused" | "requeued";

async function putVerified(d: Deps, key: string, bytes: Uint8Array, contentType: string, sha: string): Promise<boolean> {
  await d.s3.put(key, bytes, contentType, sha);
  const back = await d.s3.get(key);
  return back.byteLength === bytes.byteLength && await sha256Hex(back) === sha;
}

async function copyObject(d: Deps, item: Item, budget: { add(n: number): void }): Promise<Result> {
  const fail = async (error: string, fatal = false): Promise<Result> => {
    await d.rpc("backup_item_fail", { p_item: item.id, p_owner: d.owner, p_error: error, p_fatal: fatal });
    return "failed";
  };
  const done = async (size: number, sha: string, mode: string): Promise<Result> => {
    const r = await d.rpc("backup_item_done", { p_item: item.id, p_owner: d.owner, p_size: size, p_sha256: sha, p_mode: mode });
    return r === "ok" || r === "gone" ? "verified" : "requeued";
  };
  try {
    if (item.reuse_sha256) {
      const known = await d.s3.head(item.dest_key);
      if (known && known.sha256 === item.reuse_sha256 && known.size === Number(item.expected_size)) return await done(known.size, known.sha256, "head-reuse");
    }
    if (Number(item.expected_size ?? 0) > MAX_OBJECT_BYTES) return await fail(`Datei ist größer als ${MAX_OBJECT_BYTES / 1024 / 1024} MB und wurde nicht gesichert`, true);
    const src = await d.source(item.source_schema, item.source_name);
    if (!src) {
      const r = await d.rpc("backup_item_gone", { p_item: item.id, p_owner: d.owner });
      return r === "gone" ? "verified" : "failed";
    }
    const size = src.bytes.byteLength;
    const sha = await sha256Hex(src.bytes);
    budget.add(size);
    const existing = await d.s3.head(item.dest_key);
    if (existing) {
      // Eine vorhandene Fassung wird nie überschrieben: sie zählt nur, wenn ihr Inhalt nachweislich derselbe ist.
      if (existing.size !== size || (existing.sha256 && existing.sha256 !== sha)) return await fail("Ziel enthält unter dieser Fassung bereits anderen Inhalt – nicht überschrieben", true);
      const back = await d.s3.get(item.dest_key);
      if (back.byteLength !== size || await sha256Hex(back) !== sha) return await fail("Ziel enthält unter dieser Fassung bereits anderen Inhalt – nicht überschrieben", true);
      return await done(size, sha, "readback");
    }
    // Der Schlüssel war frei und gehört damit diesem Eintrag: ein fehlerhaft angekommener Upload darf einmal ersetzt werden.
    if (!(await putVerified(d, item.dest_key, src.bytes, src.contentType, sha)) && !(await putVerified(d, item.dest_key, src.bytes, src.contentType, sha))) {
      return await fail("Rücklese-Prüfung fehlgeschlagen: Inhalt im Ziel weicht ab");
    }
    return await done(size, sha, "readback");
  } catch (e) {
    return await fail(safeError(e)).catch(() => "failed" as Result);
  }
}

async function copyDump(d: Deps, item: Item, cfg: Record<string, any>, budget: { over(): boolean; add(n: number): void }): Promise<Result> {
  let after = item.progress?.after ?? null;
  let part = Number(item.progress?.part ?? 0);
  try {
    while (true) {
      const page = item.kind === "table"
        ? await d.rpc("backup_dump_table_page", { p_schema: item.source_schema, p_table: item.source_name, p_after: after, p_max_rows: cfg.page_rows ?? 5000, p_max_bytes: cfg.page_bytes ?? 4194304 })
        : await d.rpc("backup_schema_page", { p_section: item.source_name, p_after: after, p_limit: 200 });
      if (page.missing) {
        const r = await d.rpc("backup_item_gone", { p_item: item.id, p_owner: d.owner });
        return r === "gone" ? "verified" : "failed";
      }
      if (page.rows === 0 && part > 0) {
        const ok = await d.rpc("backup_item_part", { p_item: item.id, p_owner: d.owner, p_part: null, p_next: page.next, p_done: true });
        return ok ? "verified" : "paused";
      }
      const bytes = enc.encode(page.rows ? `${page.ndjson}\n` : "");
      const sha = await sha256Hex(bytes);
      part += 1;
      const key = partKey(item.dest_key, part);
      budget.add(bytes.byteLength);
      if (!(await putVerified(d, key, bytes, "application/x-ndjson", sha))) throw new Error("Rücklese-Prüfung fehlgeschlagen: Teil weicht im Ziel ab");
      const ok = await d.rpc("backup_item_part", {
        p_item: item.id, p_owner: d.owner,
        p_part: { part_no: part, key, size: bytes.byteLength, sha256: sha, rows: page.rows, pk: page.pk ?? null },
        p_next: page.next, p_done: page.done === true,
      });
      if (!ok) return "paused"; // Reservierung verloren: ein anderer Arbeiter setzt fort
      if (page.done) return "verified";
      if (budget.over()) return "paused";
      after = page.next;
    }
  } catch (e) {
    await d.rpc("backup_item_fail", { p_item: item.id, p_owner: d.owner, p_error: safeError(e), p_fatal: false }).catch(() => null);
    return "failed";
  }
}

/** Schreibt das Manifest ins Ziel, liest es zurück und meldet erst dann den Abschluss. false = später erneut versuchen. */
async function writeManifest(d: Deps, run: { id: string; target_prefix: string; started_at?: string }, budget: { over(): boolean; add(n: number): void }): Promise<boolean> {
  const files: { key: string; size: number; sha256: string; entries: number }[] = [];
  const totals = { entries: 0, tables: 0, objects: 0, schema_sections: 0, source_gone: 0, bytes: 0, rows: 0 };
  let after = 0;
  while (true) {
    if (budget.over()) return false;
    const page = await d.rpc("backup_manifest_page", { p_run: run.id, p_after: after, p_limit: 500 }) as any[];
    if (!page?.length) break;
    for (const e of page) {
      totals.entries += 1;
      if (e.status === "source_gone") { totals.source_gone += 1; continue; }
      if (e.kind === "table") { totals.tables += 1; totals.rows += Number(e.rows ?? 0); }
      else if (e.kind === "object") totals.objects += 1;
      else totals.schema_sections += 1;
      totals.bytes += Number(e.size ?? 0);
    }
    const bytes = enc.encode(page.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const sha = await sha256Hex(bytes);
    const key = `${run.target_prefix}manifest/entries-${String(files.length + 1).padStart(6, "0")}.ndjson`;
    budget.add(bytes.byteLength);
    if (!(await putVerified(d, key, bytes, "application/x-ndjson", sha))) throw new Error("Manifestteil weicht im Ziel ab");
    files.push({ key, size: bytes.byteLength, sha256: sha, entries: page.length });
    after = Number(page[page.length - 1].id);
  }
  const manifest = {
    format: "alixwork-backup-manifest/1",
    run_id: run.id, target_prefix: run.target_prefix, started_at: run.started_at ?? null, written_at: new Date(d.now()).toISOString(),
    hash: "sha256",
    multipart_hash: "sha256 über die aneinandergereihten SHA-256-Werte der Teile in Reihenfolge",
    originals: "Schlüssel originals/<Bucket>/<Name>.__v/<Fassung>; unveränderte Fassungen werden von späteren Läufen wiederverwendet",
    totals, entry_files: files,
  };
  const bytes = enc.encode(JSON.stringify(manifest));
  const sha = await sha256Hex(bytes);
  const key = `${run.target_prefix}manifest.json`;
  if (!(await putVerified(d, key, bytes, "application/json", sha))) throw new Error("Manifest weicht im Ziel ab");
  await d.rpc("backup_finish_run", { p_run: run.id, p_owner: d.owner, p_manifest_key: key, p_manifest_sha256: sha, p_manifest_size: bytes.byteLength, p_entries: totals.entries });
  return true;
}
