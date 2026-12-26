#!/usr/bin/env bash
# Übernimmt die geprüften Quellen des Entwurfs unverändert (nur Importpfade angepasst) nach supabase/functions/eanamnese-api/selfservice/.
# Der produktive Einstieg (entry.ts) liegt nur dort und wird hiervon nicht berührt. Keine Bereitstellung, kein Netz.
set -euo pipefail
cd "$(dirname "$0")/../../.."
SRC=drafts/eanamnese-selfservice-payment/src; DST=supabase/functions/eanamnese-api/selfservice
mkdir -p "$DST"
for f in core edge handler issuer outbound pdf_card pricing rpc_store schedule wire; do
  { echo "// ÜBERNOMMEN aus $SRC/$f.ts (tools/sync_to_function.sh) – nicht hier ändern. Produktiv angeschlossen über selfservice/entry.ts;"
    echo "// Entwurfsvermerke wie „NICHT BEREITGESTELLT“ in den folgenden Zeilen beschreiben den Stand vor der Übernahme."
    sed -e "s#'\.\./\.\./\.\./supabase/functions/_shared/#'../../_shared/#" -e "s#'\.\./\.\./\.\./supabase/functions/eanamnese-api/#'../#" "$SRC/$f.ts"
  } > "$DST/$f.ts"
done
if grep -n "drafts/\|\.\./\.\./\.\./" "$DST"/*.ts | grep -v "^[^:]*:[12]:" | grep "import" ; then echo "FEHLER: Import zeigt aus dem Funktionsordner hinaus" >&2; exit 1; fi
ls "$DST"
