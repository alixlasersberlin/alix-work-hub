// Durchgängige Prüfung mit künstlichen Daten: echter Arbeiter und Wiederherstellungstest gegen die echten
// Datenbankfunktionen in einer isolierten Test-Datenbank; Sicherungsziel und Quelle sind Attrappen im Speicher.
// Start: BACKUP_TEST_PSQL="psql -h … -p … -U postgres" BACKUP_TEST_SQL="<stubs.sql>,<migration.sql>" deno test --allow-all
import { assert, assertEquals } from "jsr:@std/assert@1";
import { runWorker, type Deps, type SourceObject } from "./worker.ts";
import type { S3Store } from "./s3.ts";
import { sha256Hex } from "./rules.ts";

const PSQL = (Deno.env.get("BACKUP_TEST_PSQL") ?? "").split(" ").filter(Boolean);
const FILES = (Deno.env.get("BACKUP_TEST_SQL") ?? "").split(",").filter(Boolean);
const enabled = PSQL.length > 0 && FILES.length >= 2;
let dbSeq = 0;

async function psql(db: string, args: string[]): Promise<string> {
  const out = await new Deno.Command(PSQL[0], { args: [...PSQL.slice(1), "-d", db, "-AtXq", "-v", "ON_ERROR_STOP=1", ...args], stdout: "piped", stderr: "piped" }).output();
  if (!out.success) throw new Error(new TextDecoder().decode(out.stderr).trim());
  return new TextDecoder().decode(out.stdout).trim();
}
const lit = (v: unknown): string =>
  v === null || v === undefined ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v)
    : typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;

class FakeS3 implements S3Store {
  objects = new Map<string, { bytes: Uint8Array; sha: string }>();
  puts: string[] = []; gets = 0; frozen = false;
  corruptOnce = new Set<string>(); corruptAlways = new Set<string>();
  head(key: string) { const o = this.objects.get(key); return Promise.resolve(o ? { size: o.bytes.byteLength, sha256: o.sha } : null); }
  get(key: string) { this.gets++; const o = this.objects.get(key); if (!o) throw new Error("Sicherungsziel GET: HTTP 404"); return Promise.resolve(o.bytes.slice()); }
  put(key: string, bytes: Uint8Array, _t: string, sha: string) {
    if (this.frozen) throw new Error("Schreiben ins Ziel ist in dieser Phase verboten");
    this.puts.push(key);
    let stored = bytes.slice();
    if (this.corruptAlways.has(key) || this.corruptOnce.delete(key)) { stored = new Uint8Array(bytes.byteLength + 1); stored.set(bytes); }
    this.objects.set(key, { bytes: stored, sha });
    return Promise.resolve();
  }
}

async function env(settings: Record<string, unknown> = {}) {
  const db = `bq_e2e_${Deno.pid}_${++dbSeq}`;
  await psql("postgres", ["-c", `drop database if exists ${db}`, "-c", `create database ${db}`]);
  for (const f of FILES) await psql(db, ["-f", f]);
  const cfg = { function_url: "https://example.invalid/fn", page_rows: 40, max_items: 10, max_attempts: 2, restore_object_sample: 4, ...settings };
  const sql = (q: string) => psql(db, ["-c", q]);
  await sql(`insert into backup_settings(key,value) values('hetzner_queue', ${lit(cfg)});
    insert into storage.buckets values('backups'),('docs'),('media');
    insert into storage.objects(bucket_id,name,version,metadata) select 'backups','2026-12-'||lpad((1+g%28)::text,2,'0')||'/backup-1/part-'||g,'v',jsonb_build_object('size',3) from generate_series(1,300) g;
    insert into storage.objects(bucket_id,name,version,metadata) select 'backups',n,'v1',jsonb_build_object('size',octet_length('backups|'||n||'|inhalt')) from (select 'external-media/objects/ab/'||g n from generate_series(1,5) g) x;
    insert into storage.objects(bucket_id,name,version,metadata) select 'docs',n,'v'||g,jsonb_build_object('size',octet_length('docs|'||n||'|inhalt')) from (select g, 'kunde '||g||'/Rechnung #'||g||'.pdf' n from generate_series(1,60) g) x;
    insert into storage.objects(bucket_id,name,version,metadata) select 'media',n,'v1',jsonb_build_object('size',octet_length('media|'||n||'|inhalt')) from (select 'bild-'||g||'.png' n from generate_series(1,25) g) x;
    create table public.orders(id uuid primary key default gen_random_uuid(), n int, note text);
    insert into orders(n,note) select g, 'Auftrag '||g||E'\\nZeile 2' from generate_series(1,333) g;
    create table public.lines(order_no int, pos int, amount numeric, primary key(order_no,pos));
    insert into lines select g/5, g%5, g*1.5 from generate_series(1,200) g;
    create table public.logs(msg text); insert into logs select 'm'||g from generate_series(1,90) g;
    create table public.empty_t(id int primary key);`);
  const s3 = new FakeS3();
  const reads: string[] = [];
  const blocked = { source: false };
  const calls: string[] = [];
  const content = (bucket: string, name: string) => new TextEncoder().encode(`${bucket}|${name}|inhalt`);
  const source = async (bucket: string, name: string): Promise<SourceObject | null> => {
    if (blocked.source) throw new Error("Lesen der Produktivdateien ist in dieser Phase verboten");
    reads.push(`${bucket}/${name}`);
    const n = await sql(`select count(*) from storage.objects where bucket_id=${lit(bucket)} and name=${lit(name)} and archived_at is null`);
    return n === "0" ? null : { bytes: content(bucket, name), contentType: "application/octet-stream" };
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push(name);
    const out = await sql(`select public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")})`);
    if (out === "") return null;
    if (out === "t") return true;
    if (out === "f") return false;
    try { return JSON.parse(out); } catch { return out; }
  };
  let n = 0;
  const worker = (over: Partial<Deps> = {}) => runWorker({ rpc, s3, source, owner: `t-${++n}`, now: () => Date.now(), budgetMs: 20_000, ...over });
  const start = async (force = true) => JSON.parse(await sql(`select public.backup_start_run('test', null, ${force})`)).run_id as string;
  const tick = () => sql("select public.backup_dispatch()");
  const drain = async (parallel = 3, max = 200) => {
    for (let i = 0; i < max; i++) {
      await sql("update backup_run_items set next_attempt_at = now() where status = 'pending'");
      const res = await Promise.all(Array.from({ length: parallel }, () => worker()));
      if (res.every((r) => r.mode === "idle" || (r.mode === "wait" && r.verified + r.failed + r.paused === 0))) return res;
    }
    throw new Error("Warteschlange leert sich nicht");
  };
  const drop = () => psql("postgres", ["-c", `drop database if exists ${db}`]);
  return { sql, s3, reads, blocked, calls, worker, start, tick, drain, drop, content };
}

const t = (name: string, fn: () => Promise<void>) => Deno.test({ name, ignore: !enabled, fn });

t("vollständiger Lauf: Inventur, Kopie, Rücklesen, Manifest, Wiederherstellungstest", async () => {
  const e = await env();
  try {
    const run = await e.start(); await e.tick();
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "copying");
    await e.drain(4);
    assertEquals(await e.sql(`select status||':'||restore_status from backup_runs where id='${run}'`), "verified:passed");
    assertEquals(await e.sql(`select count(*) from backup_run_items where run_id='${run}' and status<>'verified'`), "0");
    assertEquals(e.reads.some((r) => r.startsWith("backups/2026-")), false);
    assertEquals(e.reads.filter((r) => r.startsWith("backups/external-media/")).length, 5);
    assertEquals(new Set(e.reads).size, 90);
    for (const [bucket, name] of [["docs", "kunde 7/Rechnung #7.pdf"], ["media", "bild-3.png"]]) {
      const key = await e.sql(`select dest_key from backup_run_items where source_schema='${bucket}' and source_name='${name}'`);
      assertEquals(await sha256Hex(e.s3.objects.get(key)!.bytes), await sha256Hex(e.content(bucket, name)));
    }
    const prefix = await e.sql(`select target_prefix from backup_runs where id='${run}'`);
    const manifest = JSON.parse(new TextDecoder().decode(e.s3.objects.get(`${prefix}manifest.json`)!.bytes));
    assertEquals(manifest.totals.entries, Number(await e.sql(`select count(*) from backup_run_items where run_id='${run}'`)));
    assertEquals(manifest.totals.objects, 90);
    assertEquals(await e.sql(`select manifest_sha256 from backup_runs where id='${run}'`), await sha256Hex(e.s3.objects.get(`${prefix}manifest.json`)!.bytes));
    assertEquals(await e.sql(`select row_count||':'||part_count from backup_run_items where run_id='${run}' and source_name='orders'`), "333:9");
    assertEquals(await e.sql(`select row_count from backup_run_items where run_id='${run}' and source_name='lines'`), "200");
    assertEquals(await e.sql(`select row_count from backup_run_items where run_id='${run}' and source_name='logs'`), "90");
    assertEquals(await e.sql(`select row_count||':'||part_count from backup_run_items where run_id='${run}' and source_name='empty_t'`), "0:1");
    const orderRows = [...e.s3.objects.entries()].filter(([k]) => k.startsWith(`${prefix}db/public/orders/`)).flatMap(([, o]) => new TextDecoder().decode(o.bytes).split("\n").filter(Boolean)).map((l) => JSON.parse(l));
    assertEquals(new Set(orderRows.map((r) => r.id)).size, 333);
    assertEquals(orderRows.every((r) => r.note.includes("\nZeile 2")), true);
    const report = JSON.parse(await e.sql(`select restore_report from backup_runs where id='${run}'`));
    assertEquals(report.result, "bestanden");
    assertEquals(report.table_rows_restored, report.table_rows_expected);
    assertEquals(report.objects_content_checked, 4);
    assertEquals(report.objects_presence_checked, 86);
    assertEquals(report.manifest.ok, true);
    assertEquals(await e.sql("select count(*) from backup_run_items where status='leased' or restore_status='leased'"), "0");
    await e.tick();
    assertEquals(await e.sql("select count(*) from cron.job"), "0");
    assertEquals(await e.sql("select count(*) from backup_alerts where resolved_at is null"), "0");
  } finally { await e.drop(); }
});

t("Wiederherstellungstest schreibt nichts ins Ziel und liest keine Produktivdateien", async () => {
  const e = await env();
  try {
    const run = await e.start(); await e.tick();
    for (let i = 0; i < 100 && await e.sql(`select status from backup_runs where id='${run}'`) !== "verified"; i++) {
      await e.worker({ budgetMs: 3_000 });
      if (await e.sql(`select status from backup_runs where id='${run}'`) === "verified") break;
    }
    // Ab hier läuft nur noch der Wiederherstellungstest (ein Arbeiter kann ihn im selben Aufruf begonnen haben).
    await e.sql(`update backup_run_items set restore_status='pending', restore_detail=null where run_id='${run}' and status='verified'; update backup_runs set restore_status='pending', restore_report=null where id='${run}'`);
    e.s3.frozen = true; e.blocked.source = true; e.calls.length = 0;
    const live = await e.sql("select (select count(*) from orders)||':'||(select count(*) from storage.objects)||':'||(select count(*) from backup_run_parts)");
    await e.drain(2);
    assertEquals(await e.sql(`select restore_status from backup_runs where id='${run}'`), "passed");
    assertEquals([...new Set(e.calls)].sort(), ["backup_claim_work", "backup_release", "backup_restore_manifest", "backup_restore_progress", "backup_restore_result"].filter((c) => e.calls.includes(c)).sort());
    assertEquals(await e.sql("select (select count(*) from orders)||':'||(select count(*) from storage.objects)||':'||(select count(*) from backup_run_parts)"), live);
    assertEquals(await e.sql("select count(*) from net.posts where body->>'action'='alerts'"), await e.sql("select count(*) from net.posts where body->>'action'='alerts' and at < (select restore_started_at from backup_runs limit 1)"));
  } finally { await e.drop(); }
});

t("Wiederherstellungstest erkennt veränderten Tabelleninhalt und fehlende Datei", async () => {
  const e = await env({ restore_object_sample: 0 });
  try {
    const run = await e.start(); await e.tick(); await e.drain(3);
    assertEquals(await e.sql(`select restore_status from backup_runs where id='${run}'`), "passed");
    const part = await e.sql(`select p.dest_key from backup_run_parts p join backup_run_items i on i.id=p.item_id where i.source_name='lines' and p.part_no=2`);
    const o = e.s3.objects.get(part)!;
    const text = new TextDecoder().decode(o.bytes).replace('"amount": 1', '"amount": 9');
    const changed = new TextEncoder().encode(text.split("\n").slice(1).join("\n"));
    e.s3.objects.set(part, { bytes: changed, sha: o.sha });
    const gone = await e.sql("select dest_key from backup_run_items where source_name='bild-9.png'");
    e.s3.objects.delete(gone);
    await e.sql(`update backup_run_items set restore_status='pending', restore_detail=null where run_id='${run}' and status='verified'; update backup_runs set restore_status='pending', restore_report=null where id='${run}'`);
    e.s3.frozen = true;
    await e.drain(2);
    assertEquals(await e.sql(`select restore_status from backup_runs where id='${run}'`), "failed");
    const failures = JSON.parse(await e.sql(`select restore_report->'failures' from backup_runs where id='${run}'`));
    assertEquals(failures.map((f: { error: string }) => f.error).sort(), ["Datei fehlt im Sicherungsziel", "Teil 2 weicht von der Prüfsumme ab"]);
    assertEquals(await e.sql(`select count(*) from backup_alerts where dedupe_key='restore-failed:${run}'`), "1");
  } finally { await e.drop(); }
});

t("beschädigter Upload wird erkannt: einmal ersetzt, bei Dauerfehler kein Erfolg", async () => {
  const e = await env();
  try {
    const run = await e.start(); await e.tick();
    const once = await e.sql("select dest_key from backup_run_items where source_name='bild-1.png'");
    const always = await e.sql("select dest_key from backup_run_items where source_name='bild-2.png'");
    e.s3.corruptOnce.add(once); e.s3.corruptAlways.add(always);
    await e.drain(3);
    assertEquals(await e.sql("select status from backup_run_items where source_name='bild-1.png'"), "verified");
    assertEquals(e.s3.puts.filter((k) => k === once).length, 2);
    assertEquals(await e.sql("select status from backup_run_items where source_name='bild-2.png'"), "failed");
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "failed");
    assertEquals(await e.sql("select count(*) from backup_runs where verified_at is not null"), "0");
    assertEquals(await e.sql(`select count(*) from backup_alerts where dedupe_key='run-failed:${run}'`), "1");
    assert(!e.s3.objects.has(`${await e.sql(`select target_prefix from backup_runs where id='${run}'`)}manifest.json`));
  } finally { await e.drop(); }
});

t("vorhandene Fassung im Ziel wird nie überschrieben; gelöschte Quelle zählt als entfallen", async () => {
  const e = await env();
  try {
    const run = await e.start(); await e.tick();
    const taken = await e.sql("select dest_key from backup_run_items where source_name='bild-4.png'");
    const foreign = new TextEncoder().encode("fremder Inhalt");
    e.s3.objects.set(taken, { bytes: foreign, sha: await sha256Hex(foreign) });
    await e.sql("delete from storage.objects where name='bild-5.png'");
    await e.drain(3);
    assertEquals(new TextDecoder().decode(e.s3.objects.get(taken)!.bytes), "fremder Inhalt");
    assertEquals(e.s3.puts.includes(taken), false);
    assertEquals(await e.sql("select status||':'||attempts from backup_run_items where source_name='bild-4.png'"), "failed:1");
    assertEquals(await e.sql("select status from backup_run_items where source_name='bild-5.png'"), "source_gone");
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "failed");
  } finally { await e.drop(); }
});

t("zweiter Lauf: unveränderte Originale ohne erneute Übertragung, geänderte als neue Fassung", async () => {
  const e = await env();
  try {
    await e.start(); await e.tick(); await e.drain(3);
    const old = await e.sql("select dest_key from backup_run_items where source_name='bild-6.png'");
    await e.sql("update storage.objects set version='v2' where name='bild-6.png'");
    const before = e.s3.puts.length; e.reads.length = 0;
    const run2 = await e.start(); await e.tick(); await e.drain(3);
    assertEquals(await e.sql(`select status||':'||restore_status from backup_runs where id='${run2}'`), "verified:passed");
    assertEquals(e.reads, ["media/bild-6.png"]);
    const fresh = e.s3.puts.slice(before).filter((k) => k.startsWith("originals/"));
    assertEquals(fresh.length, 1);
    assert(fresh[0] !== old && e.s3.objects.has(old) && e.s3.objects.has(fresh[0]));
    assertEquals(await e.sql(`select count(*) from backup_run_items where run_id='${run2}' and kind='object' and verify_mode='head-reuse'`), "89");
    assertEquals(await e.sql("select count(distinct target_prefix) from backup_runs"), "2");
  } finally { await e.drop(); }
});

t("Zeitbudget: Arbeiter hört auf, gibt Reservierungen zurück und setzt später fort", async () => {
  const e = await env({ page_rows: 10 });
  try {
    const run = await e.start(); await e.tick();
    let clock = 0;
    const s = await e.worker({ now: () => (clock += 400), budgetMs: 2_000 });
    assert(s.rounds <= 2 && s.verified < 20, JSON.stringify(s));
    assertEquals(await e.sql("select count(*) from backup_run_items where status='leased'"), "0");
    assertEquals(await e.sql("select count(*) from backup_runs where lease_owner is not null"), "0");
    await e.drain(3);
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "verified");
    assertEquals(await e.sql(`select row_count from backup_run_items where run_id='${run}' and source_name='orders'`), "333");
  } finally { await e.drop(); }
});

t("Ausfall des Ziels: nichts wird als Erfolg gemeldet, Einträge bleiben für später", async () => {
  const e = await env({ max_attempts: 50 });
  try {
    const run = await e.start(); await e.tick();
    const broken: S3Store = { head: () => Promise.reject(new Error("Sicherungsziel HEAD: HTTP 503")), get: () => Promise.reject(new Error("x")), put: () => Promise.reject(new Error("Sicherungsziel PUT: HTTP 503")) };
    const s = await e.worker({ s3: broken });
    assert(s.verified === 0 && s.failed > 0);
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "copying");
    assertEquals(await e.sql("select count(*) from backup_run_items where status='verified'"), "0");
    assertEquals(await e.sql("select count(*) > 0 from backup_run_items where status='pending' and attempts=1 and next_attempt_at > now()"), "t");
    await e.drain(3);
    assertEquals(await e.sql(`select status from backup_runs where id='${run}'`), "verified");
  } finally { await e.drop(); }
});
