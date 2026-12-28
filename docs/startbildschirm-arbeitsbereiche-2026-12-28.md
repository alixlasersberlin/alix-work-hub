# Startbildschirm, Arbeitsbereiche und vereinfachte Buchhaltung – Stand 28.12.2026

Auftrag: Ronny Eitner, 28.12.2026. Umsetzung rein additiv im bestehenden Projekt. Keine Datenbankänderung, keine neue Automatik, kein Versand, keine Buchung.

## 1. Was neu ist

| Neu | Adresse | Inhalt |
|---|---|---|
| Startbildschirm | `/home` | Freigegebener heller Entwurf, fünf Karten, eigene Ansicht ohne Seitenmenü |
| Bereichsseite | `/bereich/<auftraege|buchhaltung|service|mdr|administration>` | Alle Funktionen des Bereichs, die die eigenen Rollen bereits erlauben |
| Buchhaltung – vier Hauptbereiche | `/bereich/buchhaltung/<offene-rechnungen|zahlungsimport|mahnwesen|inkasso>` | Live-Stände (nur lesend) und Verweise auf die bestehenden Funktionen |
| Bereichswechsel | Leiste unter der Kopfzeile | ALIXWORK/Start, Aufträge, Buchhaltung, Service, MDR / CE, Administration (Schloss), „Gesamtes Menü“ |

Routen im Projekt: vorher 1250, nachher 1253 (drei neue, keine entfernt oder geändert).
Nach dem Login führt der normale Einstieg auf `/home` (vorher `/willkommen`). Unverändert: gemerkte Rücksprungziele des Vertriebsportals, der Einstieg über `app.alixwork.de` (Teamkalender), MFA-Schritte, öffentliche Formulare und Portale, alle direkten Links. `/willkommen`, `/start` und `/dashboard` bleiben aufrufbar.

## 2. Zugriffsregeln

- Karten und Bereichswechsel werden ausschließlich aus den bestehenden Rollen berechnet; es werden keine Rechte vergeben, erweitert oder entzogen. Die Seiten selbst behalten ihre bisherigen Zugangsprüfungen und Datenbankregeln.
- Administration: nur mit Rolle „Super Admin“ (ohne Vererbung von „Admin“). Solange Rollen laden oder fehlen, ist alles gesperrt. Gesperrte Karten sind kein Link und nicht per Tastatur erreichbar; der direkte Aufruf von `/bereich/administration` zeigt „Kein Zugriff“.
- Was Nicht-Super-Admins bisher unter OPERATIONS nutzen durften (z. B. Auslieferungsfreigabe, Mailcenter, Benutzer & Rechte für „Admin“), erscheint für sie in der Auftragsverwaltung unter derselben Gruppenüberschrift. Für Super Admins liegen diese Gruppen in der Administration.
- „Gesamtes Menü“ zeigt jederzeit das bisherige vollständige Menü. Favoriten, „Mein Arbeitsplatz“ und KI WATCH arbeiten weiter auf dem vollständigen Menü.

## 3. Menüinventar und Zuordnung

Bestand: 21 Hauptgruppen, 674 Menüeinträge (604 unterschiedliche Adressen). Die Zuordnung steht zentral in `src/lib/start/areas.ts`; ein Test bricht ab, sobald eine Hauptgruppe ohne Zuordnung hinzukommt oder für eine von 26 geprüften Rollenkombinationen ein Eintrag verloren geht oder hinzukommt.

| Hauptgruppe | Untergruppen | Arbeitsbereich | Einträge |
|---|---|---|---|
| REVISION | direkte Einträge | Buchhaltung | 2 |
| VERTRIEB | direkte Einträge | Auftragsverwaltung | 4 |
| GERÄTESPERREN | direkte Einträge | Buchhaltung | 2 |
| MAGIC STATUS | – | Auftragsverwaltung | 1 |
| DASHBOARDS | direkte Einträge | Auftragsverwaltung | 3 |
| DASHBOARDS | direkte Einträge | Administration | 2 |
| ALIXDOCS | direkte Einträge | Auftragsverwaltung | 5 |
| ALIX AI DIENSTE | direkte Einträge | Service | 2 |
| ALIX AI DIENSTE | direkte Einträge | Auftragsverwaltung | 1 |
| ALIX AI DIENSTE | direkte Einträge | Buchhaltung | 1 |
| ALIX AI DIENSTE | Alix Intelligence | Administration | 9 |
| TEAMKALENDER | direkte Einträge | Auftragsverwaltung | 4 |
| TICKETS | direkte Einträge | Service | 5 |
| CAPA 2.0 COCKPIT | direkte Einträge | MDR / CE | 2 |
| KONTAKT | ALIX i-COM, BEWERTUNGEN | Auftragsverwaltung | 50 |
| CUSTOMER CARE | – | Service | 1 |
| VERKAUF | KATALOG, KUNDEN, ARTIKEL, ANGEBOTE, AUFTRÄGE, BONITÄT & FINANZIERUNG, AUFTRAGS STATUS | Auftragsverwaltung | 51 |
| VERKAUF | AFTER SALES | Service | 3 |
| EINKAUF | BESTELLWESEN | Auftragsverwaltung | 10 |
| LAGER & WERKSTATT | LAGERVERWALTUNG | Auftragsverwaltung | 8 |
| LAGER & WERKSTATT | SERVICE & REPARATUR | Service | 20 |
| TOURENPLANUNG | ALIX DISPATCH CENTER, VERSAND | Auftragsverwaltung | 27 |
| BUCHHALTUNG | FIBU LIGHT, DASHBOARD, ANZAHLUNGEN, RECHNUNGEN, RATENZAHLER, MAHNUNGEN, KASSENBUCH & JOURNAL, ANWALTSFÄLLE, STATISTIK, BANK & KONTOAUSZÜGE | Buchhaltung | 138 |
| BUCHHALTUNG | PROVISION MITARBEITER | Auftragsverwaltung | 12 |
| ALIX CONNECT | direkte Einträge | Administration | 21 |
| PRODUCT HUB | direkte Einträge | Auftragsverwaltung | 21 |
| ARTIKEL & PRODUKTE | direkte Einträge | Auftragsverwaltung | 7 |
| OPERATIONS | Einstellungen · Schnittstellen, FREIGABEN, KOMMUNIKATION & VORLAGEN, MAILCENTER, ALIX KI, TEAMKALENDER SETUP, BENUTZER & RECHTE, SICHERHEIT & BETRIEB, AUDIT CENTER, AUSWERTUNGEN, SYSTEM & IMPORT | Administration | 92 |
| OPERATIONS | TICKETS & PORTALE, FEEDBACK & REWARDS | Service | 28 |
| OPERATIONS | PRODUKTION & BESCHAFFUNG, BERATUNG, DOKUMENTE & SIGNATUREN, SOCIAL MEDIA, CMR, LIZENZMANAGEMENT | Auftragsverwaltung | 94 |
| OPERATIONS | SOFTWARE COMPLIANCE, QUALITÄT & COMPLIANCE, ALIX MEDICAL | MDR / CE | 40 |
| OPERATIONS | GOBD COMPLIANCE | Buchhaltung | 8 |

Einträge je Bereich für Super Admin: Auftragsverwaltung 298, Buchhaltung 151, Service 58, MDR / CE 42, Administration 124 (Summe 673 = bisheriges Menü für Super Admin).

Nicht als eigene Funktion vorhanden (nicht nachgebaut): klinische Bewertung, EUDAMED-Anbindung, Behördenkommunikation als eigener Bereich. Vorhanden sind u. a. ISO Audit Center, Konformität (CE/MDR), Risikomanagement (ISO 14971), Technische Dokumentation, Geräteakte, Änderungen/Änderungsfreigabe, CAPA, Software Compliance, Alix Medical.

## 4. Buchhaltung – bestehende Funktionen hinter den vier Kacheln

- Offene Rechnungen: liest die bestehende Abfrage der „Offenen Posten Light“ (eine Rechnungsablage für alle Quellen). Spalten Rechnung, Kunde, Gesellschaft/Quelle, Fälligkeit, Währung, Gesamt, Gezahlt, Offen, Status, Mahnstufe; Filter Gesellschaft, Währung, Status, Fälligkeit, Suche; Ansicht je Rechnung oder je Kunde. Summen in Cent, je Gesellschaft/Quelle und Währung getrennt. Gleiche Rechnungsnummer in mehreren Quellen wird nur markiert.
- Zahlungsimport: Stände der bestehenden Bankzuordnung; Verweise auf Kontoauszugsimport, Importhistorie, Zuordnung/Klärung, SEPA, Rücklastschriften, Bankkonten, Bank-API / EBICS.
- Mahnwesen: Stände (überfällig, gemahnt, in Klärung, Ratenvereinbarung); Verweise auf Mahnwesen, ALIX COLLECT, Erinnerungen, Versandhistorie, Stufen, Gebühren, Sperren.
- Inkasso: Tagesbericht Geschäftsführung aus Live-Daten; Verweise auf Recht & Inkasso, Anwaltsfälle, Digitale Akte, Freigaben, Cockpit.

Bereits vorhandene, unverändert laufende Abläufe (am 28.12.2026 als aktiv gelesen): Bankabruf 05:30, Bankabgleich 05:10, Collect-Bankabgleich 05:50, Collect-Lauf 06:15, Rücklastschrift-Eskalation 06:15, Anzahlungs-Mahnlauf 06:45, Mahnlauf 03:00, Collect-Morgenbericht 07:00 (jeweils UTC). Es wurde keiner davon geändert, abgeschaltet oder verdoppelt.

## 5. Lesender Abgleich der Rechnungsquellen (28.12.2026, vor und nach der Umsetzung identisch – es wurde nichts geschrieben)

| Quelle | Währung | Rechnungen | offen | Summe offen | überfällig | Summe überfällig |
|---|---|---|---|---|---|---|
| Alix Deutschland (zoho_eu_1) | EUR | 7158 | 1023 | 1.970.444,94 | 975 | 837.526,40 |
| Alix Deutschland (zoho_eu_1) | CHF | 1041 | 293 | 204.049,61 | 291 | 173.218,81 |
| Alix Austria (zoho_eu_2) | EUR | 4 | 4 | 42.400,00 | 4 | 42.400,00 |
| Intern erzeugt (internal) | EUR | 193 | 149 | 75.905,90 | 141 | 24.300,03 |
| Manuell erfasst (manual) | EUR | 12 | 8 | 50.000,00 | 6 | 37.000,00 |
| ALIXSMART | EUR | 11 | 5 | 1.310,38 | 4 | 1.071,19 |
| Shopify | EUR | 3 | 2 | 214,85 | 2 | 214,85 |

Gleiche Rechnungsnummer und Währung in mehr als einer Quelle: 0. Als „abgegeben“ markierte Rechnungen (Feld handed_over_to): 0. Einträge in collect_legal_cases: 0. **Korrektur vom 28.12.2026 (Abnahme):** Das heißt nicht, dass es keine Übergaben gibt – über die bestehende Eskalation in Offene Posten Light stehen 512 offene Rechnungen beim Anwalt und 454 im internen Inkasso (siehe Abschnitt 7). Rücklastschriften gesamt: 145.
Hinweis: Diese Zählung nimmt Entwürfe und stornierte Rechnungen nur über den Status „draft/void/paid“ aus; die Seite nutzt die etwas strengere bestehende Abfrage (zusätzlich „entwurf/storniert/cancelled“, Restbetrag über 0,009). Kleine Abweichungen zwischen dieser Tabelle und der Seite sind deshalb möglich und kein Buchungsfehler.

## 6. Offen / nicht umgesetzt

- Keine neuen serverseitigen Regeln für Zahlungsabgleich, Über-/Teilzahlung, Rücklastschriftgebühr (42 €), Mahnstopp oder Inkassoübergabe: Diese Abläufe bestehen bereits und wurden nicht verändert. Ihre Regeln wurden in diesem Auftrag nicht neu geprüft oder nachgewiesen.
- „Gesellschaft“ ist bei intern erzeugten, manuellen, ALIXSMART- und Shopify-Rechnungen die Rechnungsquelle. Die rechtliche Gesellschaft dieser Rechnungen liefert die bestehende Abfrage nicht; sie wird deshalb nicht geraten.
- Tagesbericht: Anzeige im System. Kein neuer Versand; der bestehende Morgenbericht blieb unangetastet.
- Angemeldete Prüfung im Browser war aus der Arbeitsumgebung nicht möglich (keine Sitzung für dieses Projekt). Startbildschirm und Bereichsseiten wurden in einer vorübergehenden, wieder entfernten Vorschau mit künstlichen Rollen bei 1280, 820 und 390 px geprüft; die vier Buchhaltungsbereiche mit echten Daten und die Leiste im angemeldeten Menü sind nicht im Browser geprüft.


## 7. Abnahme vom 28.12.2026 (Eigentümerfreigabe: Weiterleitung für alle, Buchhaltung prüfen, danach live)

### 7.1 Änderungen in dieser Runde
- Normale Anmeldung führt auf allen Adressen, auch app.alixwork.de, und nach dem zweiten Faktor auf `/home`. Gemerkte Rücksprungziele des Vertriebsportals haben weiter Vorrang. `/esc/kalender` bleibt als Direktlink und in der Auftragsverwaltung. Kundenportal, öffentliche Formulare, Ticket-Adresse und die Anmeldeprüfungen sind unverändert.
- Buchhaltungsbereiche laden Daten nur noch, wenn mindestens eine Funktion des Bereichs im eigenen Menü (Rolle plus Einzelfreigaben) freigegeben ist; solange Rollen/Freigaben laden: nichts.
- „Gesellschaft“: nur Alix Deutschland (zoho_eu_1) und Alix Austria (zoho_eu_2) gelten als Gesellschaft. Intern erzeugt, manuell, ALIXSMART und Shopify stehen als eigene Gruppen „Gesellschaft nicht eindeutig“ mit Angabe der Quelle, hinter den Gesellschaften, in keiner Gesellschaftssumme. In der Datenbank tragen diese Rechnungen überwiegend den Mandanten „Alix Germany“ (intern: teils ohne Mandant, ALIXSMART: ohne); die bestehende Abfrage liefert den Mandanten aber nicht, und ein Mandant ist kein Nachweis der ausstellenden Gesellschaft – deshalb keine Zuordnung.
- Tagesbericht: versandte Mahnungen werden mit dem tatsächlichen Status „Versendet“ gezählt; Anwalt und internes Inkasso getrennt; Bankwerte für Rollen ohne Leserecht als „nur für Admin sichtbar“ statt 0.
- Hinweis zum Stand der Bankdaten in Zahlungsimport und Mahnwesen (letzte Bankbuchung, Warnung ab 3 Tagen).
- Bankabgleich (`bookTransaction`, einziger Buchungsweg der Kontoauszugsseiten): liest vor dem Buchen den aktuellen Stand und weist bereits verbuchte, als Dublette markierte, derselben Rechnung schon zugeordnete oder gerade laufende Buchungen ab. Beträge, Salden und alle übrigen Abläufe unverändert. Keine Datenbankänderung.

### 7.2 Befunde im Bestand (nur gelesen, nichts korrigiert)
| Thema | Befund |
|---|---|
| Doppelte Zuordnung | 5 Bankumsätze sind derselben Rechnung je zweimal zugeordnet (INV-11283, INV-11261, INV-11380, INV-12556, INV-11521; 21.08., 01.09., 02.12.2026). Ursache: Buchung im Browser in mehreren Einzelschritten ohne Prüfung des aktuellen Stands. Bei INV-11521 (Gesamt 685,67; zweimal 504,00) kann der offene Betrag dadurch zu niedrig stehen – bitte fachlich prüfen. Historie nicht verändert. |
| Dublettenschutz Import | Eindeutiger Schlüssel je Konto in der Datenbank (uq_bank_tx_hash). 123 ältere Bankbuchungen haben keinen Schlüssel. |
| Automatischer Bankabgleich (05:10 UTC) | Bucht nie automatisch: kein Konto und keine Regel hat die automatische Verbuchung eingeschaltet, 0 automatische Buchungen bisher. Er erzeugt derzeit auch keine Vorschläge, weil alle 1.142 Bankbuchungen ohne Mandant gespeichert sind und der Lauf Mandantengleichheit verlangt. Sein Buchungsteil wäre bei Einschalten nicht gegen Parallelläufe gesichert. Unverändert gelassen. |
| Bestätigung in FIBU LIGHT (fibu_light_bank_confirm / fibu_light_book_payment) | Serverseitig in einem Schritt: Sperre des Bankumsatzes, Abweisung bereits zugeordneter Umsätze, Summe höchstens Bankbetrag, Rest als Guthaben oder Klärung, Wiederholung derselben Buchung wirkungslos, kein Überzahlen einer Rechnung, Mandantenprüfung der Rechnung. Keine Prüfung, dass Währung und Gesellschaft von Bankumsatz und Rechnung übereinstimmen (bisher 0 Fälle mit abweichender Währung). Bisher nie benutzt (0 Protokolleinträge). |
| Bankanbindung | 2 Konten (Berliner Sparkasse, Deutsche Bank), beide EUR. Kein Verbindungsstatus hinterlegt; täglicher Abruf läuft, letzte Bankbuchung und letzter Import vom 17.12.2026. Kein CHF-Konto angelegt. PDF-Auszüge gelten immer als prüfpflichtig. |
| SEPA | Keine SEPA-Läufe und keine Mandate in den SEPA-Tabellen. |
| Rücklastschrift | 145 Fälle, keine doppelt je Bankumsatz. Gebührenrechnung höchstens einmal je Fall (feste Kennung plus eindeutiger Index): 139 Gebührenrechnungen, 0 doppelt, 0 auf abgegebenen Rechnungen. **Der bestehende Betrag ist 45,00 € (15 € Bank + 30 € Bearbeitung), nicht 42 €.** Nicht geändert. |
| Mahnwesen | 284 Mahnentwürfe, keiner versendet (Versand nur von Hand). In Offene Posten Light 73 Versände, zuletzt 20.11.2026; bei 6 Rechnungen wurde Stufe 4 mehrfach versendet (eine davon 9-mal). Mahnstopps bei Klärung, Ratenvereinbarung, Übergabe und Sicherheits-Sperre sind im Code vorhanden. Ein automatischer Stopp bei veraltetem Bankimport existiert nicht. |
| Inkasso | 512 offene Rechnungen beim Anwalt (453.579,25, EUR und CHF gemischt gezählt – nur als Stückzahl verwenden), 454 im internen Inkasso (412.357,19, ebenso). 435 aktive und 251 geschlossene COLLECT-Fälle. |
| Rechte | Bankbuchungen, Zuordnungen und Rücklastschriften sind nur für Admin/Super Admin lesbar; offene Posten für Admin, Buchhaltungsrollen und FIBU LIGHT. Die Offene-Posten-Abfrage liefert allen Berechtigten alle Mandanten (bestehendes Verhalten der Seite Offene Posten Light). 6 Benutzer haben Einzelfreigaben. |

### 7.3 Tests
- Unit-Tests mit nachgebildeten Daten (echte Funktionen des Ablaufs): `bookTransaction` (7: Teilzahlung, veraltete Bildschirmkopie, bereits zugeordnet, Doppelklick, erneute Zuordnung nach Gegenbuchung, zweite echte Zahlung, falsche Summe/Dublette), `scoreInvoices` (7: sicher nur mit Nummer+Betrag+Name, andere Währung, Teilzahlung, Überzahlung, falsche Nummer, zwei gleich hohe Rechnungen, Sammelzahlung), Import-Parser (10: CAMT, Währung, Soll/Haben, leere Datei, Dublettenschlüssel, ungültige Zeilen, PDF-Warnung, Rücklastschrift), Gesellschaft/Quelle (3), Buchhaltungsbereiche (4), Ziel nach Anmeldung (4).
- Datenbank: nur lesende Abfragen und Lesen der Funktionen. **Kein Ausführungstest** der Datenbankfunktionen, Trigger und geplanten Läufe: es gibt keine getrennte Testdatenbank, und Testzeilen in der Produktion waren ausgeschlossen. Nicht getestet daher: paralleler Import derselben Datei, FIBU-LIGHT-Bestätigung, Rücklastschrift-Wiedereröffnung, Gebührenablauf, Mahn- und Inkassoläufe.
- Browser ohne Anmeldung: `/home`, `/bereich/administration`, `/bereich/buchhaltung/offene-rechnungen`, `/esc/kalender` führen zur Anmeldung; `/portal`, `/book`, `/login` unverändert erreichbar. Angemeldeter Durchlauf weiterhin nicht möglich.
- Unabhängige Prüfung der Änderungen: ohne kritische oder schwere Befunde.

### 7.4 Offene Entscheidungen
1. Serverseitige Sperre gegen doppelte Zuordnung (Datenbank) – braucht Freigabe, da nicht ohne Testdatenbank prüfbar.
2. Fachliche Klärung der 5 doppelt zugeordneten Bankumsätze und der mehrfach versendeten letzten Mahnungen.
3. 45 € oder 42 € Rücklastschriftgebühr.
4. Bankbuchungen ohne Mandant (dadurch kein automatischer Vorschlag) und aktueller Bankimport seit 17.12.2026.
5. Währungs-/Gesellschaftsprüfung bei der FIBU-LIGHT-Bestätigung.

## 8. Eigentümerentscheid und Nachprüfung (28.12.2026)

### 8.1 Freigaben und Umsetzung
- Punkt 1 bestätigt: zusätzliche serverseitige Duplikatsperre umgesetzt mit `bank_alloc_no_duplicate` / `bank_allocation_duplicate_guard`. Migration `20261228051702_b2e63e35-3d75-49bf-88d2-48bf38d3eca6.sql` erfolgreich ausgeführt. Kein Bestands-UPDATE/DELETE, keine neue Tabelle, keine neue Automatik, keine Rechteerweiterung.
- Sperrt eine neue positive Zuordnung desselben Bankumsatzes zur selben Rechnungs-ID, wenn bereits ein positiver Nettobetrag zugeordnet ist. Parent-Row-Lock serialisiert konkurrierende Schreiber. Signierte Gegenbuchungen bleiben möglich; nach vollständiger Gegenbuchung ist eine erneute Zuordnung zulässig. Eine echte zweite Zahlung mit anderer Banktransaktions-ID bleibt möglich.
- Metadatenänderungen bestehender Zuordnungen bleiben möglich. Repeatable-Read wird für neue positive Rechnungszuordnungen sicher abgewiesen (veraltete Snapshots); normale READ-COMMITTED-Zugriffe bleiben erhalten. SERIALIZABLE schützt über seine Datenbank-Konflikterkennung.
- Punkt 2 präzisiert durch Eigentümer: zuerst Korrekturvorschläge, keine Änderung von Salden oder Versandhistorie.
- Punkt 3 bestätigt: bestehende Rücklastschriftgebühr **45 €**; keine Änderung auf 42 €, keine neue Gebührenforderung.
- 303 bestehende Datenbank-Prüfhinweise unverändert; Migration führte keine neuen Hinweise ein.

### 8.2 Korrektur der früheren Verdachtsliste / Vorschläge, NICHT ausgeführt
Die vorherige Zählung von fünf „Doppelbuchungen“ betrachtete positive Zeilen ohne ihre Gegenbuchungen. Zwei Fälle haben bereits eine belegte vollständige Gegenbuchung und sind **keine Netto-Dubletten**. Diese Korrektur betrifft nur den Bericht, keine Buchungsdaten.

| Rechnung | Original-Bankbetrag EUR | Aktuelle Nettozuordnung EUR | Vorschlag |
|---|---:|---:|---|
| INV-11261 | 312,41 | 312,41 | Keine Korrektur: +312,41 / −312,41 / +312,41. |
| INV-11521 | 504,00 | 504,00 | Keine Korrektur: +504 / −504 / +504. Frühere Behauptung einer Nettozuordnung von 1.008 € zurückgenommen. Gesamt 685,67, aktuell offen 0; andere Zahlungsnachweise vor jeder Neubewertung separat prüfen. |
| INV-11283 | 448,34 | 896,68 | Nach Einzelabnahme −448,34 als signierte Gegenbuchung mit `reversal_of=932c2974-2fb4-4d62-94fe-7194adbf8fe1`, Original erhalten. |
| INV-11380 | 414,59 | 829,18 | Nach Einzelabnahme −414,59 als signierte Gegenbuchung mit `reversal_of=59d95f7e-a979-473f-8d02-a2769d916ae7`, Original erhalten. |
| INV-12556 | 208,13 | 416,26 | Nach Einzelabnahme −208,13 als signierte Gegenbuchung mit `reversal_of=bc613376-6f1d-4111-a346-3a251240caa4`, Original erhalten. |

Drei echte Netto-Überzuordnungen: insgesamt **1.071,06 €** zu viel zugeordnet. Eine Gegenbuchung würde jeweils eine ursprüngliche vollständige Zahlung erhalten; sie rechtfertigt **keine pauschale Wiedereröffnung**. Rechnungssaldo, weitere Zahlungsnachweise, Rücklastschriften und GoBD-/Revisionsschutz müssen bei einer späteren Ausführung unter Sperre neu geprüft werden. Keine Gegenbuchung in dieser Runde vorgenommen.

### 8.3 Mehrfach versendete Mahnungen / Vorschlag, NICHT ausgeführt
Lesend bestätigt (send_status=sent), jeweils Stufe 4:

| Rechnung | Versände |
|---|---:|
| 2025-12-0001 | 9 |
| 2026-06-0203 | 3 |
| 2025-06-0363 | 2 |
| 2026-02-0213 | 2 |
| 2026-05-0398 | 2 |
| 2026-02-0368 | 2 |

Mehrere Versände über Wochen beweisen allein keinen technischen Doppelversand. Vorschlag: Zeitpunkte, Inhalte, Freigaben und Zahlungslage je Versand vergleichen, fachlich als beabsichtigte Wiederholung oder Fehler klassifizieren. Versandhistorie erhalten, nichts löschen, keinen Nachversand starten, keine Mahnstufe zurücksetzen. Keine Änderung bestehender Versandregeln oder Jobs ohne gesonderte Abnahme.

### 8.4 Prüfung und Grenzen
- **Lokale PostgreSQL-Integration**, ausschließlich synthetische Tabellen, echte SQL-Funktion aus der ausgeführten Migration: 11 Szenarien bestanden (Wiederholung, zweite echte Zahlung, zweite Rechnung, Gegenbuchung+Neuzuordnung, Metadaten, Änderung historischer Mehrfachzuordnung, atomare Bulk-Abweisung, unabhängige parallele Sessions in 5 Läufen, sichere Abweisung von Repeatable-Read, positive Gegenbuchung nach Teil-Rücklastschrift, Schutz vor Umklassifizierung einer Gegenbuchung als zusätzliche Zahlung).
- Wiederholbar über `python3 scripts/security/bank-allocation-guard-regression.py` an separatem lokalen PostgreSQL-Server; Skript verweigert entfernte Hosts. Kein Mutationstest an produktiven Daten und kein Test eines echten Kundenvorgangs.
- Produktionsdaten nur gelesen; direkte Ausführungsrechte der internen Triggerfunktion für anon/authenticated weiterhin entzogen. Bestehende RLS unverändert.
- Die Sperre macht den gesamten mehrstufigen Browser-Buchungsablauf nicht atomar und ersetzt keine vollständige Mandanten-/Währungsvalidierung. Bei einem abgebrochenen Mehrfachzuordnungsablauf bereits geschriebene Teilzuordnungen separat prüfen; keine automatische Wiederholung.
- Neue UI unverändert. Weitere Finanzgrenzen aus Abschnitt 7.3 bleiben offen; kein neuer Bankabruf, keine Testgebühren, keine Kundenmails und keine historischen Korrekturen.

- Vollständige Vitest-Suite: **849 Tests in 143 Dateien bestanden**, keine Fehler; daneben die 11 separaten lokalen PostgreSQL-Integrationsszenarien.
- Unabhängige Prüfung: ein hoher Befund bei positiver Gegenbuchung nach Teil-Rücklastschrift. Behoben durch Beschränkung der Sperre auf `rechnung`/`invoice`; beide betroffenen Szenarien als lokale Datenbankregression ergänzt und bestanden. Zweite additive Migration ersetzt nur die Triggerfunktion; kein Daten-UPDATE. Keine zweite unabhängige Prüfung der Korrektur.
