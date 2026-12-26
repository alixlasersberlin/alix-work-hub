#!/usr/bin/env bash
# Baut die eigenständige Funktionsdatei für den Testbranch aus den Quellen des Entwurfs (keine Bereitstellung, kein Netz außer dem Paketcache).
# Ergebnis: testbranch/function/eanamnese-api/index.ts – eine Datei, externe Pakete nur npm:@supabase/supabase-js@2 und npm:pdf-lib@1.17.1.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=testbranch/function/eanamnese-api/index.ts
deno bundle --node-modules-dir=none --external "npm:@supabase/supabase-js@2" --external "npm:pdf-lib@1.17.1" --platform deno -o /tmp/ea-ss-testbranch-bundle.js testbranch/serve.ts >/dev/null
{
  echo '// @ts-nocheck'
  echo '// ERZEUGTE DATEI – nicht von Hand ändern. Quelle: drafts/eanamnese-selfservice-payment (testbranch/build.sh).'
  echo '// NUR für den Supabase-Testbranch uyxxbimnwujctqdjjneg, Funktionsname eanamnese-api, verify_jwt = false.'
  echo '// Außerhalb dieses Testbranchs antwortet jede Route 503 TESTBRANCH_GUARD; kein Mailanbieter, kein Stripe.'
  cat /tmp/ea-ss-testbranch-bundle.js
} > "$OUT"
sha256sum "$OUT"; wc -c "$OUT"; grep -n "from \"npm:\|from 'npm:\|import(\"" "$OUT" | cut -c1-120
