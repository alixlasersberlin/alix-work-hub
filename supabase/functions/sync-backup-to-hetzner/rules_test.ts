import { assertEquals } from "jsr:@std/assert@1";
import { alertLabel, checkNdjson, encodeKey, intentOf, mailOutcome, partKey, safeError, sha256Hex, treeHash, ALERT_RECIPIENT } from "./rules.ts";
import { alertMail, sendAlerts } from "./alerts.ts";

const ID = "3f2b0c1e-0000-4000-8000-000000000001";

Deno.test("alte Aufrufe werden nur eingereiht, nie direkt ausgeführt", () => {
  assertEquals(intentOf({ folder_path: "x/y", backup_id: ID, mirror_buckets: true }), { action: "enqueue", source: "create-full-backup", backupId: ID, force: false });
  assertEquals(intentOf({ source: "cron", mirror_buckets: true }), { action: "enqueue", source: "cron", backupId: null, force: false });
  assertEquals(intentOf({ continuation: 12, mirror_buckets: true }).action, "enqueue");
  assertEquals(intentOf(null).action, "enqueue");
  assertEquals(intentOf({ backup_id: "kein-uuid" }), { action: "enqueue", source: "legacy-call", backupId: null, force: false });
});

Deno.test("Arbeit, Warnungen und Abgleich werden erkannt", () => {
  assertEquals(intentOf({ action: "work" }), { action: "work", wait: false });
  assertEquals(intentOf({ action: "work", wait: true }), { action: "work", wait: true });
  assertEquals(intentOf({ action: "alerts" }), { action: "alerts" });
  assertEquals(intentOf({ verify: true, backup_id: ID }), { action: "verify", backupId: ID });
});

Deno.test("Schlüssel und Prüfsummen", async () => {
  assertEquals(partKey("runs/a/db/public/orders", 7), "runs/a/db/public/orders/part-000007.ndjson");
  assertEquals(encodeKey("originals/b/Ümlaut datei #1.png.__v/v1"), "originals/b/%C3%9Cmlaut%20datei%20%231.png.__v/v1");
  assertEquals(await sha256Hex(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assertEquals(await treeHash(["ab", "cd"]), await sha256Hex(new TextEncoder().encode("abcd")));
});

Deno.test("NDJSON-Prüfung erkennt beschädigte und doppelte Datensätze", () => {
  assertEquals(checkNdjson("", ["id"]), { rows: 0, error: null });
  assertEquals(checkNdjson('{"id":1}\n{"id":2}\n', ["id"]), { rows: 2, error: null });
  assertEquals(checkNdjson('{"id":1}\n{"id":1}\n', ["id"]).error, "Zeile 2 wiederholt einen Schlüssel");
  assertEquals(checkNdjson('{"id":1}\n{"id":', ["id"]).error, "Datei endet nicht mit Zeilenende");
  assertEquals(checkNdjson('{"id":1}\nkaputt\n', ["id"]).error, "Zeile 2 ist kein gültiges JSON");
  assertEquals(checkNdjson('[1]\n', null).error, "Zeile 1 ist kein Datensatz");
  assertEquals(checkNdjson('{"x":1}\n', ["id"]).error, "Zeile 1 ohne Schlüssel id");
  assertEquals(checkNdjson('{"a":"k","b":1}\n{"a":"k","b":2}\n', ["a", "b"]), { rows: 2, error: null });
});

Deno.test("Fehlertexte enthalten keine Adressen oder Zugangsdaten", () => {
  const text = safeError(new Error("PUT https://key:secret@host/bucket/x?X-Amz-Signature=abc failed Bearer eyJabc"));
  assertEquals(/secret|eyJabc|Signature=abc/.test(text), false);
});

Deno.test("Mail gilt nur bei Annahme als gesendet; Unklares wird nicht wiederholt", () => {
  assertEquals([mailOutcome(200), mailOutcome(202), mailOutcome(422), mailOutcome(409), mailOutcome(500), mailOutcome(null)],
    ["sent", "sent", "failed", "failed", "uncertain", "uncertain"]);
});

Deno.test("Warnungen gehen nur an den festen Empfänger, je Anlass mit festem Schlüssel", async () => {
  const alerts = [
    { id: "1", dedupe_key: "run-failed:a", kind: "run_failed", run_id: "a", message: "m1", created_at: "2026-12-29T05:00:00Z" },
    { id: "2", dedupe_key: "no-verified:2026-12-29", kind: "no_verified_backup", run_id: null, message: "m2", created_at: "2026-12-29T05:00:00Z" },
    { id: "3", dedupe_key: "stalled:a:2026-12-29", kind: "stalled", run_id: "a", message: "m3", created_at: "2026-12-29T05:00:00Z" },
    { id: "4", dedupe_key: "restore-failed:a", kind: "restore_failed", run_id: "a", message: "m4", created_at: "2026-12-29T05:00:00Z" },
  ];
  const sent: Record<string, unknown>[] = [], results: Record<string, unknown>[] = [];
  const statuses: (number | null | "throw")[] = [200, 422, 503, "throw"];
  const out = await sendAlerts(
    (name, args) => { if (name === "backup_alert_claim") return Promise.resolve(alerts); results.push(args); return Promise.resolve(true); },
    (body) => { sent.push(body); const s = statuses[sent.length - 1]; if (s === "throw") throw new Error("timeout"); return Promise.resolve(s); },
  );
  assertEquals(out, { sent: 1, failed: 1, uncertain: 2 });
  assertEquals(results.map((r) => r.p_status), ["sent", "failed", "uncertain", "uncertain"]);
  assertEquals(new Set(sent.map((b) => b.recipientEmail)), new Set([ALERT_RECIPIENT]));
  assertEquals(ALERT_RECIPIENT, "rde@alix-lasers.com");
  assertEquals(sent.every((b) => !("cc" in b) && !("bcc" in b) && !("extraCc" in b)), true);
  assertEquals(alertMail(alerts[1]).idempotencyKey, "backup-alert-no-verified:2026-12-29");
  assertEquals(alertLabel("stalled"), "Hetzner-Sicherung steht still");
});
