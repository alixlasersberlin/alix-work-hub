// Unveränderter, rein lesender Abgleich einer älteren Sicherung (Manifest im Bucket "backups") mit der Hetzner-Kopie.
// deno-lint-ignore-file no-explicit-any
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { sha256Hex } from "./rules.ts";

export async function legacyVerify(supabase: any, peek: any, json: (body: unknown, status?: number) => Response): Promise<Response> {
  const endpoint = Deno.env.get("HETZNER_S3_ENDPOINT")!;
  const bucket = Deno.env.get("HETZNER_S3_BUCKET")!;
  const aws = new AwsClient({ accessKeyId: Deno.env.get("HETZNER_S3_ACCESS_KEY")!, secretAccessKey: Deno.env.get("HETZNER_S3_SECRET_KEY")!, service: "s3", region: Deno.env.get("HETZNER_S3_REGION") ?? "eu-central" });
  const base = (/^https?:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`).replace(/\/+$/, "");
    // Compare manifest entries (size + SHA-256 written at backup time) with the Hetzner copy. Read-only.
    try {
      const id = String(peek?.backup_id ?? "");
      const { data: row } = await supabase.from("backups_metadata").select("id,storage_path,backup_status").eq("id", id).maybeSingle();
      if (!row?.storage_path) return json({ success: false, error: "Sicherung ohne Manifest" }, 404);
      const { data: mf, error: mfErr } = await supabase.storage.from("backups").download(row.storage_path);
      if (mfErr || !mf) return json({ success: false, error: "Manifest nicht lesbar – Sicherung evtl. unvollständig" }, 404);
      const manifestBytes = new Uint8Array(await mf.arrayBuffer());
      const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
      const entries: { path: string; size: number; sha256?: string }[] = [
        { path: row.storage_path, size: manifestBytes.byteLength, sha256: await sha256Hex(manifestBytes) },
        ...((manifest.files ?? []) as any[]).map((f) => ({ path: f.path, size: Number(f.size_bytes), sha256: f.sha256 })),
      ];
      const missing: string[] = [], sizeMismatch: string[] = [], shaMismatch: string[] = [];
      let shaVerified = 0, shaUnavailable = 0, idx = 0;
      const verifyStart = Date.now();
      const worker = async () => {
        while (idx < entries.length && Date.now() - verifyStart < 120_000) {
          const e = entries[idx++];
          const head = await aws.fetch(`${base}/${bucket}/${e.path}`, { method: "HEAD" }).catch(() => null);
          if (!head || !head.ok) { missing.push(e.path); continue; }
          if (Number(head.headers.get("content-length")) !== e.size) { sizeMismatch.push(e.path); continue; }
          const remoteSha = head.headers.get("x-amz-meta-sha256");
          if (e.sha256 && remoteSha) { if (remoteSha === e.sha256) shaVerified++; else shaMismatch.push(e.path); }
          else shaUnavailable++;
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      const checked = Math.min(idx, entries.length);
      return json({
        success: checked === entries.length && !missing.length && !sizeMismatch.length && !shaMismatch.length,
        backup_id: id, total: entries.length, checked, missing_count: missing.length, size_mismatch_count: sizeMismatch.length,
        sha_mismatch_count: shaMismatch.length, sha_verified: shaVerified, sha_unavailable: shaUnavailable,
        complete: checked === entries.length, missing: missing.slice(0, 50), size_mismatch: sizeMismatch.slice(0, 50), sha_mismatch: shaMismatch.slice(0, 50),
      });
    } catch (e) {
      return json({ success: false, error: e instanceof Error ? e.message : String(e) }, 500);
    }
}
