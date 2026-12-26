# eAnamnese Selfservice-Zahlung – AlixWork-Seite (Stand 26.12.2026, Umsetzung im gesperrten Entwurfsordner)

**Status: vollständig umgesetzt und lokal gegen eine echte PostgreSQL getestet – nicht aktiv, nicht bereitgestellt, keine Migration eingespielt,
kein Schalter, kein Zeitplan.** Dieser Ordner liegt außerhalb von `supabase/functions` und `supabase/migrations`; kein Werkzeug baut oder
führt ihn gegen die Live-Umgebung aus. Für die Umsetzung wurden Struktur und Funktionsrümpfe der Live-Datenbank **rein lesend** übernommen
(keine Kundendaten); geschrieben wurde nichts.

Rollen: Vertragspartner und alleiniger Rechnungsaussteller ist die **Alix Lasers GmbH** über AlixWork. eAnamnese liefert Verträge und führt
die Kartenzahlung aus; **Stripe ist ausschließlich Zahlungseinzug** (PaymentIntent/SetupIntent, kein Stripe Billing, keine Stripe-Rechnungen).

## Ablauf

### Betreiberangaben (verbindliche Korrektur 26.12.2026, 19:29 UTC; nur dieser Entwurf)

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
| **Unklarer Ausgang** | `result: uncertain` bzw. unklare Zahlungsanforderung → gehalten + Prüffall; keine erneute Abbuchung, keine Mahnung, keine Kontosperre; erneute Anforderung nur nach Entscheidung, immer mit derselben `collection_id`. | Test „Unklarer Ausgang“ |

## Dateien

| Datei | Inhalt |
|---|---|
| `SCHNITTSTELLE.md` | Schnittstellenvertrag `ea-selfservice-v1` samt additivem Nachtrag 2 – kanonisch für beide Projekte |
| `reference/vectors.json` | 10 feste Referenzbeispiele (Rümpfe, neun Signaturzeilen, Signaturen, Antwortbeispiele), nur künstliche Schlüssel und `example.invalid` |
| `TESTBRANCH_RUNBOOK.md` | Schritte für die gemeinsame, isolierte Testumgebung |
| `RUNBOOK.md` | spätere Aktivierung, Betrieb, Störfälle |
| `sql/001_ea_selfservice.sql.txt` | migrationsfähiges SQL (wiederholbar einspielbar); `.sql.txt`, damit kein Werkzeug es gegen Live ausführt |
| `src/wire.ts`, `src/schedule.ts`, `src/pricing.ts` | Signatur und Eingabeprüfung, Stichtage, Preise |
| `src/core.ts` | Vorabprüfung, Vertragsübernahme, täglicher Lauf, Zahlungsergebnis, Kündigung |
| `src/rpc_store.ts` | Anbindung an die Datenbankfunktionen (im Betrieb `supabase.rpc` mit Dienstkonto) |
| `src/outbound.ts` | Zahlungsanforderung an eAnamnese, Rechnungs- und Zahlungslink-Mail, USt-IdNr.-Prüfung (VIES) |
| `src/pdf_card.ts` | Kartenrechnung als PDF |
| `src/handler.ts`, `src/edge.ts` | HTTP-Schicht und Einstieg (`serveSelfservice`), interner Lauf `POST …/v1/selfservice/internal/run` |
| `ui/SelfserviceReview.tsx` | minimale Prüfliste (nicht eingebunden) |
| `tests/pg/*` | Tests gegen echte lokale PostgreSQL: `fixture.sql.txt` (Nachbildung der Live-Objekte), `run.sh`, `pg_world.ts`, `pg_test.ts` |
| `tests/*.ts` | schnelle Tests ohne Datenbank (Stichtage, Preise, Signatur, Abläufe mit Arbeitsspeicher-Attrappe, PDF) |

## Tests ausführen

```
cd drafts/eanamnese-selfservice-payment
tests/pg/run.sh                      # echte lokale PostgreSQL 16 (Wegwerf), kein Netz nach außen
deno test --node-modules-dir=none --allow-read --allow-env=EA_SS_WRITE_SAMPLE --allow-net=alixwork.de tests/*.ts
```

Ergebnis 26.12.2026 (nach unabhängiger Prüfung, drei Befunde behoben): **23 von 23** Datenbanktests, **40 von 40** Tests ohne Datenbank, bestehende Schnittstellentests unverändert **83 von 83**. Kein Test fehlgeschlagen.

### Was echt ist und was Attrappe

| Ebene | Stand |
|---|---|
| SQL-Funktionen, Auslöser, Richtlinien, Rechte | **echt ausgeführt** in lokaler PostgreSQL 16 (Live läuft 17.6) |
| Tabellen, Standardwerte, Eindeutigkeiten, Prüfbedingungen | **Nachbildung** aus dem Live-Katalog (26.12.2026); nur benötigte Tabellen |
| Bestehende Funktionen (`assign_invoice_number`, `next_case_number`, `next_document_number`, `gobd_invoice_guard`, `finance_overdue_items`, `collect_sync_customer`, `has_role`, …) | **wortgleiche Kopien** der Live-Rümpfe; als STUB markiert: `gobd_period_state`, `user_tenant_codes`, `has_tenant_access`, `can_use_fibu_light`, `tenant_scope_id_ok` |
| HTTP-Schicht, Signatur, Ablauf, Datenbankanbindung, PDF, Mailtexte | echter Entwurfscode |
| eAnamnese-Gegenstelle, Stripe, Mailanbieter, VIES | **Attrappen** (die Gegenstellen-Attrappe prüft die Signatur); kein Netz |
| `src/edge.ts` (Verdrahtung mit `supabase.rpc`, Resend, VIES) | nur typgeprüft, **nicht ausgeführt** |
| Prüflisten-Oberfläche | geschrieben, **nicht eingebunden und nicht im Browser geprüft** |

## Verbleibende Risiken, offene Freigaben und Grenzen

1. **Nachweise stammen vom eAnamnese-Server.** AlixWork kann den Besitz der E-Mail-Adresse nicht selbst prüfen; es verlangt datierte, signierte Nachweise und prüft die USt-IdNr. selbst. Ohne USt-IdNr. (Kleinunternehmer) beruht der Firmennachweis auf der Angabe von eAnamnese (Registerauszug/Gewerbeschein/manuelle Prüfung) – fachlich zu bestätigen. VIES bestätigt für deutsche Nummern nur die Gültigkeit, keinen Namen.
2. **Stripe wird von AlixWork nicht abgefragt.** Eine Zahlung gilt als geprüft, wenn das signierte Ereignis zu Vertrag, Monat, Betrag, Währung, Rechnung und einmaliger Zahlungskennung passt. Eine eigene lesende Stripe-Abfrage wäre eine spätere Ergänzung (eigener Schlüssel, eigene Freigabe).
3. **Abgabesperre `karteneinzug`**: erweitert die Prüfbedingung von `zoho_invoices.handed_over_to`. Offene Kartenrechnungen erscheinen damit in bestehenden Ansichten als „abgegeben an eAnamnese Kartenzahlung (Stripe)“. Ob jede Oberfläche die neue Art sauber benennt, ist nicht geprüft.
4. **Bestand antwortet bei Kanalkonflikt mit einem Fehler der Datenbank** (`EA_SELFSERVICE_CONTRACT_EXISTS`), nicht mit einem eigenen Antwortcode – der bestehende Code bleibt unverändert. Eine saubere Meldung wäre eine kleine, eigens freizugebende Änderung.
5. **Kundenanlage von Hand parallel zur Vorabprüfung** wird nicht gesperrt: legt ein Mitarbeiter im selben Augenblick dieselbe Firma an, kann eine Dublette entstehen. Weitere Live-Auslöser auf `customers` (Protokoll) sind nicht nachgebildet.
6. **Folgerechnung trotz offener Vorrate:** Der Lauf erstellt am nächsten Stichtag die nächste Rechnung, auch wenn die vorige Kartenzahlung gescheitert ist (keine Mahnung, keine Sperre). Ob das gewollt ist, ist zu entscheiden.
7. **Erstattung/Rückbelastung** bleiben Prüffälle ohne Gutschrift (E6). **Tarifwechsel, Pause, Preisänderung** sind nicht Teil von v1 (E8).
8. **Rechtliches** (AGB, Rabattausweis „5 %“ bei gerundet 5,01 %, Kündigungstermin, sofortige Fälligkeit, B2B-Nachweis) ist nicht geprüft: E1–E4 unten.
9. **Hart gesperrte Buchungsperiode:** fällt das Zahlungsdatum in eine gesperrte Periode, scheitert die Buchung; das Ereignis bleibt bei eAnamnese zur Wiederholung offen.
11. **Zahlungslink je Link, nicht je Zahlung:** liefert eAnamnese zu derselben Zahlung einen neuen Link, geht eine weitere Mail hinaus. Soll die Grenze je Vertragsmonat gelten, ist das zu entscheiden.
12. **`BACKLOG_REVIEW` ohne Prüffall:** fehlen zwei oder mehr Vertragsmonate (z. B. Kunde erst nach über einem Monat bestätigt), rechnet der Lauf bewusst nichts nach; dafür gibt es noch keinen Eintrag in der Prüfliste und keinen Entscheidungsweg – die bezahlte erste Rate bliebe gehalten.
13. **Schalter:** `eanamnese_selfservice` kann kein angemeldeter Benutzer setzen (auch kein Super Admin); er wird nur per Migration bzw. Dienstkonto gesetzt. Eine Oberfläche dafür gibt es nicht.
10. PostgreSQL-Version der Tests (16) weicht von Live (17.6) ab; verwendet werden nur Funktionen, die es in beiden gibt.

Offene Entscheidungen: **E1** Rabattausweis (1,00 / 1,50 € = rechnerisch 5,01 %). **E2** Stichtag am Monatsende (Anker Vertragsbeginn). **E3** `cancel_by` = Tag vor (Laufzeitende − 3 Monate).
**E4** Rechnung am Stichtag, sofort fällig. **E6** Zuständigkeit und Fristen bei gescheiterter Zahlung, Erstattung, Rückbelastung. **E7** `earliest_contract_start`. **E8** Tarifwechsel/Pause/Preisänderung.
**B4** „3 Kalendermonate gratis“ ist als 3 Vertragsmonate ab Vertragsbeginn umgesetzt.
