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
laufen gegen die so aufgebaute Grundlage (Stand vor dem Nachtrag 2a: 30 Tests und 40 Funktionen; aktuell 37 Tests und 46 Funktionen).

## 2a. Nachtrag „Aussteller je Vertrag“ (Medi Metropole GmbH) – additiv auf dem bereits aufgebauten Testbranch

Betreiberentscheidung 26.12.2026, 20:46 UTC: neue Verträge ausschließlich mit der Medi Metropole GmbH; Bestand unverändert. Der Testbranch ist
bereits aufgebaut und enthält künstliche Testdaten – **kein Reset, keine Grundlage neu einspielen**. Nur diese Schritte, in dieser Reihenfolge:

| # | Schritt | Wirkung | Prüfung danach |
|---|---|---|---|
| 1 | `06_verify_readonly.sql.txt` Abfrage 1 und `09_mm_verify_readonly.sql.txt` Abfrage 1 festhalten | Stand vor dem Nachtrag | – |
| 2 | `07_mm_issuer_delta.sql.txt` | ersetzt bzw. ergänzt 21 Funktionen (`CREATE OR REPLACE`), entfernt 4 alte Funktionssignaturen, legt den Auslöser `trg_ea_ss_contract_guard` an, setzt die Funktionsrechte. **Keine Datenänderung.** Läuft in einer Transaktion | Ausgabe: `new_functions_expect_5 = 5`, `replaced_signatures_expect_4 = 4`, `contract_guard_expect_1 = 1`, `mm_state… = ISSUER_NOT_RELEASED` |
| 3 | `08_mm_testtenant.sql.txt` | legt an, was fehlt: Mandant `MM` („Medi Metropole GmbH (TEST)“, Quelle `mm_internal`), Kundennummernkreis `mm_customer` (`MMTEST-KD-JJJJ-NNNNN`), Rechnungsnummernkreise `MMTEST-JJJJ-MM` (12/2026–12/2029, ab `900001`), Freigabe `issuers.MM` im Schalter-Eintrag | Ausgabe: `mm_issuer.configured = true`, `number_prefix = MMTEST`, `mm_ranges_used = 0`, Mandanten `AT`, `DE`, `MM` |
| 4 | Funktion `eanamnese-api` mit der **neu gebauten** Datei `testbranch/function/eanamnese-api/index.ts` ersetzen (SHA-256 `9203950719c4a4446dd35d24fb396ba6d628aec413defa29740e10264d54a30b`) | Dienst kennt `issuer_code` und den Aussteller je Vertrag | `…/testbranch/health` → `"new_contract_issuer":"MM"` |
| 5 | `09_mm_verify_readonly.sql.txt` | rein lesende Nachweise zur Mandantentrennung | Abfragen 2–7: 0 Zeilen; Abfrage 1: bisherige Testverträge unter `ALIX` |

- **Zwischen Schritt 2 und Schritt 4 keine Tests fahren:** alte Funktion und neue Datenbank passen nicht zusammen (Vorabprüfungen scheitern mit
  `503`). Schritt 2–4 direkt hintereinander ausführen. Bestandsdaten sind in dieser Zeit nicht gefährdet (es wird nichts geschrieben).
- Dateien 07 und 08 tragen die Sperre gegen Echtdaten (mehr als 50 Kunden oder 200 Rechnungen → Abbruch) **und** verlangen die
  Testbranch-Markierung aus Datei 04 – ohne sie brechen sie ab, ohne etwas zu ändern. Beide sind wiederholbar.
- Datei 04 darf weiterhin wiederholt werden: sie überschreibt nur die beiden Schalter und lässt die Freigabe des Ausstellers stehen.
- Die bereits vorhandenen künstlichen Testverträge laufen als **Bestand (Alix Lasers GmbH)** weiter: Mandant `DE`, Belegquelle `internal`,
  Nummern `TB-KD-…` und `RE-JJJJ-MM-9xxxxx`, gespeicherte Fassungen `EA-B2B-…`/`EA-KARTE-…`. Sie eignen sich als Bestandsprobe (T31).
- eAnamnese muss ab Schritt 4 `issuer_code: "MM"` und die Fassungen `EA-MM-B2B-2026-12-26-V1.0` / `EA-MM-KARTE-2026-12-26-V1.0` senden
  (SCHNITTSTELLE.md, Abschnitt 9). Meldungen ohne diese Felder werden mit `422 ISSUER_MISMATCH` abgelehnt.
- Neuinstallation eines leeren Testbranchs: 02 → 03 → 04 → 05 → 08 (die aktuelle Datei 03 enthält den Nachtrag bereits; 07 ist dann wirkungslos, aber unschädlich).
- Rückbau nur des Ausstellers: im Schalter-Eintrag `issuers.MM.released` auf `false` setzen → neue Vorgänge `403 ISSUER_NOT_CONFIGURED`; bereits
  geschlossene MM-Verträge erhalten dann keine neue Rechnung (`ISSUER_NOT_CONFIGURED`), bestehende Belege bleiben.

Lokal nachgewiesen (`testbranch/verify.sh`): „Stand `ceae0dad2` + Datei 07“ ergibt dieselben 46 Funktionen samt Rechten wie eine Neuinstallation;
Datei 07 lässt Kunden, Rechnungen, Buchungen, Verträge, Nummernkreise und Mandanten byteweise unverändert; ein mit den alten Funktionen
angelegter Vertrag erhält nach 07 + 08 seine Folgerechnung weiter im Alix-Kreis; alle 37 Datenbanktests laufen gegen beide Wege.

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
6. enthält nur die Selfservice-Routen; die Routen des Kalendermonatslaufs antworten `404`;
7. neue Vorabprüfungen und Verträge nur mit `issuer_code: "MM"` und nur mit eingerichtetem Testmandanten (Abschnitt 2a).

Prüfen nach dem Bereitstellen (ohne Signatur möglich):

```
GET  https://uyxxbimnwujctqdjjneg.supabase.co/functions/v1/eanamnese-api/v1/selfservice/testbranch/health
→ 200 {"ok":true,"testbranch":true,"ref":"uyxxbimnwujctqdjjneg","database_marker":true,"mail":"fake","stripe":"none","vat_check":"fixture","new_contract_issuer":"MM"}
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

### Nachtrag 2a: Aussteller Medi Metropole GmbH – geänderte Erwartungen und neue Fälle

**Geänderte Erwartungen** (alle Fälle T1–T25 werden mit `issuer_code: "MM"` und den MM-Fassungen gefahren):

- T1/T2 und alle Fälle mit neuem Kunden: Kundennummer `MMTEST-KD-JJJJ-NNNNN` statt `TB-KD-…`; Kunde mit `source_system = mm_internal`.
- Alle Fälle mit Rechnung: Nummer `RE-MMTEST-JJJJ-MM-9NNNNN`; `zoho_invoices.source_system = mm_internal`, Mandant `MM`.
- `review_id` von Kundenfällen: `cust:MM|<studio_id>`; Entscheidungen der Prüfliste mit dieser Kennung. MM-Fälle listet nur der Super Admin.
- T19 (Freigabe der Kartensperre ins Mahnwesen): für MM-Rechnungen **abgelehnt** („kein Mahnweg eingerichtet“); die Kartensperre bleibt.
- T23: `contract.documents` = MM-Fassungen; `contract.terms.invoice_issuer` = `Medi Metropole GmbH`; `issuer_code: "MM"` in Antwort und Stand.
- T24: andere oder fehlende Fassungen → `422 ISSUER_MISMATCH [documents]` (nicht mehr `CONTRACT_TERMS_MISMATCH`); der Schalter `documents_required` ist dafür nicht mehr nötig.
- PDF (`internal/pdf`): Medi Metropole GmbH, Lilienthalstraße 4, USt-IdNr. DE353962891, HRB 239565 B, support@medi-metropole.de; kein Alix-Bezug, keine Bankverbindung.

| Nr. | Fall | Erwartung |
|---|---|---|
| T26 | Vorabprüfung ohne `issuer_code`, mit `"ALIX"`, mit `"XX"` | je `422 ISSUER_MISMATCH [issuer_code]`; Zähler aus Datei 06 unverändert |
| T27 | `contract.accepted` ohne `issuer_code` / ohne `documents` / mit `EA-B2B-…`+`EA-KARTE-…` / mit `"ALIX"` und Alix-Fassungen | `422 ISSUER_MISMATCH` mit `[issuer_code]`, `[documents]`, `[documents]`, `[issuer_code, documents]`; kein Vertrag, keine gehaltene Zahlung |
| T28 | Vollständiger Direktstart und Gratisstart mit MM (wie T5–T12) | Rechnungen `RE-MMTEST-…` fortlaufend ohne Lücke; Datei 09, Abfragen 2–7 → 0 Zeilen |
| T29 | Mandantentrennung: Firma, E-Mail und USt-IdNr. eines vorhandenen Alix-Testkunden (`TB-KD-…`) als neue MM-Vorabprüfung, einmal mit dessen Kundennummer, einmal ohne | mit Nummer: `blocked` / `CUSTOMER_NONE`, Prüffall ohne Vorschläge; ohne Nummer: `allowed`, **neuer** Kunde `MMTEST-KD-…`; der Alix-Kunde bleibt unverändert und erscheint in keiner Antwort |
| T30 | Prüfliste: `link_existing` eines MM-Falls mit der `customer_id` eines Alix-Testkunden (Datei 05, Aufrufbeispiel) | Fehler „Kunde nicht verwendbar (none)“; keine Zuordnung |
| T31 | Bestandsprobe: zu einem vor dem Nachtrag angelegten Testvertrag `internal/run` für den nächsten Stichtag, danach `payment.result succeeded`; `GET /contracts/{order_id}`; `GET /preflights/{alte preflight_id}` | Rechnung `RE-JJJJ-MM-9xxxxx` (Alix-Testkreis), Mandant `DE`, Belegquelle `internal`; Stand `issuer_code: "ALIX"`, alte Fassungen unverändert; alte Vorabprüfung `blocked` / `ISSUER_MISMATCH` |
| T32 | Studio mit laufendem Bestandsvertrag: neue MM-Vorabprüfung und `contract.accepted` | Vorabprüfung `blocked` / `STUDIO_CONTRACT_EXISTS`, kein neuer Kunde; eine dennoch gesendete Vertragsmeldung `409 STUDIO_CONTRACT_CONFLICT`; Bestandsvertrag und Alix-Kunde unverändert |
| T33 | Fehlender Nummernkreis: `update invoice_number_ranges set status = 'closed' where period = 'MMTEST-<Monat>'`, dann Direktstart | Vertrag `201` mit `invoice.status: pending`, Zahlung gehalten; Lauf `blocked` / `NUMBER_RANGE_NOT_RELEASED`; kein Beleg, keine Alix-Nummer. Nach `status = 'active'` und erneutem Lauf: genau eine bezahlte Rechnung |
| T34 | Aussteller schließen: `issuers.MM.released = false` im Schalter-Eintrag, dann Vorabprüfung und Vertrag | je `403 ISSUER_NOT_CONFIGURED`; nichts angelegt. Danach wieder `true` (Datei 08) |
| T35 | Unveränderlichkeit: `update integration_logs set payload = jsonb_set(payload, '{issuer,code}', '"ALIX"') where event = 'contract' and external_id = '<MM-Vertrag>'` | Fehler `EA_SS_CONTRACT_IMMUTABLE`; Vertrag unverändert |
| T36 | Wiederholung, Parallelität, unklare Zahlung, Widerruf (T13–T18, T25) mit einem MM-Vertrag | wie bisher: genau eine Rechnung und höchstens ein Zahlungseingang je Vertragsmonat, kein neuer Einzug bei Unklarheit |

## 6. Rückbau

`99_teardown.sql.txt` (Kanal aus, Markierung weg → Funktion antwortet `503`), Funktion `eanamnese-api` im Testbranch löschen, Geheimnisse löschen.
Vollständiges Leeren: Datei 01.

## 7. Nicht Teil dieses Tests

Echtes Projekt, echter Mailversand, Stripe-Livemodus, Zeitplan, bestehender Kalendermonatslauf, Tarifwechsel/Pause, Gutschrift/Erstattung durch
AlixWork, Prüflisten-Oberfläche im Browser. Die spätere Aktivierung folgt `RUNBOOK.md` mit eigenen Freigaben.
