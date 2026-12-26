#!/usr/bin/env bash
# NUR LOKAL: prüft das Testbranch-Paket gegen eine lokale Wegwerf-PostgreSQL, die sich wie eine leere Supabase-Datenbank verhält
# (Rollen und auth.uid()/auth.role() vorhanden, Schema public leer). Kein Netz nach außen, keine echte Datenbank.
#  1. Reihenfolge 02 → 03 → 04 → 05 → 06 → 99 läuft fehlerfrei, 02/03/04 auch ein zweites Mal (wiederholbar).
#  2. Dieselben Datenbanktests wie tests/pg/run.sh laufen gegen die so aufgebaute Grundlage (statt gegen die Schema-Nachbildung).
#  3. Erzeugt testbranch/sql/00_check_readonly.sql.txt neu (Liste der benötigten Spalten und Funktionen aus der Grundlage).
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${EA_SS_PG_PORT:-54329}"; DIR="${EA_SS_PG_DIR:-/tmp/ea-ss-pg}"
if [ -z "${EA_SS_PG_BIN:-}" ]; then EA_SS_PG_BIN="$(dirname "$(nix shell nixpkgs#postgresql_16 -c sh -c 'command -v initdb')")"; fi
B="$EA_SS_PG_BIN"; AS=""; [ "$(id -u)" = "0" ] && AS="setpriv --reuid=65534 --regid=65534 --clear-groups"
if ! "$B/pg_isready" -h 127.0.0.1 -p "$PORT" -q; then
  mkdir -p "$DIR"; [ "$(id -u)" = "0" ] && chown 65534 "$DIR"
  [ -d "$DIR/data" ] || $AS "$B/initdb" -D "$DIR/data" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null
  $AS "$B/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1 -c max_connections=200 -c fsync=off" -l "$DIR/pg.log" -w start >/dev/null
fi
P=("$B/psql" -h 127.0.0.1 -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
python3 testbranch/gen_sql.py >/dev/null
# „Leere Supabase-Datenbank“: nur die Objekte, die Supabase selbst mitbringt (Zeilen bis vor CREATE TYPE der Nachbildung).
sed -n "/^DO \$\$ BEGIN/,/^CREATE FUNCTION auth.role/p" tests/pg/fixture.sql.txt > /tmp/ea-ss-supabase-preamble.sql
fresh() { "${P[@]}" -c "drop database if exists $1 with (force)" -c "create database $1" 2>/dev/null; "${P[@]}" -d "$1" -f /tmp/ea-ss-supabase-preamble.sql >/dev/null; }
apply() { "${P[@]}" -d "$1" -f "testbranch/sql/$2" 2>&1 | grep -v 'NOTICE' || true; }

fresh ea_ss_tpl
for f in 02_baseline.sql.txt 03_selfservice.sql.txt 02_baseline.sql.txt 03_selfservice.sql.txt; do apply ea_ss_tpl "$f"; done
# Nachweis: nach Datei 02/03 haben anonyme und angemeldete Aufrufer kein einziges Tabellenrecht und jede Tabelle trägt Zeilenschutz.
"${P[@]}" -A -t -d ea_ss_tpl -c "select 'Tabellenrechte anon/authenticated nach 02+03: ' || (select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')) || ', Tabellen ohne Zeilenschutz: ' || (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity)"
# Nur für die Tests (wie im echten Projekt): angemeldete Admins lesen Protokoll und Einstellungen über die Richtlinien.
"${P[@]}" -d ea_ss_tpl -c "grant select, insert, update, delete on public.integration_logs to anon, authenticated; grant select, insert, update, delete on public.app_settings to authenticated"
python3 testbranch/gen_check.py "$B/psql" "$PORT" ea_ss_tpl
echo "== Datenbanktests gegen die Testbranch-Grundlage =="
EA_SS_PG_PORT="$PORT" deno test --node-modules-dir=none --allow-env --allow-read --allow-net=127.0.0.1:"$PORT" tests/pg/ 2>&1 | tail -3

echo "== Reihenfolge 00 → 99 auf frischer Datenbank =="
fresh ea_ss_tb
for f in 00_check_readonly.sql.txt 01_reset_public_testbranch.sql.txt 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt 05_test_operator.sql.txt; do
  "${P[@]}" -d ea_ss_tb -f "testbranch/sql/$f" >/tmp/ea-ss-tb-$f.out 2>&1 || { echo "FEHLER in $f"; tail -5 /tmp/ea-ss-tb-$f.out; exit 1; }
done
"${P[@]}" -A -t -d ea_ss_tb -f testbranch/sql/00_check_readonly.sql.txt > /tmp/ea-ss-tb-check.out 2>&1 || { echo "FEHLER in 00 (nach Aufbau)"; tail -5 /tmp/ea-ss-tb-check.out; exit 1; }
"${P[@]}" -A -t -d ea_ss_tb -f testbranch/sql/06_verify_readonly.sql.txt > /tmp/ea-ss-tb-verify.out 2>&1 || { echo "FEHLER in 06"; tail -5 /tmp/ea-ss-tb-verify.out; exit 1; }
cat /tmp/ea-ss-tb-verify.out
# Sperre gegen Live-Daten: mit mehr als 50 Kunden bricht jede Datei ab und ändert nichts.
"${P[@]}" -d ea_ss_tb -c "insert into public.customers (source_system, external_customer_id, company_name) select 'manual', 'GUARD-' || g, 'Guard (Test) ' || g from generate_series(1, 51) g" >/dev/null
for f in 01_reset_public_testbranch.sql.txt 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt 99_teardown.sql.txt; do
  if "${P[@]}" -d ea_ss_tb -f "testbranch/sql/$f" >/dev/null 2>/tmp/ea-ss-guard.err; then echo "FEHLER: $f lief trotz 51 Kunden"; exit 1; fi
  grep -q 'ABBRUCH' /tmp/ea-ss-guard.err || { echo "FEHLER: $f ohne ABBRUCH"; exit 1; }
done
echo "Sperre gegen Live-Daten: 6/6 Dateien brechen bei 51 Kunden ab"
"${P[@]}" -d ea_ss_tb -c "delete from public.customers where external_customer_id like 'GUARD-%'" >/dev/null
"${P[@]}" -d ea_ss_tb -f testbranch/sql/99_teardown.sql.txt >/dev/null 2>&1 || { echo "FEHLER in 99"; exit 1; }
"${P[@]}" -A -t -d ea_ss_tb -c "select 'nach Rückbau: Schalter=' || (select count(*) from app_settings where key in ('eanamnese_selfservice','ea_ss_testbranch'))"
"${P[@]}" -c "drop database ea_ss_tb with (force)" >/dev/null
echo "OK"
