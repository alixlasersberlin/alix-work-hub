// Entfernt fehlgeschlagene Sicherungen vollständig: alle Teildateien des
// Sicherungsordners im privaten Bucket und danach den Verlaufseintrag.
// Erfolgreiche und laufende Sicherungen werden nie berührt.
const BUCKET = "backups";
const FOLDER = /^\d{4}-\d{2}-\d{2}\/backup-[A-Za-z0-9T.\-]+$/;

/** Ordner einer Sicherung aus ihrem Manifestpfad; null, wenn der Pfad nicht dem festen Muster entspricht. */
export function failedBackupFolder(storagePath: unknown): string | null {
  if (typeof storagePath !== "string") return null;
  const folder = storagePath.replace(/\/manifest\.json$/, "");
  return FOLDER.test(folder) ? folder : null;
}

// deno-lint-ignore no-explicit-any
type Admin = any;

async function removeFolder(admin: Admin, folder: string, deadline: number): Promise<{ files: number; done: boolean }> {
  let files = 0;
  const stack = [folder];
  const seen: string[] = [];
  while (stack.length) {
    const dir = stack[stack.length - 1];
    if (Date.now() > deadline) return { files, done: false };
    const { data, error } = await admin.storage.from(BUCKET).list(dir, { limit: 1000 });
    if (error) throw new Error(`Speicher ${dir}: ${error.message}`);
    const entries = data ?? [];
    const subfolders = entries.filter((e: Admin) => e.id === null).map((e: Admin) => `${dir}/${e.name}`);
    const paths = entries.filter((e: Admin) => e.id !== null).map((e: Admin) => `${dir}/${e.name}`);
    for (let i = 0; i < paths.length; i += 100) {
      const { error: rmErr } = await admin.storage.from(BUCKET).remove(paths.slice(i, i + 100));
      if (rmErr) throw new Error(`Löschen ${dir}: ${rmErr.message}`);
      files += Math.min(100, paths.length - i);
    }
    const open = subfolders.filter((s: string) => !seen.includes(s));
    if (open.length) { seen.push(...open); stack.push(...open); continue; }
    if (entries.length === 1000) continue; // weitere Dateien im selben Ordner
    stack.pop();
  }
  return { files, done: true };
}

export async function deleteFailedBackups(admin: Admin, budgetMs = 40_000) {
  const deadline = Date.now() + budgetMs;
  const { data: rows, error } = await admin
    .from("backups_metadata")
    .select("id, storage_path")
    .eq("backup_status", "failed")
    .order("started_at", { ascending: true });
  if (error) throw new Error(error.message);

  let deleted = 0, files = 0;
  const skipped: string[] = [];
  for (const row of rows ?? []) {
    if (Date.now() > deadline) break;
    if (row.storage_path) {
      const folder = failedBackupFolder(row.storage_path);
      if (!folder) { skipped.push(row.id); continue; }
      // Ordner nie leeren, wenn ihn eine nicht fehlgeschlagene Sicherung nutzt.
      const { count } = await admin.from("backups_metadata").select("id", { count: "exact", head: true })
        .neq("backup_status", "failed").like("storage_path", `${folder}/%`);
      if ((count ?? 0) > 0) { skipped.push(row.id); continue; }
      const res = await removeFolder(admin, folder, deadline);
      files += res.files;
      if (!res.done) break;
    }
    const { error: delErr } = await admin.from("backups_metadata").delete().eq("id", row.id).eq("backup_status", "failed");
    if (delErr) throw new Error(delErr.message);
    deleted++;
  }
  const { count: remaining } = await admin.from("backups_metadata").select("id", { count: "exact", head: true }).eq("backup_status", "failed");
  return { success: true, deleted, files, skipped, remaining: Math.max((remaining ?? 0) - skipped.length, 0) };
}
