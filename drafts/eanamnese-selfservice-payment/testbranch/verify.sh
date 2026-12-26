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
BASE="$(sed -n "s/^BASE = '\(.*\)'$/\1/p" testbranch/gen_delta.py)"
python3 testbranch/gen_sql.py >/dev/null
python3 testbranch/gen_delta.py >/dev/null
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
for f in 00_check_readonly.sql.txt 01_reset_public_testbranch.sql.txt 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt 05_test_operator.sql.txt 07_mm_issuer_delta.sql.txt 08_mm_testtenant.sql.txt 07_mm_issuer_delta.sql.txt 08_mm_testtenant.sql.txt 04_switch_on_testbranch.sql.txt; do
  "${P[@]}" -d ea_ss_tb -f "testbranch/sql/$f" >/tmp/ea-ss-tb-$f.out 2>&1 || { echo "FEHLER in $f"; tail -5 /tmp/ea-ss-tb-$f.out; exit 1; }
done
"${P[@]}" -A -t -d ea_ss_tb -f testbranch/sql/00_check_readonly.sql.txt > /tmp/ea-ss-tb-check.out 2>&1 || { echo "FEHLER in 00 (nach Aufbau)"; tail -5 /tmp/ea-ss-tb-check.out; exit 1; }
"${P[@]}" -A -t -d ea_ss_tb -f testbranch/sql/06_verify_readonly.sql.txt > /tmp/ea-ss-tb-verify.out 2>&1 || { echo "FEHLER in 06"; tail -5 /tmp/ea-ss-tb-verify.out; exit 1; }
cat /tmp/ea-ss-tb-verify.out
"${P[@]}" -A -t -d ea_ss_tb -f testbranch/sql/09_mm_verify_readonly.sql.txt > /tmp/ea-ss-tb-verify-mm.out 2>&1 || { echo "FEHLER in 09"; tail -5 /tmp/ea-ss-tb-verify-mm.out; exit 1; }
"${P[@]}" -A -t -d ea_ss_tb -c "select 'Aussteller MM nach 07+08 (auch nach erneuter Datei 04): configured=' || (public.ea_ss_issuer('MM', false)->>'configured') || ', Präfix=' || (public.ea_ss_issuer('MM', false)->>'number_prefix') || ', Mandanten MM=' || (select count(*) from tenants where code = 'MM')"
FN_SIG="select md5(string_agg(p.oid::regprocedure::text || '|' || md5(p.prosrc) || '|' || p.prosecdef || '|' || coalesce(p.proacl::text, ''), ',' order by p.oid::regprocedure::text)) || ' (' || count(*) || ' Funktionen)' from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'ea\\_ss\\_%'"
NEW_SIG="$("${P[@]}" -A -t -d ea_ss_tb -c "$FN_SIG")"

echo "== Nachtrag 07/08 auf dem bereits aufgebauten Stand ${BASE:0:9} (kein Reset) =="
mkdir -p /tmp/ea-ss-old; for f in 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt; do git show "$BASE:drafts/eanamnese-selfservice-payment/testbranch/sql/$f" > "/tmp/ea-ss-old/$f"; done
fresh ea_ss_old
for f in 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt; do "${P[@]}" -d ea_ss_old -f "/tmp/ea-ss-old/$f" >/dev/null 2>&1 || { echo "FEHLER im alten Stand: $f"; exit 1; }; done
# Künstlicher Bestandsvertrag über die ALTEN Funktionen (Stand vor dem Nachtrag): Kunde, Vertrag, bezahlte erste Rechnung.
"${P[@]}" -A -t -d ea_ss_old >/tmp/ea-ss-old-seed.out 2>&1 <<'SQL' || { echo "FEHLER: Bestandsvertrag im alten Stand"; tail -5 /tmp/ea-ss-old-seed.out; exit 1; }
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.ea_ss_resolve_customer('evt-old-pre', 'studio-old', '{"company_name":"Bestand Studio (Test) GmbH","street":"Altweg 1","postal_code":"00077","city":"Teststadt","country":"DE","vat_id":null,"invoice_email":"rechnung@bestand.example","alixwork_customer_number":null,"company_verified":true}'::jsonb, '{"email":"verified","company":"verified"}'::jsonb, false);
select public.ea_ss_accept('evt-old-contract', repeat('a', 64), jsonb_build_object('order_id', 'old-1', 'studio_id', 'studio-old', 'tariff_code', 'booking', 'checkout_mode', 'direct', 'contract_start', '2026-12-26',
  'first_paid_day', '2026-12-26', 'min_term_end', '2027-12-26', 'cancel_by', '2027-09-25', 'documents', jsonb_build_object('terms_version', 'EA-B2B-2026-12-26-V1.0', 'payment_authorization_version', 'EA-KARTE-2026-12-26-V1.0', 'accepted_at', '2026-12-26T10:00:00Z'),
  'billing_party', jsonb_build_object('company_name', 'Bestand Studio (Test) GmbH', 'street', 'Altweg 1', 'postal_code', '00077', 'city', 'Teststadt', 'country', 'DE', 'vat_id', null, 'invoice_email', 'rechnung@bestand.example',
    'alixwork_customer_number', (select payload->>'customer_number' from public.integration_logs where source = 'eanamnese:selfservice' and event = 'customer_link' and external_id = 'studio-old'), 'company_verified', true)),
  '{"payment_intent_id":"pi_test_old_0001","amount_minor":2255,"occurred_at":"2026-12-26T10:00:00Z"}'::jsonb, '{}'::jsonb, false);
select public.ea_ss_issue('old-1', '2026-12-26', '2026-12-26', 2255, false);
SQL
SNAP="select md5(coalesce((select string_agg(c::text, '|' order by c.id) from customers c), '') || coalesce((select string_agg(i::text, '|' order by i.id) from zoho_invoices i), '') || coalesce((select string_agg(t::text, '|' order by t.id) from finance_transactions t), '') || coalesce((select string_agg(l.id::text || l.payload::text || l.status, '|' order by l.id) from integration_logs l where source = 'eanamnese:selfservice' and event <> 'nonce'), '') || coalesce((select string_agg(r::text, '|' order by r.period) from invoice_number_ranges r), '') || coalesce((select string_agg(n.code || n.current_value, '|' order by n.code) from number_ranges n), '') || coalesce((select string_agg(t::text, '|' order by t.code) from tenants t), ''))"
OLD_SNAP="$("${P[@]}" -A -t -d ea_ss_old -c "$SNAP")"
"${P[@]}" -d ea_ss_old -f testbranch/sql/07_mm_issuer_delta.sql.txt >/tmp/ea-ss-old-07.out 2>&1 || { echo "FEHLER in 07 auf altem Stand"; tail -5 /tmp/ea-ss-old-07.out; exit 1; }
[ "$("${P[@]}" -A -t -d ea_ss_old -c "$SNAP")" = "$OLD_SNAP" ] && echo "Datei 07: Bestand (Kunden, Rechnungen, Buchungen, Verträge, Nummernkreise, Mandanten) byteweise unverändert" || { echo "FEHLER: Datei 07 hat Bestandsdaten verändert"; exit 1; }
[ "$("${P[@]}" -A -t -d ea_ss_old -c "$FN_SIG")" = "$NEW_SIG" ] && echo "Stand $(echo ${BASE:0:9}) + Datei 07 = Neuinstallation: $NEW_SIG" || { echo "FEHLER: Nachtrag und Neuinstallation ergeben unterschiedliche Funktionen"; exit 1; }
"${P[@]}" -d ea_ss_old -f testbranch/sql/08_mm_testtenant.sql.txt >/tmp/ea-ss-old-08.out 2>&1 || { echo "FEHLER in 08 auf altem Stand"; tail -5 /tmp/ea-ss-old-08.out; exit 1; }
"${P[@]}" -d ea_ss_old -f testbranch/sql/08_mm_testtenant.sql.txt >/dev/null 2>&1 || { echo "FEHLER: 08 nicht wiederholbar"; exit 1; }
# Der Bestandsvertrag läuft nach dem Nachtrag unverändert als Alix-Vertrag weiter (Folgemonat: Alix-Kreis, Belegquelle internal, Mandant DE).
"${P[@]}" -A -t -d ea_ss_old <<'SQL' 2>&1 | grep -v '^$' | tail -2
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select 'Bestandsvertrag nach Nachtrag: ' || (r->>'outcome') || ' ' || (r->>'number') from (select public.ea_ss_issue('old-1', '2027-01-26', '2027-01-26', 2255, false) as r) x;
reset role;
select 'Bestandsrechnungen: ' || string_agg(i.invoice_number || ' ' || i.source_system || '/' || t.code || CASE WHEN i.raw_data ? 'issuer' THEN ' MIT Aussteller' ELSE '' END, ', ' order by i.invoice_number) || '; MM-Kreise benutzt: ' || (select count(*) from invoice_number_ranges where period like 'MMTEST-%' and last_value > 0) || '; Aussteller am Vertrag: ' || (select coalesce(payload->'issuer'->>'code', 'keiner (Bestand)') from integration_logs where source = 'eanamnese:selfservice' and event = 'contract' and external_id = 'old-1') from zoho_invoices i join tenants t on t.id = i.tenant_id;
SQL
"${P[@]}" -A -t -d ea_ss_old -f testbranch/sql/09_mm_verify_readonly.sql.txt > /tmp/ea-ss-old-verify-mm.out 2>&1 || { echo "FEHLER in 09 (alter Stand + Nachtrag)"; tail -5 /tmp/ea-ss-old-verify-mm.out; exit 1; }
# Ohne Testbranch-Markierung (z. B. versehentlich im echten Projekt) brechen 07 und 08 ab und ändern nichts.
"${P[@]}" -d ea_ss_old -c "delete from app_settings where key = 'ea_ss_testbranch'" >/dev/null
for f in 07_mm_issuer_delta.sql.txt 08_mm_testtenant.sql.txt; do
  if "${P[@]}" -d ea_ss_old -f "testbranch/sql/$f" >/dev/null 2>/tmp/ea-ss-guard.err; then echo "FEHLER: $f lief ohne Markierung"; exit 1; fi
  grep -q 'Testbranch-Markierung fehlt' /tmp/ea-ss-guard.err || { echo "FEHLER: $f ohne Markierungs-ABBRUCH"; exit 1; }
done
echo "Sperre ohne Testbranch-Markierung: 07 und 08 brechen ab"
echo "== Datenbanktests gegen „Stand ${BASE:0:9} + Datei 07“ =="
fresh ea_ss_tpl
for f in 02_baseline.sql.txt 03_selfservice.sql.txt; do "${P[@]}" -d ea_ss_tpl -f "/tmp/ea-ss-old/$f" >/dev/null 2>&1; done
"${P[@]}" -d ea_ss_tpl -c "insert into app_settings (key, value) values ('ea_ss_testbranch', '{\"ref\": \"uyxxbimnwujctqdjjneg\"}')" >/dev/null
"${P[@]}" -d ea_ss_tpl -f testbranch/sql/07_mm_issuer_delta.sql.txt >/dev/null 2>&1 || { echo "FEHLER in 07 (Vorlage)"; exit 1; }
"${P[@]}" -d ea_ss_tpl -c "delete from app_settings where key = 'ea_ss_testbranch'" -c "grant select, insert, update, delete on public.integration_logs to anon, authenticated; grant select, insert, update, delete on public.app_settings to authenticated" >/dev/null
EA_SS_PG_PORT="$PORT" deno test --node-modules-dir=none --allow-env --allow-read --allow-net=127.0.0.1:"$PORT" tests/pg/ 2>&1 | tail -3
"${P[@]}" -c "drop database ea_ss_old with (force)" >/dev/null
# Sperre gegen Live-Daten: mit mehr als 50 Kunden bricht jede Datei ab und ändert nichts.
"${P[@]}" -d ea_ss_tb -c "insert into public.customers (source_system, external_customer_id, company_name) select 'manual', 'GUARD-' || g, 'Guard (Test) ' || g from generate_series(1, 51) g" >/dev/null
for f in 01_reset_public_testbranch.sql.txt 02_baseline.sql.txt 03_selfservice.sql.txt 04_switch_on_testbranch.sql.txt 05_test_operator.sql.txt 07_mm_issuer_delta.sql.txt 08_mm_testtenant.sql.txt 99_teardown.sql.txt; do
  if "${P[@]}" -d ea_ss_tb -f "testbranch/sql/$f" >/dev/null 2>/tmp/ea-ss-guard.err; then echo "FEHLER: $f lief trotz 51 Kunden"; exit 1; fi
  grep -q 'ABBRUCH' /tmp/ea-ss-guard.err || { echo "FEHLER: $f ohne ABBRUCH"; exit 1; }
done
echo "Sperre gegen Live-Daten: 8/8 Dateien brechen bei 51 Kunden ab"
"${P[@]}" -d ea_ss_tb -c "delete from public.customers where external_customer_id like 'GUARD-%'" >/dev/null
"${P[@]}" -d ea_ss_tb -f testbranch/sql/99_teardown.sql.txt >/dev/null 2>&1 || { echo "FEHLER in 99"; exit 1; }
"${P[@]}" -A -t -d ea_ss_tb -c "select 'nach Rückbau: Schalter=' || (select count(*) from app_settings where key in ('eanamnese_selfservice','ea_ss_testbranch'))"
"${P[@]}" -c "drop database ea_ss_tb with (force)" >/dev/null
echo "OK"
