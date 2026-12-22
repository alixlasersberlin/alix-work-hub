import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deleteFailedBackups, failedBackupFolder } from "./cleanup.ts";

Deno.test("Ordner nur aus dem festen Sicherungspfad", () => {
  assertEquals(failedBackupFolder("2026-12-22/backup-2026-12-22T06-06-16-837Z-14978509/manifest.json"), "2026-12-22/backup-2026-12-22T06-06-16-837Z-14978509");
  assertEquals(failedBackupFolder("manifest.json"), null);
  assertEquals(failedBackupFolder("2026-12-22/manifest.json"), null);
  assertEquals(failedBackupFolder("2026-12-22/backup-x/../../other/manifest.json"), null);
  assertEquals(failedBackupFolder(null), null);
});

function fake(rows: { id: string; backup_status: string; storage_path: string | null }[], files: string[]) {
  const store = { rows: [...rows], files: [...files] };
  const admin = {
    from() {
      const f: Record<string, unknown>[] = []; let op = "select"; let head = false;
      const q: any = {
        select(_c: string, o?: any) { head = !!o?.head; return q; },
        delete() { op = "delete"; return q; },
        eq(k: string, v: unknown) { f.push({ k, v, t: "eq" }); return q; },
        neq(k: string, v: unknown) { f.push({ k, v, t: "neq" }); return q; },
        like(k: string, v: string) { f.push({ k, v: v.replace(/%$/, ""), t: "like" }); return q; },
        order() { return q; },
        then(res: (v: unknown) => void) {
          const match = (r: any) => f.every((c: any) => c.t === "eq" ? r[c.k] === c.v : c.t === "neq" ? r[c.k] !== c.v : String(r[c.k] ?? "").startsWith(c.v));
          if (op === "delete") { store.rows = store.rows.filter((r) => !match(r)); return res({ error: null }); }
          const data = store.rows.filter(match);
          res(head ? { count: data.length, error: null } : { data, error: null });
        },
      };
      return q;
    },
    storage: { from: () => ({
      list(dir: string) {
        const names = new Map<string, boolean>();
        for (const p of store.files) if (p.startsWith(dir + "/")) { const rest = p.slice(dir.length + 1).split("/"); names.set(rest[0], rest.length > 1); }
        return Promise.resolve({ data: [...names].map(([name, folder]) => ({ name, id: folder ? null : "x" })), error: null });
      },
      remove(paths: string[]) { store.files = store.files.filter((p) => !paths.includes(p)); return Promise.resolve({ error: null }); },
    }) },
  };
  return { admin, store };
}

Deno.test("löscht nur fehlgeschlagene Sicherungen samt Teildateien", async () => {
  const { admin, store } = fake(
    [
      { id: "f1", backup_status: "failed", storage_path: "2026-11-25/backup-a/manifest.json" },
      { id: "f2", backup_status: "failed", storage_path: null },
      { id: "ok", backup_status: "success", storage_path: "2026-12-20/backup-b/manifest.json" },
      { id: "run", backup_status: "running", storage_path: "2026-12-22/backup-c/manifest.json" },
    ],
    ["2026-11-25/backup-a/state.json", "2026-11-25/backup-a/tables/x/1.json", "2026-12-20/backup-b/manifest.json", "2026-12-22/backup-c/state.json"],
  );
  const res = await deleteFailedBackups(admin);
  assertEquals([res.deleted, res.files, res.remaining], [2, 2, 0]);
  assertEquals(store.rows.map((r) => r.id), ["ok", "run"]);
  assertEquals(store.files, ["2026-12-20/backup-b/manifest.json", "2026-12-22/backup-c/state.json"]);
});

Deno.test("unbekannter Pfad oder geteilter Ordner wird übersprungen", async () => {
  const { admin, store } = fake(
    [
      { id: "odd", backup_status: "failed", storage_path: "irgendwo/manifest.json" },
      { id: "shared", backup_status: "failed", storage_path: "2026-12-20/backup-b/manifest.json" },
      { id: "ok", backup_status: "success", storage_path: "2026-12-20/backup-b/manifest.json" },
    ],
    ["2026-12-20/backup-b/manifest.json", "irgendwo/manifest.json"],
  );
  const res = await deleteFailedBackups(admin);
  assertEquals([res.deleted, res.skipped.sort(), res.remaining], [0, ["odd", "shared"], 0]);
  assertEquals(store.rows.length, 3);
  assertEquals(store.files.length, 2);
});
