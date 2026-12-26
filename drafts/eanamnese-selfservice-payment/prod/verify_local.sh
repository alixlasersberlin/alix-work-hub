#!/usr/bin/env bash
# NUR LOKAL: prüft die Produktiv-Dateien P1/P2 an einer künstlichen Nachbildung des Mandantenstammsatzes in einer Wegwerf-Datenbank.
# Im echten Projekt wird hierdurch NICHTS ausgeführt. Voraussetzung: testbranch/verify.sh bzw. tests/pg/run.sh hat die lokale PostgreSQL gestartet.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${EA_SS_PG_PORT:-54329}"
if [ -z "${EA_SS_PG_BIN:-}" ]; then EA_SS_PG_BIN="$(dirname "$(nix shell nixpkgs#postgresql_16 -c sh -c 'command -v initdb')")"; fi
P=("$EA_SS_PG_BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
sed -n "/^DO \$\$ BEGIN/,/^CREATE FUNCTION auth.role/p" tests/pg/fixture.sql.txt > /tmp/ea-ss-supabase-preamble.sql
"${P[@]}" -c "drop database if exists ea_ss_prod with (force)" -c "create database ea_ss_prod" 2>/dev/null
"${P[@]}" -d ea_ss_prod -f /tmp/ea-ss-supabase-preamble.sql >/dev/null
for f in 02_baseline.sql.txt 03_selfservice.sql.txt; do "${P[@]}" -d ea_ss_prod -f "testbranch/sql/$f" >/dev/null 2>&1; done
"${P[@]}" -d ea_ss_prod -c "alter table tenants add column legal_name text, add column vat_id text, add column updated_at timestamptz default now(); alter table tenants add constraint tenants_src_uq unique (zoho_source_system)" \
  -c "insert into tenants (id, code, name, legal_name, vat_id, zoho_source_system, is_active) values ('ecf3e000-9699-4fef-a2b3-000235dee183', 'MM', 'Medi Metropole – eAnamnese', 'Medi Metropole GmbH', 'DE353962891', null, false)" >/dev/null
SNAP="select md5(coalesce((select string_agg(t::text, '|' order by t.code) from tenants t where code <> 'MM'), '') || coalesce((select string_agg(n::text, '|' order by n.code) from number_ranges n where code <> 'mm_customer'), '') || coalesce((select string_agg(r::text, '|' order by r.period) from invoice_number_ranges r where period not like 'MM%'), ''))"
BEFORE="$("${P[@]}" -A -t -d ea_ss_prod -c "$SNAP")"
for f in P1_mm_tenant_config.sql.txt P2_mm_release.sql.txt; do
  if "${P[@]}" -d ea_ss_prod -f "prod/$f" >/dev/null 2>/tmp/ea-ss-prod.err; then echo "FEHLER: $f lief ohne Betreiberentscheidung"; exit 1; fi
  grep -q 'ABBRUCH' /tmp/ea-ss-prod.err || { echo "FEHLER: $f ohne ABBRUCH"; cat /tmp/ea-ss-prod.err; exit 1; }
done
echo "P1 und P2 brechen ohne Betreiberentscheidung ab (Aussteller: $("${P[@]}" -A -t -d ea_ss_prod -c "select public.ea_ss_issuer('MM', false)->>'reason'"))"
sed -e "s/'<<PRAEFIX>>'/'MMLOKAL'/" -e "s/v_invoice_start integer := NULL/v_invoice_start integer := 1/" -e "s/v_invoice_digits integer := NULL/v_invoice_digits integer := 5/" -e "s/v_first_month   date    := NULL/v_first_month   date    := date '2027-01-01'/" prod/P1_mm_tenant_config.sql.txt > /tmp/ea-ss-P1.sql
"${P[@]}" -d ea_ss_prod -f /tmp/ea-ss-P1.sql >/tmp/ea-ss-P1.out 2>&1 || { echo "FEHLER in P1"; tail -5 /tmp/ea-ss-P1.out; exit 1; }
"${P[@]}" -d ea_ss_prod -f /tmp/ea-ss-P1.sql >/dev/null 2>&1 || { echo "FEHLER: P1 nicht wiederholbar"; exit 1; }
echo "nach P1: $("${P[@]}" -A -t -d ea_ss_prod -c "select 'Mandant aktiv=' || (select is_active from tenants where code = 'MM') || ', Quelle=' || (select zoho_source_system from tenants where code = 'MM') || ', Rechnungskreise=' || (select count(*) from invoice_number_ranges where period like 'MMLOKAL-%') || ', Aussteller=' || (public.ea_ss_issuer('MM', false)->>'reason')")"
sed -e "s/'<<BESTAETIGUNG>>'/'MEDI-METROPOLE-FREIGEBEN'/" prod/P2_mm_release.sql.txt > /tmp/ea-ss-P2.sql
"${P[@]}" -d ea_ss_prod -f /tmp/ea-ss-P2.sql >/tmp/ea-ss-P2.out 2>&1 || { echo "FEHLER in P2"; tail -5 /tmp/ea-ss-P2.out; exit 1; }
echo "nach P2: $("${P[@]}" -A -t -d ea_ss_prod -c "select 'Aussteller configured=' || (public.ea_ss_issuer('MM', false)->>'configured') || ', Präfix=' || (public.ea_ss_issuer('MM', false)->>'number_prefix') || ', Kanal enabled=' || (public.ea_ss_settings()->>'enabled') || ', collection=' || (public.ea_ss_settings()->>'collection_enabled') || ', MM-Kunden=' || (select count(*) from customers where source_system = 'mm_internal') || ', MM-Rechnungen=' || (select count(*) from zoho_invoices where source_system = 'mm_internal')")"
[ "$("${P[@]}" -A -t -d ea_ss_prod -c "$SNAP")" = "$BEFORE" ] && echo "P1/P2: andere Mandanten und deren Nummernkreise byteweise unverändert" || { echo "FEHLER: P1/P2 haben Bestand verändert"; exit 1; }
"${P[@]}" -d ea_ss_prod -c "insert into app_settings (key, value) values ('ea_ss_testbranch', '{}')" >/dev/null
if "${P[@]}" -d ea_ss_prod -f /tmp/ea-ss-P1.sql >/dev/null 2>/tmp/ea-ss-prod.err; then echo "FEHLER: P1 lief in einer Testumgebung"; exit 1; fi
"${P[@]}" -c "drop database ea_ss_prod with (force)" >/dev/null
echo "OK"
