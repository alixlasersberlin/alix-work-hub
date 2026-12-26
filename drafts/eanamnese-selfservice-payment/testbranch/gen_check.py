#!/usr/bin/env python3
# Erzeugt testbranch/sql/00_check_readonly.sql.txt: rein lesende Prüfabfragen für den Testbranch. Die Liste der benötigten Spalten und
# Funktionen stammt aus der lokal aufgebauten Grundlage (Aufruf nur aus testbranch/verify.sh).
import subprocess, sys
from pathlib import Path
psql, port, db = sys.argv[1:4]
q = lambda sql: [l for l in subprocess.run([psql, '-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-A', '-t', '-d', db, '-c', sql], capture_output=True, text=True, check=True).stdout.split('\n') if l]
cols = q("select table_name || '|' || column_name from information_schema.columns where table_schema = 'public' order by 1")
fns = q("select distinct proname from pg_proc where pronamespace = 'public'::regnamespace and proname not like 'ea\\_ss\\_%' order by 1")
ss = q("select count(distinct proname) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'ea\\_ss\\_%'")[0]
tables = sorted({c.split('|')[0] for c in cols})
vals = ',\n  '.join(', '.join(f"('{t}', '{c}')" for t, c in (x.split('|') for x in cols[i:i + 6])) for i in range(0, len(cols), 6))
fvals = ', '.join(f"('{f}')" for f in fns)
tlist = ', '.join(f"'{t}'" for t in tables)
Path(__file__).resolve().parent.joinpath('sql/00_check_readonly.sql.txt').write_text(f'''-- ============================================================================================
-- NUR TESTBRANCH uyxxbimnwujctqdjjneg – REIN LESENDE Prüfabfragen (kein Schreibzugriff, beliebig oft ausführbar).
-- ERZEUGTE DATEI (testbranch/gen_check.py). Jede Abfrage einzeln ausführen und das Ergebnis festhalten.
-- ============================================================================================

-- A) Umfang des Schemas public. Erwartung in einer frischen/leeren Testumgebung: 0 Tabellen oder nur die {len(tables)} Tabellen der Grundlage.
--    Deutlich mehr Tabellen = teilweise eingespielte Anwendungs-Migrationen (Status MIGRATIONS_FAILED) → Abschnitt „Weg B“ im Runbook.
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS public_tables,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS public_functions,
       (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace) AS public_triggers,
       (SELECT count(DISTINCT proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'ea\\_ss\\_%') AS ea_ss_functions;

-- B) Datenmenge (geschätzt). Erwartung: keine oder nur künstliche Testzeilen. Echte Kundendaten dürfen hier NIE liegen.
SELECT relname AS table_name, n_live_tup AS rows_estimated FROM pg_stat_user_tables WHERE schemaname = 'public' AND n_live_tup > 0 ORDER BY n_live_tup DESC LIMIT 25;

-- C) Erweiterungen, über die eine Datenbank selbstständig nach außen ruft oder zeitgesteuert arbeitet.
SELECT extname, extnamespace::regnamespace AS schema FROM pg_extension WHERE extname IN ('pg_cron', 'pg_net', 'http', 'supabase_vault', 'pgmq') ORDER BY 1;

-- D) NUR wenn C) pg_cron zeigt: Zeitpläne. Erwartung: 0 Zeilen. Jede Zeile ist ein Risiko (die Anwendungs-Migrationen enthalten Zeitpläne,
--    die Funktionen des ECHTEN Projekts aufrufen) → sofort Datei 01 ausführen.
-- SELECT jobid, jobname, schedule, active, left(command, 300) AS command FROM cron.job ORDER BY jobid;

-- E) Funktionen in public, die das echte Projekt nennen oder HTTP-Aufrufe absetzen. Erwartung: 0 Zeilen.
SELECT p.oid::regprocedure AS function, p.prosrc ~ 'xmrmkgfgpoundfwhnxfs' AS names_live_project, p.prosrc ~* '(net\\.http_|http_post|http_get|extensions\\.http)' AS makes_http_calls
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p')
   AND (p.prosrc ~ 'xmrmkgfgpoundfwhnxfs' OR p.prosrc ~* '(net\\.http_|http_post|http_get|extensions\\.http)') ORDER BY 1;

-- F) Auslöser auf den Tabellen, in die der Selfservice-Kanal schreibt. Erwartung nach Datei 02/03: nur die dort angelegten
--    (trg_customers_set_created_by, trg_00_tenant_document_lock, trg_gobd_invoice_guard, trg_guard_invoice_legal_number,
--     trg_collect_realtime_invoices, trg_collect_realtime_invoices_handover, trg_ea_ss_hold_guard, trg_ea_ss_block_dunning, trg_ea_ss_legacy_binding_guard).
SELECT c.relname AS table_name, t.tgname AS trigger_name, p.proname AS function FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
 WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
   AND c.relname IN ('customers', 'zoho_invoices', 'finance_transactions', 'finance_audit_trail', 'integration_logs', 'email_send_log', 'app_settings', 'number_ranges', 'invoice_number_ranges',
                     'finance_reminder_items', 'op_light_dunning_log', 'finance_sepa_run_items') ORDER BY 1, 2;

-- G) Benötigte Spalten, die fehlen. Erwartung nach Datei 02: 0 Zeilen. (Vor Datei 02 in einer leeren Umgebung: alle {len(cols)} Zeilen.)
SELECT r.table_name, r.column_name FROM (VALUES
  {vals}
) r(table_name, column_name)
 WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = r.table_name AND c.column_name = r.column_name) ORDER BY 1, 2;

-- H) Benötigte bestehende Funktionen, die fehlen. Erwartung nach Datei 02: 0 Zeilen.
SELECT r.name AS missing_function FROM (VALUES {fvals}) r(name)
 WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.name)
UNION ALL SELECT 'auth.' || r.name FROM (VALUES ('uid'), ('role')) r(name)
 WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'auth' AND p.proname = r.name) ORDER BY 1;

-- I) Tabellen in public, die NICHT zur Grundlage gehören (Reste teilweise eingespielter Migrationen). Erwartung: 0 Zeilen.
SELECT table_name AS not_part_of_baseline FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name NOT IN ({tlist}) ORDER BY 1 LIMIT 200;

-- J) Stand des Selfservice-Kanals. Erwartung nach Datei 03: {ss} Funktionen ea_ss_*, 3 Tarifartikel, Mandant DE; Schalter erst nach Datei 04.
SELECT (SELECT count(DISTINCT proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'ea\\_ss\\_%') AS ea_ss_functions,
       to_regclass('public.zoho_items') IS NOT NULL AS has_items, to_regclass('public.app_settings') IS NOT NULL AS has_settings;
''')
print(f'00_check_readonly.sql.txt: {len(cols)} Spalten, {len(fns)} Funktionen, {ss} ea_ss-Funktionen')
