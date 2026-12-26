# Produktiv-Runbook – Medi Metropole GmbH als Aussteller neuer Selfservice-Verträge (Stand 26.12.2026, 21:30 UTC)

**Stand 21:40 UTC: Abschnitte 1–5 beschreiben den Stand VOR der Ausführung; ausgeführt sind inzwischen Migration 001, P1, P2 (Betreiber) und P3 samt Bereitstellung (Abschnitt 6).**
Ursprünglicher Vermerk: Nichts in diesem Dokument ist ausgeführt. Im echten Projekt `xmrmkgfgpoundfwhnxfs` wurde ausschließlich gelesen (Schemaabgleich, keine
Testvorgänge, keine Zahlung, keine Rechnung, keine Mail). Alle Dateien liegen als `.sql.txt` im gesperrten Entwurfsordner.
Grundsatz: jede Route und jede Datenbankfunktion ist geschlossen, solange der Aussteller nicht vollständig und eindeutig zugeordnet ist –
es gibt keinen Rückfall auf Alix Deutschland.

## 1. Lesender Abgleich des echten Projekts (26.12.2026, 21:15–21:17 UTC)

| Prüfung | Ergebnis |
|---|---|
| Mandant `MM` | genau einer: Kennung `ecf3e000-9699-4fef-a2b3-000235dee183`, „Medi Metropole – eAnamnese“, Firma `Medi Metropole GmbH`, USt-IdNr. `DE353962891`, Lilienthalstraße 4, 12529 Schönefeld-Waltersdorf, **inaktiv**, „Zoho Quelle“ **leer**, Steuernummer **leer**, Bankverbindung leer |
| Von der Kanal-Migration benötigte Spalten (256 in 26 Tabellen) | alle vorhanden |
| Von der Kanal-Migration benötigte bestehende Funktionen (25) | alle vorhanden |
| Tarifartikel `EA-TERM-PLUS`, `EA-ANAM-PLUS`, `EA-PRO` (Quelle `manual`, aktiv) | 3 von 3 |
| Selfservice-Kanal | **nicht eingespielt**: 0 Funktionen `ea_ss_*`, kein Schalter-Eintrag, 0 Zeilen des Kanals |
| Kunden / Rechnungen der Quelle `mm_internal`, Nummern mit `MM…` | 0 / 0 / 0 – keine Kollision |
| Kundennummernkreis `mm_customer` | fehlt |
| Rechnungsnummernkreise mit Präfix | Muster ist im Bestand bereits üblich (`RA-2026-12`); für `MM…` keiner vorhanden |
| Benutzerfreigaben für den Mandanten `MM` | 0 |
| Bestehende Zuordnung Quelle → Mandant (`source_to_tenant_code`) | **fällt für jede unbekannte Quelle auf `DE` zurück** – siehe Abschnitt 2, Schritt P1 |

## 2. Der konkret fehlende Produktivschritt – in dieser Reihenfolge

| # | Schritt | Datei | Wirkung | Kontrolle |
|---|---|---|---|---|
| 1 | Kanal-Migration | `sql/001_ea_selfservice.sql.txt` über das Migrationswerkzeug (eigene Freigabe) | 46 Funktionen, 4 Auslöser, Richtlinien, 2 Indizes, erweiterte Prüfregel der Abgabeart (`karteneinzug`). **Kein Schalter, kein Zeitplan, keine Daten.** Ohne Schalter-Eintrag antwortet alles `ENVIRONMENT_DISABLED` | `prod/P0_readonly_check.sql.txt`, Abfrage 2: `ea_ss_functions = 46`, `switch_entry` leer |
| 2 | **P1 – Zuordnung und Nummernkreise** | `prod/P1_mm_tenant_config.sql.txt` | setzt am vorhandenen Mandanten den eigenen Quellschlüssel `mm_internal`; legt Kundennummernkreis und 24 Monats-Rechnungskreise an. Mandant bleibt inaktiv, Aussteller geschlossen | Ausgabe: `issuer_state… = ISSUER_NOT_RELEASED`; P0 Abfragen 1, 3, 6 |
| 3 | P2 – Mandant aktivieren, Aussteller freigeben | `prod/P2_mm_release.sql.txt` | `is_active = true`, Freigabe `issuers.MM`. **Kanal bleibt AUS** | Ausgabe: `configured = true`, `enabled = false`, `collection_enabled = false`, 0 Kunden, 0 Rechnungen |
| 4 | Dienst und Live-Schaltung | – | nicht Teil dieser Lieferung, siehe Abschnitt 4 | – |

**Warum Schritt P1 zwingend ist (Befund des Abgleichs):** Die Anwendung ordnet Kunden und Belege über `tenants.zoho_source_system` einem Mandanten zu
(Mandantenfilter, Zugriffsprüfungen, `source_to_tenant_code`). Das Feld heißt „Zoho Quelle“, ist aber der allgemeine Quellschlüssel. Solange
der Mandant `MM` dort leer ist, würde ein Beleg der Quelle `mm_internal` von der bestehenden Zuordnung als **`DE` (Alix Germany)** gewertet.
P1 trägt deshalb den eigenen Schlüssel `mm_internal` ein – kein Zoho-Bezug, keine Verbindung zu `zoho_eu_1`. Die Datenbankfunktionen des Kanals
verlangen genau diese Zuordnung und bleiben sonst geschlossen (`ISSUER_TENANT_MISSING`).

P1 und P2 brechen ab, ohne etwas zu ändern, wenn: die Betreiberentscheidungen nicht eingetragen sind; es nicht genau einen Mandanten `MM` mit
der oben genannten Kennung, Firma und USt-IdNr. gibt; die Kanal-Migration fehlt; das Präfix im Bestand vorkommt; eine Testbranch-Markierung
vorhanden ist. Lokal an einer Nachbildung geprüft (`prod/verify_local.sh`): Abbruch ohne Entscheidungen, wiederholbar, andere Mandanten und
deren Nummernkreise byteweise unverändert, nach P2 Kanal weiterhin aus.

## 3. Zwingende Betreiberentscheidungen (nichts davon ist vorbelegt oder erfunden)

| # | Entscheidung | Wo sie eingetragen wird | Ohne sie |
|---|---|---|---|
| E-MM-1 | **Nummernpräfix** der Medi Metropole GmbH (beginnt mit `MM`, A–Z/0–9, höchstens 12 Zeichen). Ergibt Kunden `<Präfix>-KD-JJJJ-NNNNN` und Rechnungen `RE-<Präfix>-JJJJ-MM-N…` | P1, `v_prefix` | P1 bricht ab |
| E-MM-2 | **Startwert und Stellenzahl** der laufenden Rechnungsnummer je Monat | P1, `v_invoice_start`, `v_invoice_digits` | P1 bricht ab |
| E-MM-3 | **Erster Rechnungsmonat** (angelegt werden 24 Monate; Folgemonate vorab nachlegen – ohne Kreis des Monats entsteht keine Rechnung) | P1, `v_first_month` | P1 bricht ab |
| E-MM-4 | **Bestätigung der Freigabe** (wörtlich `MEDI-METROPOLE-FREIGEBEN`) | P2, `v_confirm` | P2 bricht ab |
| E-MM-5 | **Steuernummer** der Medi Metropole GmbH: im Mandantenstammsatz leer. Auf der Rechnung steht die USt-IdNr.; ob zusätzlich die Steuernummer geführt werden soll, entscheidet die Buchhaltung | Mandantenstammsatz | Rechnung nennt nur die USt-IdNr. |
| E-MM-6 | **Geschäftsführung** (Pflichtangabe auf Geschäftsbriefen): nicht geliefert, steht daher nicht auf dem Beleg | `src/issuer.ts` (`director`) | Angabe fehlt auf dem Beleg |
| E-MM-7 | **Buchhaltungskonfiguration**: Erlös-/Debitorenkonten und DATEV-Zuordnung des Mandanten, eigene Artikel oder Mitnutzung der drei Tarifartikel des gemeinsamen Katalogs, Benutzerfreigaben für den Mandanten (derzeit 0) | Buchhaltung / Mandantenverwaltung | Belege sind dem Mandanten zugeordnet, aber nicht kontiert; niemand außer mandantenübergreifenden Rollen sieht ihn |
| E-MM-8 | **Mailabsender** `support@medi-metropole.de` beim Mailanbieter einrichten (Domain-Nachweis) | Mailanbieter | kein Rechnungsversand im Namen der Medi Metropole GmbH |
| E-MM-9 | **Briefbogen/Logo** | – | Beleg ohne Briefbogen |
| E-MM-10 | **Mahn- und Forderungsweg** der Medi Metropole GmbH | – | Rechnungen bleiben in der Kartensperre; Freigabe ins bestehende Mahnwesen ist gesperrt |

## 4. Warum die Live-Schaltung damit noch nicht sicher ist (bewusst nicht durchgesetzt)

1. **Der Dienst ist im echten Projekt nicht angeschlossen.** Die Funktion `eanamnese-api` enthält keine Selfservice-Route; die Testbranch-Datei
   verweigert außerhalb des Testbranchs jede Arbeit. Die Übernahme von `src/` in die echte Funktion, ihre Geheimnisse (vier Signaturschlüssel,
   eAnamnese-Origin, eigene Origin) und der tägliche Lauf sind eigene Schritte mit eigener Freigabe. Ob die Geheimnisse vorhanden sind, wurde nicht geprüft.
2. **Die Schalter des Kanals** (`enabled`, `collection_enabled`) setzt keine dieser Dateien.
3. **Kein gemeinsamer Lauf hat je stattgefunden.** Die Regeln sind lokal gegen eine Nachbildung des Schemas geprüft (54 + 37 Tests), der Abgleich
   mit dem echten Projekt ist rein statisch. Ungeprüft im echten Projekt sind insbesondere: das Zusammenspiel der vorhandenen Beleg-Auslöser
   (GoBD-Sperre, Mandantensperre, ALIX-COLLECT-Abgleich) mit Belegen der neuen Quelle, die Signaturprüfung mit eAnamnese, der Mailversand.
4. **Übrige Anwendung:** Listen, Auswertungen, Steuer- und DATEV-Auswertungen kennen die Quelle `mm_internal` erst über den Mandantenfilter aus P1;
   einzelne Stellen werten Quellen fest aus (z. B. die Zuordnung mit Rückfall auf `DE`, die für unbekannte Quellen gilt, bis P1 gelaufen ist).
5. **Entscheidungen E-MM-5 bis E-MM-10** sind offen; die Fassungen `EA-MM-B2B-…`/`EA-MM-KARTE-…` sind nicht rechtlich geprüft.

## 5. Rücknahme

- Aussteller schließen: im Schalter-Eintrag `issuers.MM.released` auf `false` → neue Vorgänge `403 ISSUER_NOT_CONFIGURED`.
- Mandant wieder inaktiv setzen → `ISSUER_TENANT_MISSING`. Vergebene Nummern und Belege bleiben (GoBD); Kreise werden nie gelöscht.
- Bestandsverträge der Alix Lasers GmbH sind von keinem Schritt betroffen.


## 6. Produktiver Anschluss (26.12.2026, 21:26–21:40 UTC) – ausgeführt, Kanal weiterhin AUS

Vom Betreiber bestätigt ausgeführt: Migration 001 (46 Funktionen), P1 (Präfix `MMEA`, Start 1, 5 Stellen, ab 2026-12-01, 24 Monate), P2.
Lesend nachgeprüft: Mandant `MM` aktiv mit Quelle `mm_internal`; `ea_ss_issuer`/`ea_ss_accept` in der Datenbank byteweise gleich dem Stand `9cec80bd`
(md5 der Funktionsrümpfe verglichen); 0 Selfservice-Einträge, 0 Kunden/Rechnungen `mm_internal`, kein Zeitplan des Kanals.

### 6.1 Was jetzt im echten Projekt liegt

| Teil | Stand |
|---|---|
| Route | `…/functions/v1/eanamnese-api/v1/selfservice/*` in der bestehenden Funktion `eanamnese-api` (Ordner `selfservice/`, Einstieg `entry.ts`); alle anderen Routen unverändert (unsignierter Aufruf `v1/production/health` → 401 wie zuvor) |
| P3 (`prod/P3_connect.sql.txt`, als Migration ausgeführt) | Geschäftsführung „Huong Tran“ im Aussteller-Snapshot (`ea_ss_issuer`, `ea_ss_accept`); `documents_required = true`; die zunächst mitgeschriebene Versandfreigabe wurde per Folgemigration wieder entfernt (Entscheidung nur über P6); bricht ab, wenn ein Schalter nicht AUS ist |
| Schalter | `enabled = false`, `collection_enabled = false` – unverändert |
| Antwort ohne vollständige Einrichtung | jede Selfservice-Route `503 NOT_CONFIGURED` (geprüft: unsignierter Aufruf → 503) |
| Sandbox-Schlüssel | im echten Projekt nicht hinterlegbar (keine Simulation in der echten Datenbank) |
| Mail | nur Absender `Medi Metropole GmbH <support@medi-metropole.de>`; Domain `medi-metropole.de` ist beim Mailanbieter bestätigt (gelesen 21:35 UTC); ohne Archivkopie an eine Alix-Adresse; jeder andere Absender wird endgültig abgelehnt |
| Ausgehend | nur an die eingetragene eAnamnese-Origin und VIES |
| Zeitplan | keiner angelegt; `internal/run` rechnet standardmäßig nur vor |

### 6.2 Schlüssel – Namen und Zuordnung (keine Werte)

| Richtung | Name in AlixWork (Project Settings → Secrets) | Key-Id im Kopf `X-EA-SS-Key-Id` | Rolle bei eAnamnese |
|---|---|---|---|
| Eingang eAnamnese → AlixWork | `EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET` | `ss-in-production-v1` | Signierschlüssel für alle Aufrufe an `…/eanamnese-api/v1/selfservice/*` |
| Ausgang AlixWork → eAnamnese | `EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET` | `ss-out-production-v1` | Prüfschlüssel der eAnamnese-Funktion `selfservice-alixwork-collect` (`/payment-collections`) |

Je mindestens 32 Zeichen, verschieden voneinander und von `EANAMNESE_PRODUCTION_HMAC_SECRET`, `EANAMNESE_SANDBOX_HMAC_SECRET`, `CRON_SECRET`
(sonst bleibt die Route geschlossen). Feste Origin, mit der eAnamnese signieren muss: `https://xmrmkgfgpoundfwhnxfs.supabase.co`.
Hinweis: 98 von 100 Geheimnisplätzen sind belegt – genau diese zwei passen noch.

### 6.3 Reihenfolge bis zum Einschalten

1. Beide Schlüssel auf beiden Seiten hinterlegen (6.2).
2. `prod/P6_mail_decision.sql.txt` mit der ausdrücklichen Versandentscheidung (automatisch oder manuell) ausführen.
2a. `prod/P4_ea_origin.sql.txt` mit der von eAnamnese bestätigten Produktiv-Origin ausführen.
3. Bereitschaft lesen: `POST …/eanamnese-api/v1/selfservice/internal/readiness` mit dem Zeitplan-Geheimnis → `ready: true`, `missing: []` (liefert nur Namen und Ja/Nein).
4. eAnamnese: SCA/SetupIntent, Stripe-Live-Webhook und Versand der Felder `issuer_code = "MM"` und `documents` bestätigt.
5. Prüfliste: Seite `ui/SelfserviceReview.tsx` ist noch nicht in die Anwendung übernommen – ohne sie können Prüffälle nur über die Datenbankfunktionen entschieden werden.
6. Erst dann `prod/P5_switch_on.sql.txt` (Kanal und Einzug getrennt bestätigt). Der tägliche Lauf braucht danach einen eigenen, ausdrücklich freigegebenen Zeitplan.

Offen: Kontierung/DATEV (Buchhaltung), Steuernummer, Archivierung des Rechnungs-PDF im Belegarchiv (der Versand hängt das PDF an, legt es aber noch nicht ab).

Hinweis zu anderen Umgebungen: die Migration `20261226213310…` setzt voraus, dass 001, P1 und P2 dort bereits von Hand eingespielt sind, und bricht sonst ab; die Folgemigration ist tolerant.

## 7. Gegenstelle, Zahlungsseite, Versand und täglicher Lauf (26.12.2026, 22:10–22:30 UTC) – ausgeführt, Kanal und Einzug weiterhin AUS

| Was | Wert / Stand |
|---|---|
| API der Gegenstelle (`ea_origin`) | `https://miimguxbfmzbayledlrm.supabase.co`, Pfad fest im Code `/functions/v1/selfservice-alixwork-collect/payment-collections[/{collection_id}]` |
| Öffentliche Zahlungsseite (`payment_link_origin`, `payment_link_path`) | `https://www.eanamnese.de` + `/studio-zahlung`, Kennung nur im Fragment `#z=<uuid>.<token>` (Token URL-sicher, 32–512 Zeichen) |
| Trennung | Die API-Origin, jede Supabase- und jede Lovable-Adresse werden als Zahlungslink-Host abgelehnt; kein Port, keine Zugangsdaten, keine Query |
| Versand (`mail.MM`) | automatisch als `Medi Metropole GmbH <support@medi-metropole.de>`, Antwortadresse gleich, ohne Alix-Kopie (Entscheidung des Betreibers; ersetzt P6) |
| Täglicher Lauf | Zeitplan `eanamnese-selfservice-daily` (`0 3,4 * * *` UTC, Bedingung Stunde 05 Europe/Berlin und Kanal eingeschaltet) → `…/selfservice/internal/run` mit `dry_run:false`. Bei ausgeschaltetem Kanal kein Aufruf; die Funktion antwortet zusätzlich mit `skipped`. Kein Probeaufruf erfolgt. |
| Schalter | `enabled = false`, `collection_enabled = false`, `documents_required = true` – unverändert |

Dateien: `prod/P4_ea_origin.sql.txt` (ausgeführt), `prod/P7_daily_run.sql.txt` (ausgeführt), `prod/P6_mail_decision.sql.txt` (nur noch für eine spätere Änderung).
`P5_switch_on.sql.txt` verlangt jetzt zusätzlich die eingetragene Zahlungsseite.

Noch fehlend (Bereitschaft `missing`): `EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET`, `EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET` (Abschnitt 6.2). Danach 6.3 Punkt 3–6.
Nicht von AlixWork prüfbar: Verifizierung der Absenderdomain medi-metropole.de beim Mailanbieter (vom Betreiber bestätigt), SCA und Stripe-Live-Webhook auf der eAnamnese-Seite.

## 8. Schlüssel aus dem Tresor (26.12.2026, 22:16–22:30 UTC) – ausgeführt, Kanal und Einzug weiterhin AUS

Die 100 Geheimnisplätze der Funktionen sind belegt. Beide Kanalschlüssel liegen deshalb im Tresor (Supabase Vault) unter genau den Namen aus 6.2.
- Migration `ea_ss_channel_secrets()`: liest nur diese zwei fest eingebauten Namen, ohne Parameter; `SECURITY DEFINER`, `search_path = ''`,
  Ausführung nur `service_role` (PUBLIC, anon, authenticated entzogen), zusätzlich Rollenprüfung in der Funktion. Keine allgemeine Tresor-Lesefunktion.
- `selfservice/entry.ts`: Umgebung vor Tresor; Tresorwerte nur für die Dauer einer Anfrage, kein Zwischenspeicher, nie in Ausgabe oder Protokoll.
  Bereitschaft prüft wie bisher Länge (≥ 32), Verschiedenheit und Abgrenzung zu den Schlüsseln anderer Kanäle und nennt nur Namen, Quelle (`env`/`vault`) und Ja/Nein.
- Statisch geprüft: beide Namen im Tresor vorhanden, Rechte der Funktion. Nicht geprüft (bewusst, ohne Auslesen nicht möglich): Länge und Verschiedenheit der Werte –
  das zeigt erst die Bereitschaftsabfrage (6.3 Punkt 3).
