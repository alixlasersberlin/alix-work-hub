#!/usr/bin/env python3
# Erzeugt testbranch/sql/07_mm_issuer_delta.sql.txt: ADDITIVER Nachtrag für einen Testbranch, in dem die Dateien 02–05 bereits im Stand des
# Commits BASE eingespielt sind (kein Reset, keine Grundlage, keine Daten). Enthält ausschließlich die Datenbankfunktionen, die sich in
# sql/001_ea_selfservice.sql.txt seit BASE geändert haben oder neu sind, die zugehörigen DROP-Zeilen alter Signaturen, den neuen Auslöser
# und den Rechteblock. testbranch/verify.sh weist nach, dass „Stand BASE + Datei 07“ exakt dieselben Funktionen ergibt wie eine Neuinstallation.
# Aufruf: python3 testbranch/gen_delta.py
import re, subprocess
from pathlib import Path
root = Path(__file__).resolve().parent.parent
BASE = 'ceae0dad26cda367ff5c67bc717fb6d124492fb9'
REL = 'drafts/eanamnese-selfservice-payment/sql/001_ea_selfservice.sql.txt'
old = subprocess.run(['git', 'show', f'{BASE}:{REL}'], capture_output=True, text=True, check=True, cwd=root).stdout
new = (root / 'sql/001_ea_selfservice.sql.txt').read_text()

def blocks(text):
    """Funktionsblöcke in Dateireihenfolge: (Name, vorangestellte Kommentar-/DROP-Zeilen, Text)."""
    lines = text.split('\n'); out = []; i = 0
    while i < len(lines):
        m = re.match(r'CREATE OR REPLACE FUNCTION public\.(\w+)\(', lines[i])
        if not m: i += 1; continue
        j = i; dollars = 0
        while True:
            dollars += lines[j].count('$$')
            if dollars >= 2 and lines[j].rstrip().endswith(';'): break
            j += 1
        k = i
        while k > 0 and (lines[k - 1].startswith('--') or lines[k - 1].startswith('DROP FUNCTION IF EXISTS')): k -= 1
        out.append((m.group(1), '\n'.join(lines[k:i]), '\n'.join(lines[i:j + 1])))
        i = j + 1
    return out

before = {name: body for name, _, body in blocks(old)}
changed = [(n, lead, body) for n, lead, body in blocks(new) if before.get(n) != body]
assert changed and not (set(before) - {n for n, _, _ in blocks(new)}), 'entfallene Funktion: Nachtrag von Hand prüfen'
trigger = new[new.index('DROP TRIGGER IF EXISTS trg_ea_ss_contract_guard'):new.index('-- 12) Rechte')].rstrip()
rights = new[new.index('-- 12) Rechte'):new.index('-- 13) Kein Zeitplan')].rstrip()
guard = (root / 'testbranch/sql/04_switch_on_testbranch.sql.txt').read_text()
guard = guard[guard.index('DO $guard$'):guard.index('END $guard$;') + len('END $guard$;')]
head = f'''-- ============================================================================================
-- NUR TESTBRANCH uyxxbimnwujctqdjjneg – ADDITIVER NACHTRAG „Aussteller je Vertrag“ (Medi Metropole GmbH für neue Verträge).
-- ERZEUGTE DATEI (testbranch/gen_delta.py). Voraussetzung: Dateien 02–05 im Stand des Commits {BASE[:9]} sind eingespielt.
-- KEIN Reset, KEINE Grundlage, KEINE Datenänderung: ersetzt nur {len(changed)} Datenbankfunktionen (CREATE OR REPLACE), entfernt vier alte
-- Funktionssignaturen, legt einen Auslöser an und setzt die Funktionsrechte neu. Bestehende künstliche Testverträge, Kunden, Rechnungen,
-- Buchungen und Nummernkreise bleiben unverändert und laufen als Bestand (Alix Lasers GmbH) weiter. Wiederholbar.
-- Danach: Datei 08 (Testmandant), dann die neu gebaute Funktion eanamnese-api einspielen (alte Funktion + neue Datenbank passen NICHT zusammen:
-- zwischen 07 und dem Einspielen der Funktion antworten Vorabprüfungen mit einem Fehler – in dieser Zeit keine Tests fahren).
-- Niemals im echten Projekt ausführen: ohne Testbranch-Markierung bricht die Datei ab.
-- ============================================================================================
{guard}
DO $marker$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'ea_ss_testbranch' AND value::jsonb->>'ref' = 'uyxxbimnwujctqdjjneg') THEN
    RAISE EXCEPTION 'ABBRUCH: Testbranch-Markierung fehlt – diese Datei läuft nur im Testbranch uyxxbimnwujctqdjjneg. Nichts wurde geändert.';
  END IF;
  IF to_regprocedure('public.ea_ss_settings()') IS NULL THEN RAISE EXCEPTION 'ABBRUCH: Datei 03 ist nicht eingespielt. Nichts wurde geändert.'; END IF;
END $marker$;

BEGIN;
'''
body = '\n\n'.join((lead + '\n' if lead else '') + text for _, lead, text in changed)
tail = f'''

{trigger}

{rights}

COMMIT;

-- Nachweis (rein lesend): geänderte Funktionen vorhanden, alte Signaturen entfernt, Auslöser aktiv.
SELECT (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('ea_ss_issuer', 'ea_ss_key', 'ea_ss_mm_invoice_number', 'ea_ss_contract_guard', 'ea_ss_studio_running')) AS new_functions_expect_5,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('ea_ss_candidates', 'ea_ss_customer_facts', 'ea_ss_create_customer', 'ea_ss_resolve_customer')) AS replaced_signatures_expect_4,
       (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_ea_ss_contract_guard' AND NOT tgisinternal) AS contract_guard_expect_1,
       public.ea_ss_issuer('MM', false)->>'reason' AS mm_state_before_file_08_expect_ISSUER_NOT_RELEASED;
'''
(root / 'testbranch/sql/07_mm_issuer_delta.sql.txt').write_text(head + body + tail)
print('07_mm_issuer_delta.sql.txt:', len(changed), 'Funktionen –', ', '.join(n for n, _, _ in changed))
