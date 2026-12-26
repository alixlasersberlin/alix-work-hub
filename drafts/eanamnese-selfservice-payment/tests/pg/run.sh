#!/usr/bin/env bash
# NUR TEST: startet eine lokale Wegwerf-PostgreSQL (kein Netz nach außen, keine Live-Datenbank), lädt die Schema-Nachbildung und das
# migrationsfähige SQL und führt die Datenbanktests aus. Aufruf: tests/pg/run.sh [deno-test-Filter]
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${EA_SS_PG_PORT:-54329}"; DIR="${EA_SS_PG_DIR:-/tmp/ea-ss-pg}"
if [ -z "${EA_SS_PG_BIN:-}" ]; then EA_SS_PG_BIN="$(dirname "$(nix shell nixpkgs#postgresql_16 -c sh -c 'command -v initdb')")"; fi
B="$EA_SS_PG_BIN"; AS=""; [ "$(id -u)" = "0" ] && AS="setpriv --reuid=65534 --regid=65534 --clear-groups"
if ! "$B/pg_isready" -h 127.0.0.1 -p "$PORT" -q; then
  mkdir -p "$DIR"; [ "$(id -u)" = "0" ] && chown 65534 "$DIR"
  [ -d "$DIR/data" ] || $AS "$B/initdb" -D "$DIR/data" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null
  $AS "$B/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1 -c max_connections=200 -c fsync=off" -l "$DIR/pg.log" -w start >/dev/null
fi
P=("$B/psql" -h 127.0.0.1 -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -c "drop database if exists ea_ss_tpl" -c "create database ea_ss_tpl" 2>/dev/null
"${P[@]}" -d ea_ss_tpl -f tests/pg/fixture.sql.txt >/dev/null
"${P[@]}" -d ea_ss_tpl -f sql/001_ea_selfservice.sql.txt 2>&1 | grep -v 'NOTICE' || true
# Wiederholbarkeit: das SQL ein zweites Mal einspielen muss fehlerfrei bleiben.
"${P[@]}" -d ea_ss_tpl -f sql/001_ea_selfservice.sql.txt >/dev/null 2>&1
EA_SS_PG_PORT="$PORT" deno test --node-modules-dir=none --allow-env --allow-read --allow-net=127.0.0.1:"$PORT" tests/pg/ ${1:+--filter "$1"}
