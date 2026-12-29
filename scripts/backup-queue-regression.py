#!/usr/bin/env python3
"""Regressionsprüfung der Hetzner-Sicherungswarteschlange in einer isolierten Test-Datenbank.
Nur künstliche Daten; cron, pg_net, vault und storage sind Attrappen. Aufruf:
  PSQL="psql -h <socket> -p <port> -U postgres" python3 scripts/backup-queue-regression.py <stubs.sql> <migration.sql> [<weitere.sql> …]
"""
import os, subprocess, sys, json, concurrent.futures as cf
PSQL = os.environ["PSQL"].split()
FILES = sys.argv[1:]
DB = "bq_reg"
ok = fail = 0

def sh(db, sql, check=True):
    p = subprocess.run(PSQL + ["-d", db, "-AtXq", "-v", "ON_ERROR_STOP=1", "-c", sql], capture_output=True, text=True)
    if check and p.returncode: raise RuntimeError(p.stderr.strip() + "\nSQL: " + sql[:300])
    return p.stdout.strip() if p.returncode == 0 else "ERR:" + p.stderr.strip()
q = lambda sql, check=True: sh(DB, sql, check)
def j(sql): return json.loads(q(sql) or "null")
def t(name, cond, info=""):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print("FAIL", name, info)

sh("postgres", f"drop database if exists {DB}"); sh("postgres", f"create database {DB}")
for f in FILES:
    p = subprocess.run(PSQL + ["-d", DB, "-qX", "-v", "ON_ERROR_STOP=1", "-f", f], capture_output=True, text=True)
    if p.returncode: print(p.stderr); sys.exit(2)

q("""insert into backup_settings(key,value) values('hetzner_queue','{"function_url":"https://example.invalid/fn","max_attempts":3,"restore_object_sample":5}');
insert into storage.buckets values('backups'),('alpha'),('beta'),('empty');
insert into storage.objects(bucket_id,name,version,metadata) select 'backups','2026-'||lpad((1+g%12)::text,2,'0')||'-'||lpad((1+g%28)::text,2,'0')||'/backup-1/tables/part-'||g||'.ndjson','v'||g,jsonb_build_object('size',10) from generate_series(1,5000) g;
insert into storage.objects(bucket_id,name,version,metadata) select 'backups','external-media/objects/ab/'||md5(g::text),'v1',jsonb_build_object('size',11) from generate_series(1,930) g;
insert into storage.objects(bucket_id,name,version,metadata) values('backups','alixsmart-migration/a.json','v1','{"size":4}'),('backups','einzeln.txt','v1','{"size":2}'),('backups','zz/letzte.bin','v1','{"size":2}');
insert into storage.objects(bucket_id,name,version,metadata) select 'alpha','f/'||lpad(g::text,5,'0')||'.pdf','v'||g,jsonb_build_object('size',100+g) from generate_series(1,2500) g;
insert into storage.objects(bucket_id,name,version,metadata) values('beta','Ümlaut datei.png',null,'{"size":7,"eTag":"abc"}'),('beta','b.png','v1','{"size":8}'),('beta','c.png','v1','{"size":9}');
insert into storage.objects(bucket_id,name,version,metadata,archived_at) values('beta','old.png','v0','{"size":1}',now());
insert into storage.objects(bucket_id,name,version,metadata,is_delete_marker) values('beta','deleted.png','v9','{"size":1}',true);
create table public.t_simple(id uuid primary key default gen_random_uuid(), n int, body text);
insert into t_simple(n,body) select g, repeat('x',200) from generate_series(1,1234) g;
create table public.t_comp(a text, b int, payload jsonb, primary key(a,b));
insert into t_comp select 'k'||(g%7), g, jsonb_build_object('v',g,'nl',E'line1\\nline2') from generate_series(1,500) g;
create table public.t_nopk(x int, y text); insert into t_nopk select g,'y'||g from generate_series(1,300) g;
create table public.t_big(id int primary key, blob text); insert into t_big select g, repeat(md5(g::text),40000) from generate_series(1,6) g;
create table public.t_empty(id int primary key);
create schema hidden; create table hidden.secret(id int primary key);""")

# --- Rechte ---
t("anon darf nicht starten", q("set role anon; select public.backup_start_run()", False).startswith("ERR"))
t("angemeldete Nutzer dürfen nicht starten", q("set role authenticated; select public.backup_start_run()", False).startswith("ERR"))
t("angemeldete Nutzer dürfen keine Arbeit reservieren", q("set role authenticated; select public.backup_claim_work('x')", False).startswith("ERR"))
t("angemeldete Nutzer dürfen keine Tabelle auslesen", q("set role authenticated; select public.backup_dump_table_page('public','t_simple',null)", False).startswith("ERR"))
t("anon liest keine Läufe", q("set role anon; select count(*) from public.backup_runs", False).startswith("ERR"))
t("Nicht-Admin sieht keine Läufe", q("set role authenticated; select count(*) from public.backup_runs") == "0")
t("Nicht-Admin erhält keinen Gesundheitsstatus", q("set role authenticated; select public.backup_health() is null") == "t")
t("fremdes Schema wird nicht ausgelesen", q("select public.backup_dump_table_page('hidden','secret',null)", False).startswith("ERR"))

# --- Überwachung vor dem ersten Lauf ---
q("select public.backup_monitor(); select public.backup_monitor()")
t("ohne geprüfte Sicherung genau eine Meldung", q("select count(*) from backup_alerts where kind='no_verified_backup'") == "1")
t("Meldungsversand angestoßen", int(q("select count(*) from net.posts where body->>'action'='alerts'")) >= 1)
q("""update backup_settings set value = value || '{"function_url":"https://angreifer.invalid/x","schemas":["hidden"],"exclude_buckets":["alpha"],"workers":"8"}'::jsonb where key='hetzner_queue'""")
t("Dienstadresse lässt sich über Einstellungen nicht umleiten", q("select count(*) from net.posts where url not like 'https://xmrmkgfgpoundfwhnxfs.supabase.co/%'") == "0" and q("select public.backup_queue_config()->>'function_url'").startswith("https://xmrmkgfgpoundfwhnxfs.supabase.co/"))
t("Umfang lässt sich über Einstellungen nicht verkleinern", q("select (public.backup_queue_config()->'schemas')::text||(public.backup_queue_config()->'exclude_buckets')::text") == '["public"][]')
t("nur Zahlenwerte werden übernommen", q("select (public.backup_queue_config()->>'workers')||':'||(public.backup_queue_config()->>'max_attempts')") == "4:3")
t("Zugang steht nicht im Auftragstext", q("select count(*) from net.posts where body::text like '%synthetic-secret%'") == "0")
t("Admin sieht rote Warnung", q("set test.admin='1'; set role authenticated; select public.backup_health()->>'level'") == "critical")
al = j("select public.backup_alert_claim()")
t("Meldung wird einmal beansprucht", len(al) == 1 and j("select public.backup_alert_claim()") == [])
q(f"select public.backup_alert_result('{al[0]['id']}','uncertain'); select public.backup_monitor()")
t("unklarer Versand wird nicht wiederholt", j("select public.backup_alert_claim()") == [])

# --- Start, Inventur ---
legacy = "11111111-1111-1111-1111-111111111111"
q(f"insert into backups_metadata values('{legacy}','supabase_storage:backups','alt')")
r1 = j(f"select public.backup_start_run('test','{legacy}')"); run = r1["run_id"]
t("Lauf angelegt", r1["status"] == "inventory" and not r1["joined"])
t("zweiter Start schließt sich an", j("select public.backup_start_run('cron')")["run_id"] == run)
t("kein zweiter aktiver Lauf möglich", q("insert into backup_runs(target_prefix) values('x')", False).startswith("ERR"))
t("Taktgeber eingeschaltet", q("select count(*) from cron.job where jobname='backup-queue-worker'") == "1")
steps = 0
while q(f"select public.backup_inventory_step('{run}', 400)") != "t":
    steps += 1
    if steps > 100: break
t("Inventur läuft seitenweise", 10 <= steps <= 60, str(steps))
t("datierte Sicherungsordner nicht inventarisiert (keine Rekursion)", q("select count(*) from backup_run_items where source_schema='backups' and source_name ~ '^[0-9]{4}-'") == "0")
t("übrige Dateien im Sicherungs-Bucket inventarisiert", q("select count(*) from backup_run_items where source_schema='backups'") == "933")
t("alle Originale inventarisiert", q("select count(*) from backup_run_items where kind='object'") == "3436")
t("archivierte und gelöschte Fassungen ausgelassen", q("select count(*) from backup_run_items where source_name in ('old.png','deleted.png')") == "0")
t("alle Tabellen inventarisiert", q("select count(*) from backup_run_items where kind='table'") == q("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'"))
t("fremdes Schema nicht inventarisiert", q("select count(*) from backup_run_items where source_schema='hidden'") == "0")
t("Schema-Abschnitte inventarisiert", q("select count(*) from backup_run_items where kind='schema'") == "11")
t("Ziel je Fassung eindeutig", q("select count(distinct dest_key)=count(*) from backup_run_items") == "t")
t("Lauf wartet auf Kopie", q(f"select status from backup_runs where id='{run}'") == "copying")
t("Inventur wiederholbar ohne Doppel", q(f"select public.backup_inventory_step('{run}', 400)") == "t" and q("select count(*) from backup_run_items where kind='object'") == "3436")

# --- Tabellenseiten ---
def dump(table, rows=100, by=1 << 20):
    after, n, lines, pages = None, 0, [], 0
    while True:
        a = "null" if after is None else "'" + json.dumps(after).replace("'", "''") + "'::jsonb"
        p = j(f"select public.backup_dump_table_page('public','{table}',{a},{rows},{by})")
        pages += 1; n += p["rows"]; lines += [l for l in p["ndjson"].split("\n") if l]; after = p["next"]
        if p["done"] or pages > 500: break
    return n, lines, pages
n, lines, pages = dump("t_simple")
t("einfache Tabelle vollständig", n == 1234 and len({json.loads(l)["id"] for l in lines}) == 1234 and pages == 13, f"{n} {pages}")
n, lines, pages = dump("t_comp", 37)
t("zusammengesetzter Schlüssel vollständig ohne Doppel", n == 500 and len({(json.loads(l)["a"], json.loads(l)["b"]) for l in lines}) == 500)
t("Zeilenumbrüche bleiben in einer Zeile", all(json.loads(l)["payload"]["nl"] == "line1\nline2" for l in lines))
n, lines, pages = dump("t_nopk", 64)
t("Tabelle ohne Schlüssel vollständig", n == 300 and len({json.loads(l)["x"] for l in lines}) == 300)
n, lines, pages = dump("t_big", 5000, 2 << 20)
t("große Zeilen werden nach Bytes begrenzt", n == 6 and pages >= 3, f"{n} {pages}")
n, lines, pages = dump("t_empty")
t("leere Tabelle liefert Abschluss", n == 0 and pages == 1)
t("fehlende Tabelle wird gemeldet", j("select public.backup_dump_table_page('public','gibt_es_nicht',null)")["missing"] is True)
for sec in ["extensions","types","sequences","tables","constraints","indexes","views","functions","triggers","policies","grants"]:
    after, rows = None, 0
    for _ in range(200):
        a = "null" if after is None else "'" + json.dumps(after).replace("'", "''") + "'::jsonb"
        p = j(f"select public.backup_schema_page('{sec}',{a},7)"); rows += p["rows"]; after = p["next"]
        if p["done"]: break
    t(f"Schema-Abschnitt {sec}", p["done"] and (rows > 0 or sec in ("types","views","triggers","sequences")), str(rows))
t("Funktionsdefinitionen enthalten", "backup_dispatch" in q("select public.backup_schema_page('functions',null,2000)->>'ndjson'"))
t("unbekannter Abschnitt abgelehnt", q("select public.backup_schema_page('x',null,1)", False).startswith("ERR"))

# --- Leases: gleichzeitige Reservierung ---
def claim(i): return j(f"select public.backup_claim_work('w{i}')")
with cf.ThreadPoolExecutor(16) as ex: claims = list(ex.map(claim, range(16)))
ids = [it["id"] for c in claims if c["mode"] == "copy" for it in c["items"]]
t("16 gleichzeitige Reservierungen ohne Doppel", len(ids) == len(set(ids)) and len(ids) > 16, f"{len(ids)} {len(set(ids))}")
t("Reservierung je Arbeiter begrenzt", all(len(c.get("items", [])) <= 25 for c in claims))
t("fremder Arbeiter kann nicht abschließen", q(f"select public.backup_item_done({ids[-1]},'fremd',1,repeat('a',64),'readback')") == "lost")
q("update backup_run_items set lease_until = now() - interval '1 minute' where lease_owner='w3'")
c2 = claim(99); w3 = {it["id"] for c in claims[3:4] for it in c.get("items", [])}
t("abgelaufene Reservierung wird neu vergeben", bool(w3) and w3 <= {it["id"] for it in c2["items"]})
rel = int(q("select public.backup_release('w5')"))
t("Freigabe gibt Einträge zurück", rel == len(claims[5].get("items", [])) and q("select count(*) from backup_run_items where lease_owner='w5'") == "0")
for i in list(range(16)) + [99]: q(f"select public.backup_release('w{i}')")
t("keine Reservierung bleibt hängen", q("select count(*) from backup_run_items where status='leased'") == "0")

# --- Fehler, Wiederholung, endgültiger Fehler ---
c = claim("f"); it = c["items"][0]["id"]
q(f"select public.backup_item_fail({it},'wf','Test 1')")
v = q(f"select status||':'||attempts||':'||(next_attempt_at>now()) from backup_run_items where id={it}")
t("Fehler wird mit Wartezeit erneut eingereiht", v == "pending:1:true", v)
t("wartender Eintrag wird nicht sofort neu vergeben", it not in [x["id"] for x in claim("g").get("items", [])])
q("select public.backup_release('wf'); select public.backup_release('wg')")

# --- Alles abarbeiten (Arbeiter in SQL nachgestellt), ein Objekt ändert sich, eines verschwindet ---
q("update storage.objects set version='v-neu' where bucket_id='alpha' and name='f/00002.pdf'; delete from storage.objects where bucket_id='alpha' and name='f/00003.pdf'")
q("update backup_run_items set next_attempt_at=now()")
SHA = "ab" * 32
guard = 0; requeued = gone = 0
while True:
    guard += 1
    if guard > 5000: break
    c = claim("main")
    if c["mode"] != "copy": break
    for itm in c["items"]:
        if itm["kind"] == "object":
            res = q(f"select public.backup_item_done({itm['id']},'wmain',{itm['expected_size'] or 0},'{SHA}','readback')")
            requeued += res == "requeued"; gone += res == "gone"
        else:
            part = json.dumps({"part_no": 1, "key": itm["dest_key"] + "/part-000001.ndjson", "size": 10, "sha256": SHA, "rows": 3, "pk": ["id"]})
            q(f"select public.backup_item_part({itm['id']},'wmain','{part}'::jsonb,'[\"1\"]'::jsonb,true)")
    q("update backup_run_items set next_attempt_at=now() where status='pending'")
t("geänderte Quelle wird mit neuer Fassung neu eingereiht", requeued == 1 and q("select object_version||':'||status from backup_run_items where source_name='f/00002.pdf'") == "v-neu:verified", str(requeued))
t("gelöschte Quelle wird als entfallen geführt", gone == 1 and q("select status from backup_run_items where source_name='f/00003.pdf'") == "source_gone")
t("Lauf wartet auf Manifest", c["mode"] == "manifest" and q(f"select status from backup_runs where id='{run}'") == "manifest")
t("Manifest nur für einen Arbeiter", claim("other")["mode"] == "wait")
total = int(q(f"select count(*) from backup_run_items where run_id='{run}'"))
pages = 0; after = 0; entries = 0
while True:
    pg = j(f"select public.backup_manifest_page('{run}',{after},500)")
    if not pg: break
    entries += len(pg); after = pg[-1]["id"]; pages += 1
t("Manifestseiten nennen alle Einträge", entries == total and pages >= 5)
t("fremder Arbeiter kann nicht abschließen", j(f"select public.backup_finish_run('{run}','wother','k','{SHA}',1,{total})")["ok"] is False and q(f"select status from backup_runs where id='{run}'") == "manifest")
fin = j(f"select public.backup_finish_run('{run}','wmain','runs/x/manifest.json','{SHA}',123,{total})")
t("Abschluss bei 100 %", fin["ok"] is True and q(f"select status||':'||restore_status from backup_runs where id='{run}'") == "verified:pending")
t("Verlauf der Altsicherung bleibt unverändert", q(f"select storage_location||'|'||message from backups_metadata where id='{legacy}'") == "supabase_storage:backups|alt")
t("Altsicherung ist dem geprüften Lauf zugeordnet", q(f"select '{legacy}' = any(legacy_backup_ids) from backup_runs where id='{run}'") == "t")
q("select public.backup_monitor()")
t("Meldung ohne geprüfte Sicherung erledigt", q("select count(*) from backup_alerts where kind='no_verified_backup' and resolved_at is null") == "0")
t("erneuter Start schließt sich dem frischen Lauf an", j("select public.backup_start_run('cron')")["joined"] is True and q("select count(*) from backup_runs") == "1")

# --- Wiederherstellungstest ---
t("Stichprobe für Inhaltsprüfung gewählt", q(f"select count(*) from backup_run_items where run_id='{run}' and kind='object' and restore_mode='full'") == "5")
t("Tabellen immer vollständig geprüft", q(f"select count(*) from backup_run_items where run_id='{run}' and kind<>'object' and restore_mode<>'full'") == "0")
c = claim("r1")
t("Wiederherstellungstest startet nach Abschluss", c["mode"] == "restore" and c["run"]["manifest_checked"] is False)
q(f"select public.backup_restore_manifest('{run}', true, '{{\"entries\": {total}}}'::jsonb)")
guard = 0
while c["mode"] == "restore" and guard < 5000:
    guard += 1
    for itm in c["items"]:
        d = json.dumps({"rows": 3, "parts": 1, "bytes": 10}) if itm["kind"] != "object" else json.dumps({"bytes": 5})
        q(f"select public.backup_restore_result({itm['id']},'wr1',true,'{d}'::jsonb)")
    c = claim("r1")
rep = j(f"select restore_report from backup_runs where id='{run}'")
t("Wiederherstellungstest bestanden mit Protokoll", q(f"select restore_status from backup_runs where id='{run}'") == "passed" and rep["result"] == "bestanden" and rep["entries_failed"] == 0 and rep["objects_content_checked"] == 5, json.dumps(rep)[:300])
t("Protokoll zählt Tabellenzeilen", rep["table_rows_expected"] == rep["table_rows_restored"] and rep["tables"] > 0)
q("select public.backup_dispatch()")
t("Taktgeber schaltet sich ohne Arbeit ab", q("select count(*) from cron.job where jobname='backup-queue-worker'") == "0")
t("Gesundheit grün nach geprüftem Lauf", q("set test.admin='1'; set role authenticated; select public.backup_health()->>'level'") == "ok")

# --- Zweiter Lauf: Wiederverwendung, endgültiger Fehler, Stillstand ---
r2 = j("select public.backup_start_run('test2', null, true)"); run2 = r2["run_id"]
t("erzwungener neuer Lauf", r2["joined"] is False and run2 != run)
q("delete from net.posts"); d = j("select public.backup_dispatch()")
t("Taktgeber erledigt Inventur und stößt begrenzt Arbeiter an", d["status"] == "copying" and d["workers"] == 4 and q("select count(*) from net.posts where body->>'action'='work'") == "4")
v = q(f"select count(*) from backup_run_items where run_id='{run2}' and reuse_sha256 is not null")
t("unveränderte Originale als wiederverwendbar erkannt", v == "3435", v)
t("gleiches Ziel für unveränderte Fassung", q(f"select count(*) from backup_run_items a join backup_run_items b on b.run_id='{run}' and b.kind='object' and b.source_schema=a.source_schema and b.source_name=a.source_name and b.dest_key=a.dest_key where a.run_id='{run2}' and a.kind='object'") == "3435")
t("Tabellen je Lauf in eigenem Ordner", q(f"select count(*) from backup_run_items where run_id='{run2}' and kind='table' and dest_key not like '{r2['target_prefix']}%'") == "0")
c = claim("x"); bad = c["items"][0]["id"]
for k in range(3):
    q(f"update backup_run_items set status='leased', lease_owner='wx', next_attempt_at=now() where id={bad}")
    q(f"select public.backup_item_fail({bad},'wx','Ziel nicht erreichbar')")
t("nach drei Versuchen endgültig fehlgeschlagen", q(f"select status from backup_run_items where id={bad}") == "failed")
q("select public.backup_release('wx')")
q(f"update backup_run_items set status='verified', sha256='{SHA}', size_bytes=1, part_count=case when kind='object' then 0 else 1 end where run_id='{run2}' and status<>'failed'")
t("Lauf mit Fehlern wird nicht als Erfolg gemeldet", claim("y")["mode"] == "idle" and q(f"select status from backup_runs where id='{run2}'") == "failed")
t("Fehlermeldung genau einmal", q(f"select count(*) from backup_alerts where dedupe_key='run-failed:{run2}'") == "1")
q("select public.backup_monitor(); select public.backup_monitor()")
t("Fehlermeldung bleibt einzeln", q("select count(*) from backup_alerts where kind='run_failed'") == "1")
t("Warnung wieder rot", q("set test.admin='1'; set role authenticated; select public.backup_health()->>'level'") == "critical")
r3 = j("select public.backup_start_run('test3', null, true)"); run3 = r3["run_id"]
q(f"select public.backup_dispatch(); update backup_runs set last_progress_at = now() - interval '45 minutes' where id='{run3}'; select public.backup_monitor(); select public.backup_monitor()")
t("Stillstand genau einmal gemeldet", q("select count(*) from backup_alerts where kind='stalled'") == "1")
q("delete from cron.job; select public.backup_monitor()")
t("Überwachung schaltet Taktgeber wieder ein", q("select count(*) from cron.job where jobname='backup-queue-worker'") == "1")
t("Abbruch löscht nichts", q(f"select public.backup_cancel_run('{run3}','Test')") == "t" and int(q(f"select count(*) from backup_run_items where run_id='{run3}'")) > 0)
# Abschlussprüfung lehnt unvollständige Nachweise ab
r4 = j("select public.backup_start_run('test4', null, true)"); run4 = r4["run_id"]; q("select public.backup_dispatch()")
q(f"update backup_run_items set status='verified', sha256='{SHA}', size_bytes=1, part_count=0 where run_id='{run4}'")
c = claim("z")
t("Abschluss ohne Teilnachweise abgelehnt", c["mode"] == "manifest" and j(f"select public.backup_finish_run('{run4}','wz','k','{SHA}',1,(select count(*)::int from backup_run_items where run_id='{run4}'))")["ok"] is False and q(f"select status from backup_runs where id='{run4}'") == "failed")
# Wiederherstellungstest schlägt fehl -> Meldung
q(f"update backup_runs set restore_status='pending', restore_report=null, verified_at=now() where id='{run}'; update backup_run_items set restore_status='pending' where run_id='{run}' and status='verified'")
q(f"select public.backup_restore_manifest('{run}', true, '{{}}'::jsonb)")
c = claim("r2"); first = True
while c["mode"] == "restore":
    for itm in c["items"]:
        okv = "false" if first else "true"; first = False
        q(f"select public.backup_restore_result({itm['id']},'wr2',{okv},'{{\"error\":\"Prüfsumme weicht ab\"}}'::jsonb)")
    c = claim("r2")
t("abweichender Inhalt lässt den Test durchfallen", q(f"select restore_status from backup_runs where id='{run}'") == "failed" and len(j(f"select restore_report->'failures' from backup_runs where id='{run}'")) == 1)
t("durchgefallener Test wird gemeldet", q(f"select count(*) from backup_alerts where dedupe_key='restore-failed:{run}'") == "1")
t("keine Sicherungsdaten gelöscht", q("select count(*) from backup_runs") == "4")
t("Produktivtabellen unverändert", q("select (select count(*) from t_simple)||':'||(select count(*) from t_comp)||':'||(select count(*) from storage.objects where bucket_id='backups')") == "1234:500:5933")

print(f"{ok} bestanden, {fail} fehlgeschlagen")
sh("postgres", f"drop database if exists {DB}")
sys.exit(1 if fail else 0)
