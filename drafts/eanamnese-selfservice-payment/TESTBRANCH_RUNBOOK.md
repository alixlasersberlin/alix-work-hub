# Testbranch-Runbook – gemeinsamer Systemtest eAnamnese ↔ AlixWork (`ea-selfservice-v1`)

Stand 26.12.2026. Gilt **ausschließlich** für den Supabase-Testbranch `uyxxbimnwujctqdjjneg` (Elternprojekt `xmrmkgfgpoundfwhnxfs` = echt).
Im echten Projekt wird nichts davon ausgeführt; dort bleiben alle Schalter aus, bis der gemeinsame Test bestanden ist **und** die freigegebenen
AGB-/Mandatstexte vorliegen.

**Zugriff:** Die Projektwerkzeuge dieses Entwurfs erreichen nur das echte Projekt, nicht den Testbranch. Alle Schritte unten führt deshalb der
Operator mit Zugriff auf den Testbranch aus (Supabase-MCP: `execute_sql`, `deploy_edge_function` – jeweils mit `project_id = uyxxbimnwujctqdjjneg`).
Jede Datei ist dafür eigenständig, nummeriert und wiederholbar. **Keine Datei über `apply_migration` einspielen** (würde sie in die
Migrationsliste des Branchs schreiben); `execute_sql` genügt.

## 0. Warum der Branch `MIGRATIONS_FAILED` zeigt – und was daraus folgt

Der Branch versucht, alle 1.253 Migrationen der Anwendung nachzuspielen. Geprüft im Projektarchiv (nicht im Branch):

- **54 Migrationsdateien legen Zeitpläne an oder rufen per `net.http_post` nach außen; 41 nennen das echte Projekt `xmrmkgfgpoundfwhnxfs` fest im Text.**
  Ein teilweise eingespielter Branch kann deshalb Zeitpläne enthalten, die **Funktionen des echten Projekts** aufrufen (u. a. Monatslauf, Mahnwesen,
  Abgleiche). Das ist vor allem anderen zu prüfen (Schritt 1, Abfragen C–E) und zu entfernen (Datei 01).
- Für den Test wird **nicht** das ganze Anwendungsschema gebraucht, sondern 26 Tabellen und 25 bestehende Funktionen. Datei 02 legt genau diese an
  (Funktionsrümpfe wortgleich zum Stand der echten Datenbank vom 26.12.2026), ohne Kundendaten, Zeitpläne, Aufrufe nach außen oder Geheimnisse.
- Den Status `MIGRATIONS_FAILED` behebt dieses Paket nicht (die Migrationskette der Anwendung bleibt unverändert und wird im Branch nicht erneut
  angestoßen). Für den Test ist er unerheblich, solange SQL und Funktionen im Branch ausführbar sind. **Den Branch nicht zurücksetzen oder neu
  aufbauen lassen** – das würde die Migrationen erneut starten.
- Im Branch bereits vorhandene Funktionen der Anwendung (falls bereitgestellt) **nicht aufrufen**. Im Quelltext nennen neun Funktionsdateien das
  echte Projekt fest (`create-full-backup`, `backup-external-media`, `ph-global-publish-device`, `hollywood-secret-api`, Product-Cloud-Tests);
  die übrigen arbeiten gegen die Datenbank ihrer Umgebung, senden aber echte Mails/SMS, sobald dort Geheimnisse gesetzt wären. Für den Test wird
  **nur** die Funktion aus Schritt 4 gebraucht.

## 1. Bestandsaufnahme (rein lesend)

`testbranch/sql/00_check_readonly.sql.txt` – jede Abfrage einzeln ausführen, Ergebnisse festhalten.

| Abfrage | Erwartung für „Weg A“ (leer) | Sonst |
|---|---|---|
| A Umfang | 0 Tabellen (oder genau die 26 der Grundlage) | viele Tabellen → Weg B |
| B Datenmenge | keine Zeilen | **Stopp**, wenn echte Kundendaten sichtbar sind – nichts ausführen, melden |
| C/D Zeitpläne | pg_cron fehlt oder `cron.job` leer | jede Zeile → sofort Datei 01 |
| E Funktionen mit Bezug zum echten Projekt / HTTP | 0 Zeilen | → Weg B |
| I fremde Tabellen | 0 Zeilen | → Weg B |

- **Weg A** (Schema `public` leer): weiter mit Schritt 2 ab Datei 02.
- **Weg B** (Reste der Anwendungs-Migrationen): zuerst `01_reset_public_testbranch.sql.txt`. Die Datei entfernt alle Zeitpläne des Branchs und legt
  das Schema `public` **dieses Branchs** neu an. Sie bricht ab, sobald mehr als 50 Kunden oder 200 Rechnungen vorhanden sind (Schutz gegen eine
  Verwechslung mit dem echten Projekt). Danach Abfragen A–E wiederholen: alles leer.

## 2. Grundlage und Kanal einspielen (Reihenfolge einhalten)

| # | Datei (`testbranch/sql/`) | Wirkung | Prüfung danach |
|---|---|---|---|
| 1 | `02_baseline.sql.txt` | 26 Tabellen, Auslöser, Richtlinien, 25 bestehende Funktionen, künstliche Stammdaten (Mandanten DE/AT, 3 Tarifartikel, Nummernkreise, Rollen); Abriegelung aller Tabellen | Datei 00, Abfragen G und H → 0 Zeilen; `select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated')` → 0 |
| 2 | `03_selfservice.sql.txt` | inhaltsgleiche Kopie von `sql/001_ea_selfservice.sql.txt`: 40 Funktionen `ea_ss_*`, 3 Auslöser, Richtlinien, 2 Indizes | Datei 00, Abfrage J → `ea_ss_functions = 40` |
| 3 | `04_switch_on_testbranch.sql.txt` | Zeilenschutz auf allen Tabellen; Markierung `ea_ss_testbranch`; Test-Nummernkreise (Kunden `TB-KD-…`, Rechnungen `RE-JJJJ-MM-9xxxxx`); Schalter `enabled` + `collection_enabled` | Ausgabe: beide Schalter `true`, Markierung mit `ref` |
| 4 | `05_test_operator.sql.txt` | künstlicher Super Admin und Admin (ohne Anmeldekonto) für die Prüfliste; enthält die Aufrufbeispiele | – |

Alle vier Dateien sind wiederholbar. **Jede schreibende Datei (01–05, 99) trägt dieselbe Sperre gegen Echtdaten** und bricht bei mehr als 50 Kunden
oder 200 Rechnungen ab, ohne etwas zu ändern. Schon Datei 02 entzieht anonymen und angemeldeten Aufrufern alle Tabellenrechte und schaltet auf
jeder Tabelle den Zeilenschutz ein (lokal nachgewiesen: 0 Tabellenrechte, 0 Tabellen ohne Zeilenschutz).
Lokal nachgewiesen (`testbranch/verify.sh`): Reihenfolge 00 → 99 fehlerfrei, 02/03/04/05 zweimal hintereinander fehlerfrei, und alle 30 Datenbanktests
laufen gegen die so aufgebaute Grundlage.

## 3. Geheimnisse des Testbranchs (nur dort; nie im Chat, nie im Code)

| Name | Wert |
|---|---|
| `EANAMNESE_SS_OWN_ORIGIN` | `https://uyxxbimnwujctqdjjneg.supabase.co` (genau so, ohne Schrägstrich) |
| `EANAMNESE_SS_EA_ORIGIN` | Origin der eAnamnese-**Test**umgebung (https, ohne Schrägstrich) – von eAnamnese schriftlich bestätigt |
| `EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET`, `EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET`, `EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET`, `EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET` | vier **neue, nur für den Test erzeugte** Werte, je mind. 32 Zeichen, alle verschieden; keiner darf einem Wert des echten Projekts gleichen |
| `CRON_SECRET` | neuer Testwert, mind. 32 Zeichen (löst den Lauf von Hand aus) |
| `EA_SS_TESTBRANCH_VIES` | weglassen (Standard: künstliche USt-IdNr., siehe unten) oder `live` für den öffentlichen EU-Dienst |

**Nicht setzen:** `RESEND_API_KEY`, `LOVABLE_API_KEY`, Stripe-, SMS-, Zoho- oder sonstige Schlüssel. Die Testfunktion verwendet keinen davon;
ohne sie kann auch keine andere Funktion des Branchs versehentlich etwas versenden. `SUPABASE_URL` und `SUPABASE_SERVICE_ROLE_KEY` stellt die
Laufzeit des Branchs selbst bereit.

Schlüsselkennungen: Mit `ss-in-production-v1` / `ss-out-production-v1` arbeitet der Test gegen die **echten Tabellen des Testbranchs** (Kunde,
Rechnung mit Nummernkreis, Buchung, Mailprotokoll). Mit `ss-in-sandbox-v1` läuft alles als Simulation (`SBX-…`, keine Rechnung, keine Buchung).
Für den Abrechnungstest verwendet eAnamnese also die Produktionskennungen **mit den Testwerten des Branchs**. Eine im Test signierte Anfrage ist
im echten Projekt wertlos: die Signatur bindet die Origin des Testbranchs, und die Werte sind andere.

## 4. Funktion bereitstellen

Eine Datei: `testbranch/function/eanamnese-api/index.ts` (erzeugt von `testbranch/build.sh`; externe Pakete nur `npm:@supabase/supabase-js@2`
und `npm:pdf-lib@1.17.1`). Bereitstellen im Testbranch als Funktion **`eanamnese-api`**, Einstieg `index.ts`, **`verify_jwt = false`**
(die Anfragen tragen eine eigene Signatur, kein Supabase-Token).

Feste Sicherungen im Code (nicht abschaltbar):

1. arbeitet nur, wenn `SUPABASE_URL` genau der Testbranch ist und `EANAMNESE_SS_OWN_ORIGIN` dieselbe Adresse nennt – im echten Projekt antwortet
   jede Route `503 TESTBRANCH_GUARD`, ohne Datenbank- oder Netzaufruf;
2. arbeitet nur mit der Markierung aus Datei 04;
3. kein Mailanbieter: Mails werden nie versendet (Mailprotokoll trägt `provider_message_id = testbranch-fake-…`);
4. kein Stripe (AlixWork spricht Stripe nie an);
5. ausgehend nur die eAnamnese-Test-Origin (und VIES, falls eingeschaltet);
6. enthält nur die Selfservice-Routen; die Routen des Kalendermonatslaufs antworten `404`.

Prüfen nach dem Bereitstellen (ohne Signatur möglich):

```
GET  https://uyxxbimnwujctqdjjneg.supabase.co/functions/v1/eanamnese-api/v1/selfservice/testbranch/health
→ 200 {"ok":true,"testbranch":true,"ref":"uyxxbimnwujctqdjjneg","database_marker":true,"mail":"fake","stripe":"none","vat_check":"fixture"}
POST …/v1/selfservice/preflights  (ohne Signatur)   → 400 VERSION_UNSUPPORTED
POST …/eanamnese-api/v1/contracts                  → 404
```

`"ok": false` mit `database_marker: false` → Datei 04 fehlt. `503 TESTBRANCH_GUARD` nennt im Feld `fields`, welche Voraussetzung fehlt
(`NOT_TESTBRANCH`, `OWN_ORIGIN`, `EA_ORIGIN`, `CRON_SECRET`, `DATABASE_MARKER`).

### Nur im Test vorhandene Hilfsrouten (beide verlangen `Authorization: Bearer <CRON_SECRET>`)

| Route | Zweck |
|---|---|
| `POST …/v1/selfservice/internal/run` mit `{"dry_run": true}` (Standard) oder `{"dry_run": false, "today": "JJJJ-MM-TT"}` | Lauf von Hand. `today` (nur im Testbranch) lässt den Lauf mit einem vorgegebenen Berliner Datum rechnen: Folgemonat = Vertragsbeginn + 1 Monat, erster Zahltag beim Gratisstart = Vertragsbeginn + 3 Monate |
| `POST …/v1/selfservice/internal/pdf` mit `{"invoice_id": "<uuid>"}` | liefert die Kartenrechnung als PDF zur Sichtprüfung (statt Mailanhang) |

Künstliche USt-IdNr. (Standard, ohne Netz): `DE999999999` gilt als gültig, `DE000000000` als ungültig, jede andere als „nicht prüfbar“
(→ `blocked / COMPANY_NOT_VERIFIED`, Prüfliste). Firmen ohne USt-IdNr. brauchen einen Nachweis `commercial_register`, `trade_license` oder `manual`.

**Zeit im Test:** `contract.accepted` verlangt, dass `contract_start` der heutige Berliner Tag ist. Folgemonate entstehen deshalb über `today` im
Lauf; die eAnamnese-Testumgebung muss den so angeforderten Vertragsmonat annehmen (ggf. dort Testuhr vorstellen). Die Zahlung meldet eAnamnese mit
dem echten Zeitpunkt des Stripe-Testereignisses.

## 5. Gemeinsame Testfälle

Vor und nach jedem Block `06_verify_readonly.sql.txt` Abfrage 1 festhalten; Abfragen 2, 3 und 5 müssen jederzeit 0 Zeilen liefern.
Alle Kennungen und Firmen sind künstlich; Stripe läuft nur im TESTmodus der eAnamnese-Seite.

| # | Fall | Erwartung AlixWork |
|---|---|---|
| T1 | Vorabprüfung Neukunde mit Nachweisen | `allowed`, `customer_created: true`, `preflight_id = event_id`, `verification {email: verified, company: verified}`, Nummer `TB-KD-…`; 1 Kunde |
| T2 | T1 fünfmal wiederholt und parallel; `GET /preflights/{preflight_id}` mit leerer und ohne Idempotenz-Kopfzeile | immer dieselbe Nummer, weiterhin 1 Kunde; GET liefert denselben Stand und ändert nichts |
| T3 | ohne `verification` / fremde E-Mail / 40 Tage alter Nachweis / `company_verified: false` / nicht prüfbare USt-IdNr. | `blocked` (`EMAIL_NOT_VERIFIED`, `COMPANY_NOT_VERIFIED`), Prüffall, kein Kunde; GET bleibt `blocked` |
| T4 | zweites Studio mit derselben Firma / ähnlichem Namen / gleicher Adresse | `blocked` (`CUSTOMER_LINKED_TO_OTHER_STUDIO`, `DUPLICATE_SUSPECTED`), kein zweiter Kunde |
| T5 | Prüffall entscheiden (Datei 05), danach GET und erneutes POST | `allowed` mit der entschiedenen Nummer, keine zweite Anlage; abgelehnt → `blocked / REVIEW_REJECTED` |
| T6 | Direktstart je Tarif: Stripe-Test-Zahlung der 1. Rate (5 % rabattiert), `contract.accepted` | `201`, Rechnung `RE-…-9…` bezahlt, **1** Buchung, Mailprotokoll `sent` mit `testbranch-fake-…`; PDF „BEZAHLT per Karte“ über `internal/pdf` |
| T7 | T6 wiederholt (gleiche `event_id`) und mit geändertem Rumpf | `200 replayed` bzw. `409 IDEMPOTENCY_CONFLICT`; nichts doppelt |
| T8 | `contract.accepted` ohne Vorabprüfung | `201`, `customer_match.review_required`, keine Rechnung, Zahlung gehalten, Prüffall |
| T9 | Gratisstart je Tarif (SetupIntent bei eAnamnese, keine Zahlung) | keine Rechnung, keine Anforderung bis `first_paid_day`; Lauf mit `today` = Start + 3 Monate → 1 reguläre Rechnung, 1 Anforderung |
| T10 | Folgemonat Direktstart: Lauf mit `today` = Start + 1 Monat | 1 Rechnung, **1** Anforderung an eAnamnese (`collection_id = col:<order>:<monat>`); Wiederholung des Laufs ändert nichts |
| T11 | `payment.result succeeded` einmal, wiederholt, parallel, zweite `event_id` zur selben Zahlung | 1 Buchung; `booked` / `replayed` / `already` |
| T12 | `succeeded` mit falschem Betrag, fremder `collection_id`, fremder `invoice_id`, wiederverwendeter Zahlungskennung | `review`, keine Buchung, Prüffall |
| T13 | `requires_action` mit `action` **oder** `customer_action` (gültig; fremde Origin; abgelaufen; über 168 h; beide Felder widersprüchlich) | gültig: 1 Mail-Protokollzeile, `action.delivery: sent`; sonst `400`; zweiter anderer Link zur selben Zahlung → `ACTION_LINK_REPEATED`, keine zweite Mail, Prüffall; danach `succeeded` → `booked` |
| T14 | `uncertain`, später `succeeded` | `recorded/hold` + Prüffall; keine neue Anforderung; danach `booked` |
| T15 | eAnamnese beantwortet eine Anforderung nicht und meldet beim Abgleich `404` | Anforderung `hold` + Prüffall; nach „erneut senden“ dieselbe `collection_id` |
| T16 | `failed`, `failed + not_created`, `refunded`, `disputed` → `dispute_won` | nur Zustände/Prüffälle; keine Mahnung, keine zweite Anforderung, Rechnung und Buchung unverändert |
| T17 | **Vormonat ungeklärt:** nach `failed` / `requires_action` / `uncertain` / `refunded` den Lauf mit `today` = nächster Stichtag | `blocked / PREDECESSOR_UNRESOLVED`, keine Rechnung, keine Nummer, keine Anforderung, Prüffall `ctr:<order>`; nach späterem `succeeded` genau eine neue Rechnung |
| T18 | **Manuelle Sperre** (`ea_ss_hold … 'set'`, Datei 05), dann Lauf | `blocked / CONTRACT_HOLD`; `GET /contracts/{order}` zeigt `collection_hold: true`; Rechnungen, Buchungen, Kunde unverändert; Protokollzeile; nach `release` läuft es weiter |
| T19 | **Rückstau:** Lauf mit `today` = Start + 3 Monate ohne Zwischenläufe (Direktstart) | `blocked / BACKLOG_REVIEW`, nichts nachberechnet, Prüffall `ctr:<order>` |
| T20 | Sandbox-Schlüssel: T1, T6, T10, T11 | Nummern `SBX-…`; Zähler der echten Tabellen unverändert |
| T21 | Kündigung zur Laufzeitgrenze; außerhalb der Frist. Beispiel Gratisstart 30.11.2026: `min_term_end` 29.02.2028, `cancel_by` 29.11.2027; Monatsende nach neuer Regel (SCHNITTSTELLE 7.4a): Direktstart 31.12.2026 → `cancel_by` 30.09.2027, Zugang 30.09.2027 angenommen, 01.10.2027 abgelehnt | `200` bzw. `422 CHANGE_REQUIRES_REVIEW` |
| T22 | offene Kartenrechnung nach `failed`: Abfrage 5 in Datei 06; Einfügen einer Mahnposition von Hand | 0 Zeilen; Einfügen scheitert mit `EA_SS_CARD_COLLECTION_HOLD` |

Bestanden ist der Test, wenn alle Fälle wie erwartet enden, Abfragen 2/3/5 der Datei 06 durchgehend 0 Zeilen liefern, `mails_not_fake = 0`
bleibt und eAnamnese für jede Zahlung genau einen Stripe-TEST-PaymentIntent je `collection_id` bzw. je Checkout nachweist.

### Nachtrag: Fassungen und Widerruf (Betreiberfreigabe 26.12.2026, nicht rechtlich geprüft)

| Nr. | Fall | Erwartung |
|---|---|---|
| T23 | `contract.accepted` mit `documents` (`EA-B2B-2026-12-26-V1.0`, `EA-KARTE-2026-12-26-V1.0`); danach `GET /contracts/{order_id}` | `201`; `contract.documents` wie gemeldet; `contract.terms.invoice_issuer` = `Alix Lasers GmbH`, Preise 1995/1895 bzw. 2995/2845 (netto, Cent), Gratisstart `free_months` 3 |
| T24 | wie T23 mit anderer Kennung; zusätzlich mit `documents_required = true` (Datei 04, Schalterzeile) ohne `documents` | jeweils `422 CONTRACT_TERMS_MISMATCH [documents]`; kein Vertrag, keine Rechnung |
| T25 | `POST /payment-authorizations` zu einem Vertrag mit offener Folgerate; zweimal senden; danach `internal/run` für den Folgemonat | `200`, zweites Mal `replayed: true`; Stand `payment_authorization: revoked`, `collection_hold: true`, Vertrag `active`; Lauf `blocked` / `CONTRACT_HOLD`; keine neue Zahlungsanforderung; Prüffall `ctr:<order_id>` mit `AUTHORIZATION_REVOKED`; offene Rechnung unverändert |

## 6. Rückbau

`99_teardown.sql.txt` (Kanal aus, Markierung weg → Funktion antwortet `503`), Funktion `eanamnese-api` im Testbranch löschen, Geheimnisse löschen.
Vollständiges Leeren: Datei 01.

## 7. Nicht Teil dieses Tests

Echtes Projekt, echter Mailversand, Stripe-Livemodus, Zeitplan, bestehender Kalendermonatslauf, Tarifwechsel/Pause, Gutschrift/Erstattung durch
AlixWork, Prüflisten-Oberfläche im Browser. Die spätere Aktivierung folgt `RUNBOOK.md` mit eigenen Freigaben.
