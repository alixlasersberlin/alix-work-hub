# eAnamnese Selfservice-Zahlung – AlixWork-Seite (Stand 26.12.2026, Umsetzung im gesperrten Entwurfsordner)

**Status: vollständig umgesetzt und lokal gegen eine echte PostgreSQL getestet – nicht aktiv, nicht bereitgestellt, keine Migration eingespielt,
kein Schalter, kein Zeitplan.** Dieser Ordner liegt außerhalb von `supabase/functions` und `supabase/migrations`; kein Werkzeug baut oder
führt ihn gegen die Live-Umgebung aus. Für die Umsetzung wurden Struktur und Funktionsrümpfe der Live-Datenbank **rein lesend** übernommen
(keine Kundendaten); geschrieben wurde nichts.

> **Betreiberentscheidung 26.12.2026, 20:46 UTC (ersetzt die Rollenangabe für NEUE Verträge):** Für ausschließlich neue Selfservice-Verträge ist die
> **Medi Metropole GmbH** alleinige Vertragspartnerin und Rechnungsausstellerin – mit eigenem Mandanten, eigenem Kundenbestand und eigenem
> Nummernkreis. Bestandsverträge bleiben unverändert bei der Alix Lasers GmbH. Einzelheiten, Tests und Blocker: Abschnitt „Nachtrag 20:46 UTC“ am Ende.

Rollen (Bestand): Vertragspartner und alleiniger Rechnungsaussteller der vor dieser Entscheidung gespeicherten Verträge ist die **Alix Lasers GmbH** über AlixWork. eAnamnese liefert Verträge und führt
die Kartenzahlung aus; **Stripe ist ausschließlich Zahlungseinzug** (PaymentIntent/SetupIntent, kein Stripe Billing, keine Stripe-Rechnungen).

## Ablauf

### Betreiberangaben für Bestandsverträge (verbindliche Korrektur 26.12.2026, 19:29 UTC; nur dieser Entwurf)

Webseitenbetreiber, Vertragspartner und Rechnungsaussteller: **Alix Lasers GmbH, Zeppelinstraße 3, 12529 Schönefeld-Waltersdorf, Deutschland**.
Telefon **+49 30 577 127 45**, Fax **+49 30 577 127 46**, E-Mail **help@alix-operation.de**.
`src/issuer.ts` versorgt Karten-PDF und Absender/Antwortadresse konsistent. **Amtsgericht Berlin-Charlottenburg, HRB 245388,
USt-IdNr. DE321691012** sind vom Betreiber bestätigt. Bisherige Vertretungsangabe unverändert bis eine aktuelle natürliche Person genannt wird.
Keine weitere Steuernummer erfinden. Diese Korrektur ersetzt den vorherigen Anschriften-Nachtrag; historische Belege/Verträge bleiben unverändert.
Die separat aktualisierte Live-Content-Zeile in eAnamnese nicht erneut überschreiben.
Test-PDFs nur mit `sample: true` und `MUSTER-…`; kein tatsächlicher Versand an diese Adresse oder Kunden.
Die spätere Freigabe des Absenderdomains ist nicht geprüft. Keine Produktionsvorlage, kein Deployment und keine Zahlung geändert.

```text
eAnamnese-Server                         AlixWork (dieser Entwurf)
  POST /preflights  ───────────────────►  Nachweise auswerten → Kunde eindeutig zuordnen ODER eindeutig neu anlegen
                    ◄── allowed + bestätigte Kundennummer  |  blocked + Prüffall (Prüfliste, Super Admin entscheidet)
  (nur bei allowed) Zahlung der 1. Rate bzw. Kartenhinterlegung über Stripe
  POST /contracts   ───────────────────►  Vertrag + bezahlte 1. Rate atomar; Direktstart: Rechnung „bezahlt per Karte“, 1 Buchungssatz, PDF-Mail
                                          täglicher Lauf am Vertragsstichtag: Rechnung zuerst (Kartensperre) → genau 1 Zahlungsanforderung
  ◄──────────────── POST /payment-collections (col:<order>:<period_start>)
  POST /payments    ───────────────────►  succeeded: 1 Buchungssatz auf genau diese Rechnung | requires_action: 1 Mail mit sicherem Link
                                          uncertain: gehalten + Prüffall | Abweichung: Prüffall ohne Buchung
```

Preise (netto / USt 19 % / brutto je Vertragsmonat): `booking` EA-TERM-PLUS und `anamnesis` EA-ANAM-PLUS 19,95 / 3,79 / 23,74, Direktstart
Rate 1–12: 18,95 / 3,60 / 22,55; `booking-anamnesis` EA-PRO 29,95 / 5,69 / 35,64, Direktstart Rate 1–12: 28,45 / 5,41 / 33,86.
Direktstart: erste Rate beim Abschluss bezahlt, Erstlaufzeit 12 Monate. Gratisstart: 3 Vertragsmonate ohne Rechnung, danach 12 reguläre Raten,
Erstlaufzeit 15 Monate. Verlängerung 12 Monate, Kündigungsfrist 3 Monate. Katalogpreise bleiben unverändert; der Rabatt ist ein eigener Betrag der Position.

## Was umgesetzt ist (frühere Blocker)

| | Umsetzung | Nachweis |
|---|---|---|
| **B3 Kundenprüfung** | `POST /preflights` wertet datierte Nachweise aus (E-Mail ≤ 30 Tage, Firma ≤ 365 Tage, USt-IdNr. zusätzlich durch AlixWork selbst), ordnet einen eindeutig bestehenden Kunden zu oder legt einen eindeutig neuen Kunden im echten Kundenmodell an (Quelle `manual`, Nummernkreis `customer` an Vorgangsnummer), atomar und je Studio idempotent. Ähnliche Firmen, Adress-/E-Mail-/USt-Treffer, Konflikte, Mehrfachtreffer, fehlende Nachweise → `blocked` + Prüffall. | `tests/pg/pg_test.ts` (Neukunde, Bestandskunde, 18 Sperrfälle, Wettläufe) |
| **Prüfliste** | Prüffälle in `integration_logs` (keine neue Tabelle). Lesen: Admin. Entscheiden: nur Super Admin mit Begründung (`link_existing`, `create_new`, `reject`, `close`, `retry_collection`), jeweils protokolliert; nie Überschreiben, nie Kontosperre. Minimale Oberfläche: `ui/SelfserviceReview.tsx` (nicht eingebunden). | Test „Prüfliste“ |
| **B6 Zahlungsbuchung** | `ea_ss_book`: genau ein Buchungssatz je Zahlung (`finance_transactions.reference = 'ea-ss:<payment_intent>'`, bestehende Eindeutigkeit) auf genau eine Rechnung; Betrag, Währung, Rechnung, Zahlungsanforderung, Zahlungskennung und Saldo werden geprüft; Abweichung → Prüffall ohne Buchung. | Tests „Zahlungsbuchung prüft …“, „Wettlauf Zahlung und Lauf“, „Abbruch in der Datenbank“ |
| **B2 Mahnung/COLLECT/SEPA** | Offene Kartenrechnungen tragen die bestehende Abgabesperre mit neuer Art `karteneinzug`; alle bestehenden Mahnwege schließen abgegebene Rechnungen bereits aus. Zusätzlich Tabellen-Auslöser gegen Mahn-, Mahnprotokoll- und SEPA-Einträge; Lösen nur über `ea_ss_release_hold` (Super Admin). | Test „B2 Ausschluss“ mit den wortgleichen Live-Funktionen `finance_overdue_items` und `collect_sync_customer` |
| **B5 Kanaltrennung** | Beide Richtungen: Selfservice weist Studio/Kunde aus dem Bestand ab (Vorabprüfung, Vertrag, Rechnung); ein Auslöser verhindert neue Bestandsbindungen für Studio/Kunde mit laufendem Selfservice-Vertrag. Bestehende Bindungen und Verträge bleiben unverändert. | Test „Kanaltrennung“ |
| **B1 Rechnungs-PDF** | `src/pdf_card.ts`: Listenpreis, ausgewiesener Rabatt, USt, Aussteller, Leistungszeitraum, „BEZAHLT per Karte am …“ bzw. „ZAHLUNG AUSSTEHEND – Einzug per Karte“; nie Überweisungsaufforderung oder Bankverbindung. | `tests/pdf_card_test.ts`, zwei Muster visuell geprüft |
| **Kartenbestätigung** | `payment.result` mit `requires_action` und `action {url, expires_at}`: nur https auf der festen eAnamnese-Origin, unerratbarer Anteil, höchstens 168 h; genau eine Mail an den bestätigten Kunden; gespeichert wird nur der Hash; kein neuer Einzug. | Test „Kartenbestätigung“ |
| **Gespeicherter Stand der Vorabprüfung** | `GET /preflights/{preflight_id}` (signiert, leere Idempotenz-Zeile): rein lesend, `preflight_id = event_id`, Antwort wie beim POST plus `verification` und `evaluated_at`; nach 24 h, bei geänderten Firmendaten oder offener/abgelehnter Prüfung `blocked`. Fehlender Firmennachweis nur über die Prüfliste ersetzbar. | Tests „Vorabprüfung Antwortfelder und gespeicherter Stand“, „Gespeicherter Stand bei Prüffall“ |
| **Kein Folgeeinzug bei ungeklärtem Vormonat** | `ea_ss_issue` und `ea_ss_collection` sperren neue Rechnung und Anforderung, solange ein früherer Vertragsmonat nicht bezahlt ist; Prüffall `ctr:<order>`. Rückstau (`BACKLOG_REVIEW`) ist jetzt ebenfalls ein Prüffall. | Tests „Kein Folgeeinzug …“ (mit und ohne Datenbank), „Rückstau“ |
| **Manuelle Einzugssperre** | `ea_ss_hold(order, set|release, Begründung)`: nur Super Admin, protokolliert; sperrt neue Rechnungen und Anforderungen, ändert keine Rechnung, Buchung oder Kunden, erstattet nichts. | Test „Manuelle Einzugssperre“ |
| **Ein Zahlungslink je Zahlung** | weiterer Link zur selben `payment_intent_id` → keine zweite Mail, Prüffall `ACTION_LINK_REPEATED`; Feldname `customer_action` gleichbedeutend mit `action`. | Test „Ein Zahlungslink je Zahlung“ |
| **Unklarer Ausgang** | `result: uncertain` bzw. unklare Zahlungsanforderung → gehalten + Prüffall; keine erneute Abbuchung, keine Mahnung, keine Kontosperre; erneute Anforderung nur nach Entscheidung, immer mit derselben `collection_id`. | Test „Unklarer Ausgang“ |

## Dateien

| Datei | Inhalt |
|---|---|
| `SCHNITTSTELLE.md` | Schnittstellenvertrag `ea-selfservice-v1` samt additivem Nachtrag 2 – kanonisch für beide Projekte |
| `reference/vectors.json` | 12 feste Referenzbeispiele (Rümpfe, neun Signaturzeilen, Signaturen, Antwortbeispiele), nur künstliche Schlüssel und `example.invalid` |
| `TESTBRANCH_RUNBOOK.md` | Schritte für den Testbranch `uyxxbimnwujctqdjjneg`: Bestandsaufnahme, Reihenfolge der Dateien, Geheimnisse, Bereitstellung, Testfälle |
| `testbranch/sql/00…99_*.sql.txt` | Dateien für den Operator des Testbranchs (Prüfabfragen, Leeren, Grundlage, Kanal, Schalter, Prüfer, Nachweise, Rückbau) |
| `testbranch/function/eanamnese-api/index.ts` | **eine** bereitstellbare, eigenständige Funktionsdatei nur für den Testbranch (erzeugt aus `testbranch/entry.ts` + `src/*` durch `testbranch/build.sh`) |
| `testbranch/verify.sh`, `gen_sql.py`, `gen_check.py` | erzeugen die Testbranch-Dateien und prüfen sie lokal gegen eine leere, Supabase-ähnliche Wegwerf-Datenbank |
| `RUNBOOK.md` | spätere Aktivierung, Betrieb, Störfälle |
| `sql/001_ea_selfservice.sql.txt` | migrationsfähiges SQL (wiederholbar einspielbar); `.sql.txt`, damit kein Werkzeug es gegen Live ausführt |
| `src/wire.ts`, `src/schedule.ts`, `src/pricing.ts` | Signatur und Eingabeprüfung, Stichtage, Preise |
| `src/core.ts` | Vorabprüfung, Vertragsübernahme, täglicher Lauf, Zahlungsergebnis, Kündigung |
| `src/rpc_store.ts` | Anbindung an die Datenbankfunktionen (im Betrieb `supabase.rpc` mit Dienstkonto) |
| `src/outbound.ts` | Zahlungsanforderung an eAnamnese, Rechnungs- und Zahlungslink-Mail, USt-IdNr.-Prüfung (VIES) |
| `src/pdf_card.ts` | Kartenrechnung als PDF |
| `src/handler.ts`, `src/edge.ts` | HTTP-Schicht und Einstieg (`serveSelfservice`), interner Lauf `POST …/v1/selfservice/internal/run` |
| `ui/SelfserviceReview.tsx` | minimale Prüfliste (nicht eingebunden) |
| `tests/pg/*` | Tests gegen echte lokale PostgreSQL: `fixture.sql.txt` (Nachbildung der Live-Objekte), `run.sh`, `pg_world.ts`, `pg_test.ts`, `pg_qa_test.ts` (Nachtrag QA), `testbranch_pg_test.ts` (Testbranch-Funktion Ende zu Ende) |
| `tests/*.ts` | schnelle Tests ohne Datenbank (Stichtage, Preise, Signatur, Abläufe mit Arbeitsspeicher-Attrappe, PDF) |

## Tests ausführen

```
cd drafts/eanamnese-selfservice-payment
tests/pg/run.sh                      # echte lokale PostgreSQL 16 (Wegwerf), kein Netz nach außen
deno test --node-modules-dir=none --allow-read --allow-env --allow-net=alixwork.de tests/*.ts
testbranch/verify.sh                 # Testbranch-Dateien 00 → 99 und alle Datenbanktests gegen die Testbranch-Grundlage
testbranch/build.sh                  # Funktionsdatei für den Testbranch neu erzeugen
```

Ergebnis 26.12.2026, Stand gemeinsame QA: **30 von 30** Datenbanktests (gegen die Schema-Nachbildung und ebenso gegen die Testbranch-Grundlage), **45 von 45** Tests ohne Datenbank, bestehende Schnittstellentests unverändert **83 von 83**. Kein Test fehlgeschlagen. (Stand davor: 23 / 40 / 83.) Die unabhängige Prüfung dieses Stands meldete drei Befunde (gespeicherter Stand gab bei bestehender Zuordnung zu früh frei; Sperre gegen Echtdaten fehlte in drei Testbranch-Dateien; Tabellenrechte erst in Datei 04 entzogen) – alle drei behoben und mit Tests belegt.

### Was echt ist und was Attrappe

| Ebene | Stand |
|---|---|
| SQL-Funktionen, Auslöser, Richtlinien, Rechte | **echt ausgeführt** in lokaler PostgreSQL 16 (Live läuft 17.6) |
| Tabellen, Standardwerte, Eindeutigkeiten, Prüfbedingungen | **Nachbildung** aus dem Live-Katalog (26.12.2026); nur benötigte Tabellen |
| Bestehende Funktionen (`assign_invoice_number`, `next_case_number`, `next_document_number`, `gobd_invoice_guard`, `finance_overdue_items`, `collect_sync_customer`, `has_role`, …) | **wortgleiche Kopien** der Live-Rümpfe; als STUB markiert: `gobd_period_state`, `user_tenant_codes`, `has_tenant_access`, `can_use_fibu_light`, `tenant_scope_id_ok` |
| HTTP-Schicht, Signatur, Ablauf, Datenbankanbindung, PDF, Mailtexte | echter Entwurfscode |
| eAnamnese-Gegenstelle, Stripe, Mailanbieter, VIES | **Attrappen** (die Gegenstellen-Attrappe prüft die Signatur); kein Netz |
| `src/edge.ts` (Verdrahtung mit `supabase.rpc`, Resend, VIES) | Aufbau der Abhängigkeiten über die Testbranch-Funktion ausgeführt; Resend- und VIES-Aufruf selbst **nicht ausgeführt** |
| Testbranch-Funktion (`testbranch/entry.ts`, gebündelte Datei) | Quelle Ende zu Ende gegen lokale PostgreSQL getestet; gebündelte Datei lokal gestartet (Sicherungen greifen); **im Testbranch selbst nicht bereitgestellt und nicht ausgeführt** – kein Zugriff aus diesem Projekt |
| Prüflisten-Oberfläche | geschrieben, **nicht eingebunden und nicht im Browser geprüft** |

## Verbleibende Risiken, offene Freigaben und Grenzen

1. **Nachweise stammen vom eAnamnese-Server.** AlixWork kann den Besitz der E-Mail-Adresse nicht selbst prüfen; es verlangt datierte, signierte Nachweise und prüft die USt-IdNr. selbst. Ohne USt-IdNr. (Kleinunternehmer) beruht der Firmennachweis auf der Angabe von eAnamnese (Registerauszug/Gewerbeschein/manuelle Prüfung) – fachlich zu bestätigen. VIES bestätigt für deutsche Nummern nur die Gültigkeit, keinen Namen.
2. **Stripe wird von AlixWork nicht abgefragt.** Eine Zahlung gilt als geprüft, wenn das signierte Ereignis zu Vertrag, Monat, Betrag, Währung, Rechnung und einmaliger Zahlungskennung passt. Eine eigene lesende Stripe-Abfrage wäre eine spätere Ergänzung (eigener Schlüssel, eigene Freigabe).
3. **Abgabesperre `karteneinzug`**: erweitert die Prüfbedingung von `zoho_invoices.handed_over_to`. Offene Kartenrechnungen erscheinen damit in bestehenden Ansichten als „abgegeben an eAnamnese Kartenzahlung (Stripe)“. Ob jede Oberfläche die neue Art sauber benennt, ist nicht geprüft.
4. **Bestand antwortet bei Kanalkonflikt mit einem Fehler der Datenbank** (`EA_SELFSERVICE_CONTRACT_EXISTS`), nicht mit einem eigenen Antwortcode – der bestehende Code bleibt unverändert. Eine saubere Meldung wäre eine kleine, eigens freizugebende Änderung.
5. **Kundenanlage von Hand parallel zur Vorabprüfung** wird nicht gesperrt: legt ein Mitarbeiter im selben Augenblick dieselbe Firma an, kann eine Dublette entstehen. Weitere Live-Auslöser auf `customers` (Protokoll) sind nicht nachgebildet.
6. **Kein Weg aus einer dauerhaft ungeklärten Rate:** Bleibt ein Vertragsmonat endgültig unbezahlt (Karte dauerhaft abgelehnt, Erstattung, verlorene Rückbelastung), entsteht bewusst keine weitere Rechnung und kein weiterer Einzug. Wie ein solcher Vertrag beendet, gutgeschrieben oder ins Mahnwesen überführt wird, ist eine Entscheidung nach E6 – technisch gibt es dafür nur die Freigabe der einzelnen Rechnung (`ea_ss_release_hold`) und die Kündigung.
7. **Erstattung/Rückbelastung** bleiben Prüffälle ohne Gutschrift (E6). **Tarifwechsel, Pause, Preisänderung** sind nicht Teil von v1 (E8).
8. **Rechtliches** (AGB, Rabattausweis „5 %“ bei gerundet 5,01 %, Kündigungstermin, sofortige Fälligkeit, B2B-Nachweis) ist nicht geprüft: E1–E4 unten.
9. **Hart gesperrte Buchungsperiode:** fällt das Zahlungsdatum in eine gesperrte Periode, scheitert die Buchung; das Ereignis bleibt bei eAnamnese zur Wiederholung offen.
11. **Feldname `customer_action`** ist als gleichbedeutendes Feld zu `action` umgesetzt (Annahme aus dem Auftrag; der eAnamnese-Entwurf lag hier nicht vor). Meint eAnamnese damit etwas anderes (z. B. einen eigenen Ergebniswert), ist das vor dem Test zu klären.
12. **Testuhr:** Folgemonate entstehen im Test über ein vorgegebenes Datum im Lauf; die Rechnung trägt dann dieses Datum, die Zahlung den echten Zeitpunkt. Im Betrieb gibt es diese Möglichkeit nicht.
13. **Schalter:** `eanamnese_selfservice` kann kein angemeldeter Benutzer setzen (auch kein Super Admin); er wird nur per Migration bzw. Dienstkonto gesetzt. Eine Oberfläche dafür gibt es nicht.
10. PostgreSQL-Version der Tests (16) weicht von Live (17.6) ab; verwendet werden nur Funktionen, die es in beiden gibt.

Offene Entscheidungen: **E1** Rabattausweis (1,00 / 1,50 € = rechnerisch 5,01 %). **E2** Stichtag am Monatsende (Anker Vertragsbeginn). **E3** entschieden am 26.12.2026: `cancel_by` = der spätere Tag aus „Tag vor (Beginn + n − 3 Monate)“ und „letzter Vertragstag − 3 Monate“ (SCHNITTSTELLE 7.4a).
**E4** Rechnung am Stichtag, sofort fällig. **E6** Zuständigkeit und Fristen bei gescheiterter Zahlung, Erstattung, Rückbelastung. **E7** `earliest_contract_start`. **E8** Tarifwechsel/Pause/Preisänderung.
**B4** „3 Kalendermonate gratis“ ist als 3 Vertragsmonate ab Vertragsbeginn umgesetzt.

## Nachtrag 26.12.2026, 20:07 UTC – Betreiberfreigabe der Fassungen, Vertragsnachweis, Widerruf der Zahlungsermächtigung

- Fassungen `EA-B2B-2026-12-26-V1.0` (B2B-Bedingungen) und `EA-KARTE-2026-12-26-V1.0` (Kartenzahlungsermächtigung): vom Betreiber freigegeben,
  **nicht rechtlich geprüft**. Die Texte selbst liegen nicht in AlixWork; AlixWork kennt und prüft nur die Kennungen.
- Je Vertrag legt AlixWork die gemeldeten Fassungen (`documents`) und die selbst berechneten Vertragsdaten (`terms`) ab: Alix Lasers GmbH als
  Vertragspartner und alleiniger Rechnungsaussteller, 19,95 / 29,95 € netto regulär, Direktstart 18,95 / 28,45 € netto für 12 Raten, Gratisstart
  3 + 12, Laufzeitende, `card_data_stored: false`. Bestehende und historische Verträge werden nicht angefasst.
- Widerruf der Zahlungsermächtigung (`POST /payment-authorizations`): Einzugssperre, Prüffall, Protokoll; Vertrag bleibt aktiv, Zahlung bleibt
  offen; keine Erstattung, Mahnung, Kontosperre; kein weiterer automatischer Einzug – auch nach gelöster Sperre nicht.
- Offen: eAnamnese muss `documents` senden und den Widerruf melden (bis dahin `documents_required` aus und im Test T23–T25 nicht belegbar);
  erneute Ermächtigung nach Widerruf ist nicht abgebildet; rechtliche Prüfung der Fassungen liegt nicht vor.


## Nachtrag 26.12.2026, 20:46 UTC – Aussteller je Vertrag: Medi Metropole GmbH für neue Verträge

**Entscheidung des Betreibers:** Für ausschließlich NEUE eAnamnese-Selfservice-Verträge ist **Medi Metropole GmbH, Lilienthalstraße 4,
12529 Schönefeld-Waltersdorf, Deutschland, USt-IdNr. DE353962891, Amtsgericht Charlottenburg HRB 239565 B, support@medi-metropole.de,
+49 30 577 127 42** alleinige Vertragspartnerin, Rechnungsausstellerin, Websitebetreiberin und Auftragsverarbeiterin. Das Stripe-Konto gehört
der Medi Metropole GmbH (nur Einzug); AlixWork ist ihr Rechnungssystem. Bestandsverträge, ihre Abrechnungen, ihre Fassungen und die
Alix-Mandanten bleiben unverändert. Preise, Rabatt, Gratismonate, Laufzeit, Verlängerung und Kündigungsregel sind unverändert.

### Was umgesetzt ist (nur Entwurf, nichts aktiv)

| Punkt | Umsetzung |
|---|---|
| Aussteller je Vertrag | `src/issuer.ts`: `ALIX` (Bestand) und `MM` (neu). Der Aussteller wird bei der Annahme am Vertrag festgeschrieben (`payload.issuer`: Kennung, Name, USt-IdNr., Register, Mandant, Belegquelle, Fassungen). Ein Vertrag ohne dieses Feld ist Bestand. |
| Neue Verträge nur MM | `customer.preflight` und `contract.accepted` verlangen `issuer_code: "MM"`; `contract.accepted` zusätzlich die Fassungen `EA-MM-B2B-2026-12-26-V1.0` und `EA-MM-KARTE-2026-12-26-V1.0`. Fehlt etwas oder passt es nicht zusammen: `422 ISSUER_MISMATCH` – geprüft im Dienst **und** in der Datenbank (`ea_ss_accept`, `ea_ss_resolve_customer`). |
| Unveränderlich | Auslöser `ea_ss_contract_guard`: Aussteller, Mandant, Fassungen, Vertragsdaten und Schlüsselangaben eines Vertrags lassen sich nach der Annahme nicht mehr ändern – auch nicht mit Datenbankrechten. |
| Eigener Mandant | `tenants.code = 'MM'`, Quelle `mm_internal`. Rechnungen: `zoho_invoices.source_system = 'mm_internal'`, `tenant_id` = MM, Aussteller am Beleg. Buchungen tragen denselben Mandanten. Nie `zoho_eu_1`, nie Mandant DE, kein Rückfall. |
| Eigener Kundenbestand | `customers.source_system = 'mm_internal'`. Die Kundenprüfung sieht nur diesen Bestand: ein Alix-Kunde ist für Medi Metropole weder Treffer noch Dublettenverdacht, erscheint in keiner Antwort und in keinem Prüffall und lässt sich auch per Entscheidung nicht zuordnen. Kein Alix-Kunde wird kopiert oder verändert. |
| Eigene Nummernkreise | Kunden: `number_ranges.code = 'mm_customer'` (Präfix `<number_prefix>-KD`). Rechnungen: `invoice_number_ranges` unter `<number_prefix>-JJJJ-MM`, Nummer `RE-<number_prefix>-JJJJ-MM-NNNNNN`. Das Präfix beginnt immer mit `MM` und kann so nie mit Alix-Nummern zusammenfallen. Kreise werden nie stillschweigend angelegt; ohne Kreis keine Rechnung (`NUMBER_RANGE_NOT_RELEASED`). Vergabe in derselben Transaktion wie die Rechnung (lückenlos), Nummer danach gesperrt, Vergabe protokolliert. |
| Freigabe des Ausstellers | `app_settings 'eanamnese_selfservice'` → `issuers.MM = {released: true, number_prefix: …}`. Ohne Freigabe, Mandant und Kundenkreis: `403 ISSUER_NOT_CONFIGURED`, nichts wird geprüft oder angelegt. **Im echten Projekt existiert davon nichts** – der Aussteller ist dort geschlossen. |
| Beleg und Mail | PDF und Absender folgen dem Aussteller des Vertrags (MM: eigene Firmenangaben, `support@medi-metropole.de`, kein Alix-Briefbogen). Nicht gelieferte Angaben (Geschäftsführung, Fax, Steuernummer) stehen nicht auf dem Beleg. |
| Mahnwesen | MM-Rechnungen tragen wie bisher die Kartensperre. Die Freigabe ins bestehende (Alix-)Mahnwesen ist für MM gesperrt (`ea_ss_release_hold` lehnt ab), weil kein eigener Mahnweg eingerichtet ist. |
| Prüfliste | Fälle tragen den Aussteller; MM-Fälle sieht nur Super Admin oder wer für den Mandanten MM freigegeben ist. Vorschläge stammen nur aus dem Kundenbestand des Ausstellers. |
| Kein zweiter Vertrag | Hat ein Studio bereits einen laufenden Vertrag (auch einen Bestandsvertrag), gibt schon die Vorabprüfung keine Zahlung frei (`STUDIO_CONTRACT_EXISTS`) und legt keinen Kunden an; die Vertragsannahme lehnt zusätzlich ab (`STUDIO_CONTRACT_CONFLICT`). |
| Bestand | Verträge ohne Ausstellerfeld laufen unverändert weiter: Mandant DE, Belegquelle `internal`, bestehender Nummernkreis, Alix-Beleg und -Absender, gespeicherte Fassungen. Es entsteht kein neuer Alix-Vertrag; eine alte Alix-Vorabprüfung gibt keine Zahlung mehr frei (`ISSUER_MISMATCH`). |

### Testergebnisse (lokal, künstliche Daten)

| Prüfung | Ergebnis |
|---|---|
| Tests ohne Datenbank (`tests/*.ts`) | 54/54 |
| Datenbanktests (`tests/pg/`, echte SQL-Funktionen) gegen Neuinstallation | 37/37 |
| Dieselben Datenbanktests gegen „bisheriger Testbranch-Stand `ceae0dad2` + Datei 07“ | 37/37 |
| „Stand `ceae0dad2` + Datei 07“ ergibt dieselben 46 Funktionen (Rumpf, Rechte) wie eine Neuinstallation | gleich |
| Datei 07 verändert keine Bestandsdaten (Kunden, Rechnungen, Buchungen, Verträge, Nummernkreise, Mandanten) | byteweise unverändert |
| Bestandsvertrag, mit den alten Funktionen angelegt, nach 07 + 08 | Folgerechnung im Alix-Kreis, Mandant DE; MM-Kreise unbenutzt |
| Dateien 07/08 ohne Testbranch-Markierung bzw. mit mehr als 50 Kunden | brechen ab, ändern nichts |
| Gemeinsamer Preis- und Stichtagsvektor (`schedule`, `cancel_by_rule`) | Fingerabdruck unverändert; MM-Vertragsbeispiele rechnen identisch |

**Produktive Einrichtung:** Abgleich des echten Projekts, der fehlende Schritt (Dateien `prod/P0`–`P2`) und die Betreiberentscheidungen stehen in `PROD_MM_RUNBOOK.md`. Nichts davon ist ausgeführt.

### Blocker für eine produktive Einrichtung der Medi Metropole GmbH (nichts davon ist erfunden oder vorbelegt)

1. **Mandant im echten Mandantenregister:** seit 26.12.2026, 20:51 UTC vorhanden (inaktiv, ohne Quellschlüssel); Zuordnung und Aktivierung über `prod/P1` und `prod/P2`.
2. **Freigegebener Nummernkreis fehlt** (Kunden und Rechnungen). Im Test gilt `MMTEST`; das produktive Präfix und der Startwert sind eine Buchhaltungsentscheidung.
3. **Buchhaltungskonfiguration des Mandanten fehlt:** Erlös- und Debitorenkonten, DATEV-Zuordnung, Benutzerfreigaben (`user_tenant_access`), eigene Artikel. Derzeit werden die drei Tarifartikel (Artikelnummer, Bezeichnung) aus dem gemeinsamen Katalog verwendet.
4. **Angaben auf Geschäftsbriefen:** Geschäftsführung der Medi Metropole GmbH ist nicht gelieferte Pflichtangabe; der Beleg nennt sie deshalb nicht. Steuernummer nicht geliefert (USt-IdNr. liegt vor).
5. **Mailabsender:** `support@medi-metropole.de` ist beim Mailanbieter nicht als Absender eingerichtet; ohne Einrichtung kein Versand. Im Testbranch verlässt ohnehin keine Mail das System.
6. **Briefbogen/Logo** der Medi Metropole GmbH fehlen; der Beleg entsteht ohne Briefbogen.
7. **Mahn- und Forderungsweg** der Medi Metropole GmbH ist nicht eingerichtet (deshalb die Sperre oben).
8. **Übrige Anwendung:** Listen, Auswertungen und Abgleiche der Anwendung kennen die Belegquelle `mm_internal` und Nummernkreis-Perioden mit Präfix noch nicht; vor einer produktiven Einrichtung zu prüfen.
9. **Doppelabrechnung über beide Gesellschaften** erkennt der Kanal nur über die Studio-Kennung (ein laufender Vertrag je Studio, Bindung im Kalendermonatslauf). Ein Abgleich über Kundendaten findet bewusst nicht statt (Mandantentrennung).
10. **Fassungen** `EA-MM-B2B-…` und `EA-MM-KARTE-…` sind nicht rechtlich geprüft; ihr Wortlaut liegt nicht in AlixWork.
