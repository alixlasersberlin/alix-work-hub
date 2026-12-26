#!/usr/bin/env python3
# Erzeugt testbranch/sql/02_baseline.sql.txt aus der geprüften Schema-Nachbildung tests/pg/fixture.sql.txt:
# dieselben Tabellen, Auslöser, Richtlinien und (wortgleichen) Funktionen, aber wiederholbar und ohne die Ersatzobjekte, die Supabase selbst mitbringt
# (Rollen anon/authenticated/service_role, Schema auth, auth.uid(), auth.role()). Enthält keine Kundendaten, keine Zeitpläne, keine Geheimnisse.
# Aufruf: python3 testbranch/gen_sql.py   (danach prüft testbranch/verify.sh die Datei gegen eine lokale Wegwerf-Datenbank)
import re
from pathlib import Path
root = Path(__file__).resolve().parent.parent
lines = (root / 'tests/pg/fixture.sql.txt').read_text().split('\n')
start = next(i for i, l in enumerate(lines) if l.startswith('CREATE TYPE public.accounting_region'))
seed = next(i for i, l in enumerate(lines) if l.startswith('-- Künstliche Stammdaten'))
out = []
for l in lines[start:seed]:
    if l.startswith('CREATE TYPE public.accounting_region'):
        l = "DO $do$ BEGIN IF to_regtype('public.accounting_region') IS NULL THEN CREATE TYPE public.accounting_region AS ENUM ('EU', 'CH'); END IF; END $do$;"
    elif l.startswith('CREATE TABLE public.'):
        l = l.replace('CREATE TABLE public.', 'CREATE TABLE IF NOT EXISTS public.', 1)
    elif re.match(r'CREATE (UNIQUE )?INDEX ', l):
        l = re.sub(r'^CREATE (UNIQUE )?INDEX ', lambda m: f"CREATE {m.group(1) or ''}INDEX IF NOT EXISTS ", l)
    elif l.startswith('CREATE FUNCTION public.'):
        name = re.match(r'CREATE FUNCTION public\.(\w+)\(', l).group(1)
        assert '$f$' not in l and l.rstrip().endswith(';')
        l = (f"DO $do$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = '{name}') THEN EXECUTE $f${l.rstrip()[:-1]}$f$; END IF; END $do$;")
    elif l.startswith('CREATE TRIGGER '):
        m = re.match(r'CREATE TRIGGER (\w+) .* ON (public\.\w+) ', l)
        l = f'DROP TRIGGER IF EXISTS {m.group(1)} ON {m.group(2)};\n' + l
    elif l.startswith('CREATE POLICY '):
        m = re.match(r'CREATE POLICY ("[^"]+"|\w+) ON (public\.\w+) ', l)
        l = f'DROP POLICY IF EXISTS {m.group(1)} ON {m.group(2)};\n' + l
    elif l.startswith('GRANT EXECUTE ON ALL FUNCTIONS') or (l.startswith('GRANT ') and ('anon' in l or 'authenticated' in l) and 'ON public.' in l):
        continue  # keine Tabellenrechte für anonyme oder angemeldete Aufrufer
    out.append(l)
head = '''-- ============================================================================================
-- NUR TESTBRANCH uyxxbimnwujctqdjjneg – Grundlage (Baseline) für den gemeinsamen Systemtest ea-selfservice-v1.
-- ERZEUGTE DATEI (testbranch/gen_sql.py aus tests/pg/fixture.sql.txt). Wiederholbar. Niemals im echten Projekt ausführen.
-- Enthält: die vom Selfservice-Kanal benötigten Tabellen, Auslöser, Richtlinien und Funktionen (Funktionsrümpfe wortgleich zum Stand
-- der echten Datenbank vom 26.12.2026) sowie künstliche Stammdaten. Enthält NICHT: Kundendaten, Zeitpläne (pg_cron), Aufrufe nach
-- außen (pg_net), Mailanbieter, Geheimnisse, die übrigen rund 950 Tabellen der Anwendung.
-- ============================================================================================
DO $guard$
DECLARE n bigint := 0;
BEGIN
  IF to_regclass('public.customers') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM public.customers' INTO n; END IF;
  IF n > 50 THEN RAISE EXCEPTION 'ABBRUCH: % Kunden vorhanden – das ist keine leere Testumgebung. Nichts wurde geändert.', n; END IF;
  IF to_regclass('public.zoho_invoices') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM public.zoho_invoices' INTO n; END IF;
  IF n > 200 THEN RAISE EXCEPTION 'ABBRUCH: % Rechnungen vorhanden – das ist keine leere Testumgebung. Nichts wurde geändert.', n; END IF;
END $guard$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
'''
tail = '''
-- Künstliche Stammdaten (keine echten Kunden); jede Zeile nur, wenn sie fehlt.
INSERT INTO public.tenants (code, name, zoho_source_system) SELECT v.* FROM (VALUES ('DE', 'Alix Deutschland', 'zoho_eu_1'), ('AT', 'Alix Austria', 'zoho_eu_2')) v(code, name, src)
 WHERE NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.code = v.code);
INSERT INTO public.zoho_items (source_system, zoho_item_id, name, sku, unit, rate, status) SELECT 'manual', v.sku, v.name, v.sku, 'Monat', v.rate, 'active' FROM (VALUES
  ('EA-TERM-PLUS', 'Online Terminplaner Studio Plus', 19.95), ('EA-ANAM-PLUS', 'eAnamnese Plus', 19.95), ('EA-PRO', 'PRO Paket – Online Terminplaner Studio & eAnamnese Plus', 29.95)) v(sku, name, rate)
 WHERE NOT EXISTS (SELECT 1 FROM public.zoho_items i WHERE i.source_system = 'manual' AND i.zoho_item_id = v.sku);
INSERT INTO public.number_ranges (code, label, prefix, separator, include_year, padding, active, inherit_case) VALUES
  ('case', 'Vorgang', '', '-', true, 5, true, false), ('customer', 'Kunde', 'KD', '-', false, 5, true, true) ON CONFLICT (code) DO NOTHING;
INSERT INTO public.collect_stage_config (code, day_offset, ampel, interest_rate_pct, fee_amount) SELECT v.* FROM (VALUES ('pre_due', -7, 'gruen', 0::numeric, 0::numeric), ('m1', 7, 'gelb', 5, 5)) v(code, d, a, i, f)
 WHERE NOT EXISTS (SELECT 1 FROM public.collect_stage_config c WHERE c.code = v.code);
INSERT INTO public.roles (name) SELECT v.name FROM (VALUES ('Super Admin'), ('Admin'), ('Vertrieb')) v(name) WHERE NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.name = v.name);

-- Abriegelung: kein Tabellenzugriff für anonyme oder angemeldete Aufrufer; Zeilenschutz auf jeder Tabelle (ohne Richtlinie nur Dienstkonto).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
DO $rls$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename); END LOOP;
END $rls$;
'''
GUARD = head[head.index('DO $guard$'):head.index('GRANT USAGE')]
(root / 'testbranch/sql/02_baseline.sql.txt').write_text(head + '\n'.join(out).rstrip() + '\n' + tail)
src = (root / 'sql/001_ea_selfservice.sql.txt').read_text()
(root / 'testbranch/sql/03_selfservice.sql.txt').write_text('-- NUR TESTBRANCH uyxxbimnwujctqdjjneg – ERZEUGTE, INHALTSGLEICHE KOPIE von sql/001_ea_selfservice.sql.txt (testbranch/gen_sql.py).\n'
  '-- Voraussetzung: Datei 02. Wiederholbar. Setzt keinen Schalter und legt keinen Zeitplan an.\n'
  '-- Sperre gegen Echtdaten (nur in dieser Testbranch-Kopie; die spätere echte Migration sql/001 trägt sie nicht):\n' + GUARD + src)
for name in ('05_test_operator.sql.txt', '99_teardown.sql.txt'):
    f = root / 'testbranch/sql' / name; t = f.read_text()
    if 'DO $guard$' not in t:
        i = t.index('\n', t.rindex('-- ====')) + 1
        f.write_text(t[:i] + GUARD + t[i:])
print('02_baseline.sql.txt', len(out), 'Zeilen; 03_selfservice.sql.txt', src.count('\n'), 'Zeilen')
