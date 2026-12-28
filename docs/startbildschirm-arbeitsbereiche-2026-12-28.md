# Startbildschirm, Arbeitsbereiche und vereinfachte Buchhaltung – Stand 28.12.2026

Auftrag: Ronny Eitner, 28.12.2026. Abschnitte 1–6 beschreiben die ursprüngliche Oberflächenumsetzung. Die späteren additiven Datenbanksicherungen und die aktuelle eingeschränkte Finanz-Abnahme stehen in Abschnitt 9. Kein Testversand, keine Geldbewegung und keine historische Saldenkorrektur.

## 1. Was neu ist

| Neu | Adresse | Inhalt |
|---|---|---|
| Startbildschirm | `/home` | Freigegebener heller Entwurf, fünf Karten, eigene Ansicht ohne Seitenmenü |
| Bereichsseite | `/bereich/<auftraege|buchhaltung|service|mdr|administration>` | Alle Funktionen des Bereichs, die die eigenen Rollen bereits erlauben |
| Buchhaltung – vier Hauptbereiche | `/bereich/buchhaltung/<offene-rechnungen|zahlungsimport|mahnwesen|inkasso>` | Live-Stände (nur lesend) und Verweise auf die bestehenden Funktionen |
| Bereichswechsel | Leiste unter der Kopfzeile | ALIXWORK/Start, Aufträge, Buchhaltung, Service, MDR / CE, Administration (Schloss), „Gesamtes Menü“ |

Routen im Projekt: vorher 1250, nachher 1253 (drei neue, keine entfernt oder geändert).
Nach dem Login führt der normale Einstieg auf `/home` (vorher `/willkommen`). Unverändert: gemerkte Rücksprungziele des Vertriebsportals, MFA-Schritte, öffentliche Formulare und Portale, alle direkten Links. `/willkommen`, `/start` und `/dashboard` bleiben aufrufbar.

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


## 9. Konkreter Eigentümerauftrag 05:21 UTC – Reparaturen und eingeschränkte Freigabe

### 9.1 Bestätigter Ausgangsstand
- Lokaler Stand zu Beginn: `767918e65`, sauber; Vorgänger `90446c89b`. Die Datenbank-Duplikatsperre beider Vorgängermigrationen ist vorhanden. Keine zweite Ausführung einer früheren Korrektur.
- Veröffentlichte App laut Veröffentlichungseinstellungen: **ab4bb36fd**, veröffentlicht 28.12.2026 05:04:09 UTC. Die späteren Veröffentlichungsanforderungen sind damit nicht als abgeschlossen bestätigt.
- Der neue Eigentümerentscheid ersetzt **45 EUR durch 42 EUR ausschließlich für zukünftige rechtlich/vertraglich freigegebene EUR-Fälle**. Abschnitt 8 dokumentiert den früheren Entscheid und bleibt historische Dokumentation.
- Design der fünf Kacheln, Login, MFA, Return-/Deep Links, Kalender, Portale und öffentliche Formulare wurden in diesem Auftrag nicht geändert. Die frühere `/home`-Weiterleitung bleibt bestehen.

### 9.2 Bankbestand und konkrete Zuordnungsvorschau – keine Zuordnung angewandt

| Bankkonto / Gruppe | ID | Umsätze | Währung | Summe | Firma/Mandant alt | Neuer Wert / Entscheidung |
|---|---|---:|---|---:|---|---|
| SPK AL / Berliner Sparkasse | 67b37194-e9f6-40a0-84f6-12af4062e94b | 1.019 | EUR | 413.169,98 | beide NULL | Unverändert; juristischer Kontoinhaber und Ledger-/Mandantennachweis fehlen |
| Ohne Bankkonto | bank_account_id IS NULL | 123 | EUR | −56.203,67 | beide NULL | Unverändert; zuerst tatsächliches Empfängerkonto belegen |
| DB AL / Deutsche Bank | 7b329c07-bbb7-4853-9812-feb657055e59 | 0 | EUR | 0,00 | beide NULL | Unverändert; Kontoinhaber und Mandant fehlen |

Gesamt 1.142 Umsätze, alle ohne Mandant und company_id. Beide Konten haben eine IBAN, aber weder company_id noch tenant_id; Kontoname und Herkunft sind **kein rechtlicher Nachweis**. Germany hat im Mandantenstamm kein legal_name und keine bank_details. Keine Gesellschaft wurde erfunden oder aus EUR/DE/Zoho-Quelle abgeleitet. Kein Bankkonto wurde aktiviert oder auf einen anderen Mandanten umgestellt.

Letzter verarbeiteter Import: **bbf3808e-74d1-4c55-a078-d23e3864161e**, Konto Sparkasse, importiert 17.12.2026 10:38:21 UTC, Kontoauszug bis **15.12.2026**, 117 Umsätze. Keine Einstellung `bank_api_connections` vorhanden; ein Zeitplan `bank-api-fetch` existiert (05:30 UTC), aber das beweist keinen funktionierenden Bankfeed. Kein Bankabruf und keine Geheimnisabfrage im Auftrag. Kontoauszüge sind veraltet, nicht „kein Zahlungseingang“.

**Erforderlicher Eigentümernachweis:** je SPK AL und DB AL der exakte juristische Kontoinhaber, zugehöriger bestehender Mandant und ein Kontostammdaten-/Ledgernachweis; für die 123 kontolosen Umsätze der tatsächliche Konto-/Importbezug. Nicht benötigt: Bankpasswörter oder Zugriffstoken. Erst danach atomare Zuordnungsänderung mit Einzel-IDs, Kontosummen und auditierbarer Rücknahme. Mangels Nachweis ist aktuell **keine Bankgesellschaft freigegeben**.

### 9.3 Drei Netto-Dubletten erneut belegt, nicht korrigiert

| Rechnung / Tabelle | Rechnungs-ID | Banktransaktions-ID | Redundante Allocation | Alt netto EUR | Geplante Gegenbuchung EUR | Ziel netto EUR | Rechnung total / offen EUR |
|---|---|---|---|---:|---:|---:|---|
| INV-11283 / zoho_recurring_invoices | 9f97fb62-11dc-4dc8-875b-e90433379be0 | df980d9c-158e-4b42-9b5d-183c97a14e79 | 932c2974-2fb4-4d62-94fe-7194adbf8fe1 | 896,68 | −448,34 | 448,34 | 448,34 / 0,00 |
| INV-11380 / zoho_invoices | 65a52fcd-3ef9-4bfe-99a0-502ae9a5c03d | 0a6b4c2e-9962-4546-ab2e-d027cd88e27a | 59d95f7e-a979-473f-8d02-a2769d916ae7 | 829,18 | −414,59 | 414,59 | 414,59 / 0,00 |
| INV-12556 / zoho_recurring_invoices | 50c5a113-959d-4e6e-a36e-b13882c34cdd | 7371197d-4bb5-4110-bfd8-48ab8f8e69cf | bc613376-6f1d-4111-a346-3a251240caa4 | 416,26 | −208,13 | 208,13 | 208,13 / 0,00 |

Alle drei Rechnungen: EUR, zoho_eu_1, Mandant 8e2ae7d9-8c34-46d1-9e6a-180e4871a905. Original-Bankbetrag entspricht jeweils einer vollen Rechnung. Es sind dieselben Banktransaktions-IDs, keine zweite echte Zahlung. Zwei weitere Verdachtsfälle INV-11261 / INV-11521 haben bereits Gegenbuchungen (Abschnitt 8), keine weitere Korrektur vorgesehen.

Die drei redundanten Zeilen sind **weiter vorhanden**, Summe Überzuordnung **1.071,06 EUR**. Gegenbuchungszahl vorher/nachher **0 / 0** für diese drei reversal_of-IDs. Keine Einzelhistorie oder Salden wurden durch UI-Anpassung „bereinigt“. Offen: vollständige historische Zahlungs-/Rücklastschrift-/Sperrprüfung und isolierte Abnahme der originalen invoice-balance-/GoBD-/COLLECT-Triggerkette für diese spezifischen Gegenbuchungen. Die jetzigen isolierten Tests prüfen neue Zahlungsbuchungen, nicht diesen gesamten Altfall-Korrekturpfad. Deshalb keine produktive Gegenbuchung trotz grundsätzlich erteilter Korrekturfreigabe. Eine vollständige Originalzahlung muss erhalten bleiben; **keine pauschale Wiedereröffnung** der jetzt voll bezahlten Rechnungen. Rückfall wäre eine neue signierte auditable Gegenkorrektur, niemals Löschen der Originalzeilen.

### 9.4 Tatsächliche Reparaturen / serverseitige Sicherungen
- Neue Rechnungsallocations: Eltern-Bankumsatz wird gesperrt; tatsächliches aktives Bankkonto, nichtleere Firma/IBAN, identischer Konto-/Umsatzmandant, identische company_id und Währung, eindeutige Rechnungs-ID und kein Storno/Draft/Return/Duplikat. Ein positiver Betrag und auch die Summe über mehrere Rechnungen dürfen den Bankbetrag nicht überschreiten.
- Bestehende Duplikatsperre bleibt erhalten, echte zweite Banktransaktions-ID und Gegenbuchungen bleiben möglich. Metadatenupdates alter Allocations bleiben möglich; keine Backfill-/Unique-Migration auf ungeklärten Altbestand.
- **FIBU LIGHT**: bestehende transaktionale RPC weiterverwendet, zusätzlich Konto-/Mandanten-/Währungsprüfungen vor jedem Zahlungsschreiben. Ungültige Sammelzuordnung rollt vollständig zurück. Die manuelle RPC verlangt die Rechnungswährung im strukturierten Nachweis; UI und Bank-RPC übergeben sie. Bestehende Rollen- und aktive-Account-Prüfung unverändert.
- **bank-auto-reconcile**: nur Vorschläge/Matching-Metadaten, explizit `mode=shadow`. Der frühere mehrstufige Schreibblock konnte trotz ignoriertem Allocation-Fehler eine Rechnung auf Null setzen; dieser unsichere automatische Finanzschreibblock wird nicht ausgeführt. Kein zweiter Buchungsmotor. Automatische Konto-/Regelschalter wurden nicht aktiviert.
- **Bankdatensperre**: service-only `bank_financial_data_held()` erkennt fehlende/widersprüchliche Kontoidentität, fehlende juristische Mandantenangaben, kontolose Umsätze und fehlenden/veralteten verarbeiteten Kontoauszug (innerhalb zwei Kalendertagen, keine Zukunftsdaten). Bei Abfragefehler gilt fail closed. Solange kontolose/unzugeordnete Umsätze keiner Firma zugeordnet werden können, gilt die Sperre bewusst **global**, nicht auf eine erfundene Firma begrenzt.
- Gate in Finance-Mahnversand, ALIX-COLLECT-Mail/SMS/Geräteeskalation, Rücklastschrift-Mahneskalation/-resend, OP-Light-Mahn-SMS, RZ-Erinnerungsversand, Anzahlungsmahnversand, optionalem CMR-Autoversand und den zentralen finanziellen Erinnerungsvorlagen. Normale Rechnungs-E-Mails, sichere Vorschauen/Entwürfe und unveränderte Cron-Zeitpläne bleiben davon getrennt. Unklare Bankdaten erlauben keinen tatsächlichen Mahnversand.
- **42-Euro-Gebühr**: vorhandene app_settings enthält bank_return_debit_fee_policy (42 EUR, automatic_fee_creation_enabled=false, approval_required=true, components=null). Kein neuer 15+27-Split erfunden. Neue Gebührenrechnungen und direkte ungeklärte Kundenbelastung bei Bestätigung sind durch Trigger gesperrt; die Gebührenoptionen sind im Dialog deaktiviert und werden vor jeder Teilbuchung zusätzlich abgewiesen. 139 historische Rechnungen zu 45 EUR behalten Total/Währung; Tokens/Salden können nach bisherigen Regeln weiter gepflegt werden. Historische Statusfortschreibung ohne Gebührenänderung bleibt erlaubt. Keine automatische Nachsendung historischer Gebührenbelege. UI-Vorgabe 42, Weiterberechnung standardmäßig aus; fehlende Freigabe wird als Finanz-Klärung gemeldet. Eine konkrete Vertrags-/Rechtsfreigabe und Komponenten-/Steuerabnahme ist hier **nicht nachgewiesen**.

### 9.5 Mahnhistorie, Inkasso und SEPA – genaue Restgrenzen
Die sechs wiederholten Stufe-4-Historien bleiben unverändert. Die Zählung allein beweist nicht für jeden Versand einen Fehler; keine Logs gelöscht, keine Mahnstufe zurückgesetzt, kein Test-/Wiederholungsversand:

| Rechnungs-ID | Nummer | Versände Stufe 4 | Erster / letzter UTC |
|---|---|---:|---|
| d8338350-083b-4268-8b30-9038d9965d1f | 2025-12-0001 | 9 | 21.09.2026 00:50 / 20.11.2026 04:05 |
| cd798582-096d-4541-8523-d4dad55a6b7e | 2026-06-0203 | 3 | 21.09.2026 01:39 / 20.11.2026 11:58 |
| 3c577824-eca9-4f0b-a09b-92047f86e290 | 2025-06-0363 | 2 | 21.09.2026 18:28 / 20.11.2026 08:57 |
| dd80eaa2-8316-4586-af18-80958c5c3e5c | 2026-02-0213 | 2 | 26.09.2026 02:03 / 20.11.2026 08:57 |
| 61fe2f22-1014-49d1-b41c-de25bc7ad862 | 2026-05-0398 | 2 | 21.09.2026 18:29 / 26.09.2026 02:04 |
| f5358a94-20eb-49ad-a8be-085988e0c741 | 2026-02-0368 | 2 | 21.09.2026 18:29 / 26.09.2026 02:04 |

2025-12-0001 enthält sieben Versände am 21.09.; Inhalte, Freigabe und tatsächlich neue Mahnperiode müssen getrennt bewertet werden. **Nicht fertig:** neue atomare Claim-/Outbox-Semantik je Rechnung/Stufe/Mahnperiode, vollständige isolierte Parallelversand-Abnahme und globale Aktualisierung des aktiven Mahnstatus aus der Historie. Die Bankdatensperre verhindert jetzt externe Ausführung in den betroffenen geprüften Versandwegen, ersetzt diese noch nicht fertig geprüfte Sendekette aber nicht. Kein neuer automatischer externer Mahn- oder Inkassoweg aktiviert.

Inkasso/Anwalt in normalen zoho_invoices (nicht Gesamtbestand aller Quellen): 173 offene Rechnungen / 140.335,96 EUR Anwalt, 30 / 93.063,23 EUR Inkasso Intern. Die frühere quellenübergreifende Angabe 512 / 454 aus Abschnitt 7 ist heute nicht als vollständiger RPC-Gesamtbestand erneut bestätigt: die direkte Gesamt-RPC ist hier berechtigungsbedingt nicht ausführbar. Keine Übergabe oder Statusänderung erfolgt; nachlaufende Zahlungs-/Eskaltionsabnahme über alle Quellen bleibt offen.

SEPA: **0 Mandate, 0 Läufe** in finance_sepa_mandates / finance_sepa_runs; nichts erfunden oder initiiert. Nicht fertig: zusätzliche isolierte Integration der gesamten vorhandenen SEPA-Exportkette. Kein Geld bewegt. Bestehende Jobs wurden weder deaktiviert noch dupliziert. Vorhandener Tagesbericht wurde nicht mit echten Testnachrichten ausgeführt.

### 9.6 Verifikation und unveränderter Bestand
- **26 lokale PostgreSQL-Integrationsszenarien**: echte FIBU-RPC-Definitionen (vorher read-only aus Produktion), aktuelle Migrations-SQL, ausschließlich künstliche lokale Tabellen/Belege; Rollen-/Mandantentests mit synthetischer Caller-Identität. Voll-/Teilzahlung, bestehende Überzahlungs-Klärung, Fremdwährung/Fremdfirma, fehlendes Konto, ungültige Rechnung/Split und atomarer Rollback, Parallelaufrufe, direkter Zahlungsaufruf, alter/neuer Gebührenfall, Gebührenänderung/Status, Betragsüberschreitung, stale/future/fehlende Bankdaten und vorhandener Konto-Duplikatsindex. Kein Mutationstest in Produktion. Die lokalen Tabellen sind ein begrenztes Schemafixture, **kein vollständiger Klon aller produktiven RLS-/GoBD-/COLLECT-Trigger**.
- **11 bestehende separate PostgreSQL-Szenarien** der Duplikatsperre erneut bestanden, inkl. fünf parallelen Doppelaufrufen und Teil-Rücklastschrift-Gegenbuchung.
- **855 Vitest-Tests / 145 Dateien bestanden**, darunter Start-/Menü-/Buchhaltungsrechte, Return-/Login-Regeln und neue Gebührenregeln.
- **15 gezielte Deno-Sicherheitstests bestanden**. Der zuerst gestartete Gesamt-_shared-Lauf scheiterte an lokaler npm:zod@3-Auflösung; die relevante Testdatei wurde anschließend isoliert mit `deno test --no-config --no-lock` erfolgreich ausgeführt. Kein fehlgeschlagener Test als bestanden gezählt.
- Browser 1280×1800: /home und /bereich/buchhaltung zeigen ohne Sitzung die bestehende Mitarbeiteranmeldung /alix-control; keine Finanzdaten. Angemeldete Bestätigung/Rollen-UI/MFA-/Return-Endabnahme im extern verwalteten Supabase-Zugang **nicht durchgeführt**.
- Automatische aktuelle Typprüfung: build OK. Alle zwölf geänderten Serverdienste mit den vollständigen Abhängigkeiten separat per Deno geprüft, erfolgreich. Die unabhängige Prüfung und Korrekturen stehen in Abschnitt 9.8.
- Basic Security Scan 28.12.2026 abgeschlossen, keine Befunde in seinen begrenzten Basisprüfungen; kein frischer kompletter Deep Scan. Vorbestehende 175 Deep-Code-Warnungen und 303 Datenbank-Prüfhinweise nicht als bereinigt behauptet.
- Read-only nach Sicherungen: Bankumsätze **1.142**, Allocations **1.022**, normale Rechnungen **8.422**, wiederkehrende Rechnungen **2.814**, historische 45-EUR-Gebührenbelege **139**, Mahnentwürfe **284**; drei Ziel-reversal_of weiterhin **0**. Kontosummen/Mandanten unverändert. Keine produktiven Testzeilen, Bankabrufe, Kundenmails, SMS, Lastschriften oder Gebührenrechnungen.

### 9.7 Release-/Rückfallstatus
- Neue finanzielle Schreibautomatik: **nicht aktiviert, kein einziges belegtes Bankkonto dafür freigegeben**. Sichere Zuordnungsvorschläge bleiben verfügbar; explizite Klärungs-/Frische-Gates ersetzen nicht fehlende Kontonachweise.
- Datenbanksicherungen bereits angewandt: Migrationen 20261228052602 / 20261228052749 / 20261228052948_d06d785a-ebdc-482f-bde2-8fc0ff3c0c3c / 20261228053447_6fbf5572-1a03-44b1-8eeb-a473de0b4dea. Ein Frontend-Rollback hebt Datenbankgates nicht auf; Rücknahme nur durch separate geprüfte additive Migration nach Eigentümerentscheidung. Kein DROP von Tabellen, keine Historienlöschung.
- Code-Rückfall: **767918e65** vor diesem Auftrag, veröffentlichter Ausgangsstand **ab4bb36fd**. Beide bleiben erhalten.
- Gesamtveröffentlichung und tatsächliche Serverbereitstellung: Ergebnis der abschließenden Freigabegates unten ergänzen; derzeit nicht als live abgeschlossen bezeichnet.

### 9.8 Unabhängige Prüfung und Korrekturen vor Release
Die unabhängige Prüfung meldete drei hohe Befunde; alle drei wurden anschließend gezielt behoben:
1. Gebührenoptionen konnten erst nach gespeicherten Teilgegenbuchungen am neuen Trigger scheitern. Jetzt sind beide Weiterberechnungsoptionen deaktiviert und confirmReturnDebit weist Kundenbelastung **vor der ersten Auth-Abfrage oder Schreiboperation** ab. Vier neue Tests prüfen beide Ablehnungen ohne SDK-Aufruf sowie intern/erlassen.
2. Kontoauszugsimport enthielt eine zweite automatische Buchungsschleife. Diese wurde entfernt; Zuordnungsvorschläge und manueller Buchungsweg bleiben. Keine automatische Finanzbuchung in beiden geprüften Bankimport-/Abgleichwegen.
3. FIBU-Ergänzungen hingen an deparstem Funktionstext. Eine weitere additive Migration installiert die vollständigen getesteten RPC-Definitionen mit denselben Nachweisen, Währungs- und Rollenprüfungen, ohne die älteren Migrationsdateien zu verändern. Die lokale Integration lädt jetzt auch diese vollständigen Definitionen.

Menü-Nachprüfung: keine neue hohe Rechteerweiterung festgestellt; Startseiten und Seitenleiste verwenden dieselben persönlichen Grants/AT-Grenzen und bleiben während Laden gesperrt. Offene Prüffrage zu KONTAKT / ALIX AI DIENSTE / ALIX CONNECT aufgelöst durch Code-Lesen: diese Gruppen sind in der Seitenleiste ausgeblendet, aber bereits als separate Kopfmenüs „Alix iCom“, „Alix AI“, „Connect“ vorhanden. Es wurde keine neue Rolle oder Menüfreigabe erteilt. Kein zweiter unabhängiger Durchlauf der drei Korrekturen; deren gezielte Regressionen und vollständige SQL-Integration wurden ausgeführt.

Alle zwölf geänderten Serverdienste mit isoliertem `deno check` erfolgreich geprüft und anschließend gezielt bereitgestellt (Tool bestätigt Quell-SHA). Keine echten Kundenvorgänge zum Bereitstellungstest. Die erneute Gesamtregression nach den drei Fixes ist abgeschlossen: 855 Vitest-Tests / 145 Dateien sowie 26 + 11 isolierte PostgreSQL-Szenarien bestanden. Codecommit und Veröffentlichungsstatus werden im Release-Nachtrag dokumentiert.

Live-Abweisungsprüfung nach gezielter Serverbereitstellung: bank-auto-reconcile, finance-reminder-send und return-debit-dunning-resend jeweils **HTTP 401** mit explizit ungültiger Authorization; kein Werkzeug-Nutzertoken, kein Versand und keine Finanzmutation. Dies prüft die Zugangssperre, nicht einen angemeldeten finanziellen Livevorgang.

Die echte Datenbank bestätigt: anon darf weder die FIBU-RPCs noch die neuen internen Sicherungsfunktionen aufrufen; authenticated behält ausschließlich die bisherigen FIBU-RPC-Rechte, interne Bankdatensperre nur service_role. Keine Rechteerweiterung.


### 9.9 Release-Nachtrag
- Geprüfter Finanz-Codecommit: **256211845**. Rückfallcode: **767918e65**; früherer Stand ab4bb36fd ebenfalls erhalten.
- Während der Arbeit wurde die ältere Veröffentlichung abgeschlossen: erneute Veröffentlichungseinstellungen zeigen **767918e65**, published_at 28.12.2026 **05:22:12 UTC**. Damit ist die ältere Aussage „aktuell nur ab4bb36fd“ für den späteren Zeitpunkt überholt; es wurde keine frühere Datenkorrektur wiederholt.
- Veröffentlichung von **256211845** ausdrücklich angefordert; Werkzeug meldet **Publishing is scheduled**. Erwartete Hosting-Adresse: https://alix-pro-hub.lovable.app; bestehende Mitarbeiteradresse https://app.alixwork.de und übrige eigene Domänen unverändert. Die Bereitstellung dauert typischerweise etwa eine Minute (eigene Domänen möglicherweise länger), **nur Schätzung**. Noch keine bestätigte vollständige Auslieferung dieses Commits oder zugesicherte Erreichbarkeit.
- Bereits bestätigt: vier additive Datenbankmigrationen erfolgreich angewandt, 42-EUR-Vorgabe gespeichert; zwölf geänderte Serverdienste gezielt bereitgestellt; drei Live-Zugangssperren 401; endgültige Tests 855 / 145 Dateien + 26 + 11 isolierte PostgreSQL-Szenarien + 15 Deno-Sicherheitstests bestanden.
- Einige umfassende Sicherheitsberichte sind für den neuesten Commit veraltet. Neuer Basic Security Scan abgeschlossen ohne Befunde in seinen begrenzten Checks; kein frischer kompletter Deep Scan. Vor breiter Weitergabe erneut vollständig prüfen. 175 vorbestehende Deep-Warnungen und 303 Datenbank-Prüfhinweise unverändert; nicht als vollständig sicher/100 % abgenommen bezeichnet.
- Kein einziges Konto für neue automatische Finanzschreibvorgänge freigegeben. Keine historischen Gegenbuchungen, neuen Gesellschaftszuordnungen, Gebührenrechnungen, Mandate, Lastschriften oder Testnachrichten. Automatische Buchhaltung **nicht vollständig scharf**; veröffentlicht werden die Schutzgates und Vorschlagslogik, nicht die gesperrten Finanzprozesse.
- Der aktuelle Nachtrag ist Dokumentation nach der Veröffentlichungsanforderung; keine weitere App-Codeänderung. Die Veröffentlichungseinstellungen erlauben eine spätere Änderung der Hosting-URL und Sichtbarkeit; im Auftrag wurden weder Hostingname noch Sichtbarkeit verändert.

## 10. Einzelabnahme der drei Doppelzuordnungen – ausgeführt 28.12.2026, 05:53 UTC

Eigentümerfreigabe: „Ja, alle drei nach eindeutiger Belegprüfung korrigieren“.

### 10.1 Belegprüfung je Fall (vor der Buchung, nur lesend)
Für jeden Fall bestätigt: genau **ein** Bankumsatz in Höhe des Rechnungsbetrags, genau zwei identische Zuordnungen dieses Umsatzes zur selben Rechnung (angelegt im Abstand von 0,07 bis 8 Sekunden), keine weitere Zahlung auf die Rechnung, keine Gegenbuchung, keine Rücklastschrift, keine Spiegelrechnung mit eigener Zuordnung, Rechnung nicht abgegeben.

| Rechnung | Bankumsatz | Erhaltene Originalzuordnung | Doppelte Zuordnung | Neue Gegenbuchung | Betrag EUR | Netto vorher → nachher |
|---|---|---|---|---|---:|---|
| INV-11283 | df980d9c-… | c7b13f85-… | 932c2974-… | 57a44c7a-9181-407c-aadf-0d290547fb12 | −448,34 | 896,68 → 448,34 |
| INV-11380 | 0a6b4c2e-… | 9cd0e0d4-… | 59d95f7e-… | b54602a8-1be1-4fba-a197-359a18108673 | −414,59 | 829,18 → 414,59 |
| INV-12556 | 7371197d-… | 66e652c4-… | bc613376-… | 96eb294f-80fa-4d1e-8d3f-d15487176287 | −208,13 | 416,26 → 208,13 |

### 10.2 Ausführung
- Eine einzige atomare Anweisung (`scripts/security/duplicate-allocation-correction.sql`), gleiche Zeilenform wie der bestehende Storno-Weg (`gegenbuchung`, negativer Betrag, `reversal_of` auf die doppelte Zuordnung, Vermerk mit Freigabe). Die Anweisung prüft den Beleg je Fall erneut und schreibt nichts, wenn ein Fall abweicht oder bereits korrigiert ist – ein zweiter Lauf ändert nichts.
- Der bestehende Storno-Knopf wurde bewusst **nicht** benutzt: er bucht alle Zuordnungen eines Umsatzes zurück und öffnet die Rechnung vollständig.
- Keine Löschung, keine Änderung der Originalzeilen, keine Bankbewegung, kein Versand, keine Gebühr.

### 10.3 Abgleich vorher / nachher
| Kennzahl | Vorher | Nachher |
|---|---:|---:|
| Zuordnungszeilen gesamt | 1.022 | 1.025 |
| Summe aller Zuordnungen EUR | 346.401,81 | 345.330,75 (−1.071,06) |
| Gegenbuchungen | 4 | 7 |
| Revisionsprotokoll-Einträge Zuordnungen | 745 | 748 |

Alle drei Rechnungen: weiterhin bezahlt, offener Betrag 0,00, Zahldatum unverändert; kein Saldo-Ereignis ausgelöst. Bei INV-11283 und INV-11380 hat die bestehende Saldoregel die Statusbezeichnung von „Bezahlt“ auf die gleichbedeutende Schreibweise „paid“ gesetzt. INV-11261 und INV-11521 unverändert (7 Zeilen wie zuvor).

### 10.4 Test vor der Ausführung
`scripts/security/duplicate-allocation-correction-regression.py`: 18 Szenarien in einer lokalen Wegwerf-Datenbank mit künstlichen Zeilen, der exakten Korrekturanweisung und den wörtlich übernommenen Live-Regeln (Betrags-, Dubletten-, Gesellschaftssperre, Revisionsprotokoll, Saldoschutz). Geprüft u. a.: genau eine Gegenbuchung, Originale unverändert, Rechnung bleibt bezahlt, Wiederholung wirkungslos, bereits ausgeglichene Fälle / echte zweite Zahlung / Rücklastschrift / Betragsabweichung bleiben unangetastet. Die Rechnungs-Nebenregeln außerhalb des Bankmoduls (COLLECT-Abgleich, Auftragsverknüpfung) wurden gelesen, nicht isoliert nachgebaut; sie versenden nichts.

### 10.5 Rückfall
Nur durch eine neue, ebenfalls protokollierte Buchung – niemals durch Löschen.

## 11. Eigentümerauftrag 06:50 UTC und Ergänzung 07:06 UTC – Kontozuordnung, Klärfälle, Mahnsperren

### 11.1 Gegenprüfung des früheren Abschlussberichts
Die drei Gegenbuchungen aus Abschnitt 10 sind vorhanden und wurden **nicht** wiederholt: je Fall drei Zuordnungszeilen mit genau einer Gegenbuchung, Netto 448,34 / 414,59 / 208,13 EUR, Rechnungen bezahlt, Saldo 0. INV-11261 und INV-11521 unverändert. Zuordnungen gesamt weiterhin 1.025 Zeilen / 345.330,75 EUR.

### 11.2 Konto SPK AL → Alix Lasers GmbH (ausgeführt 28.12.2026, 07:02 UTC)
**Nachweis.** Kontoinhaber „Alix Lasers GmbH“ und Datei-Prüfsummen laut Eigentümer aus den privaten Originaldateien (Abstimmliste Import 521a6fd5…, SHA256 e8207691…; Kontoauszug bbf3808e…, SHA256 9949d033…; Abgleichliste b277664d…, SHA256 c509cb30…). Diese Dateiinhalte wurden von der ausführenden Stelle **nicht selbst erneut gelesen**. Selbst in der Datenbank geprüft: IBAN-Fingerabdruck des Kontos (MD5 d49d13a3…, endet 9595) stimmt mit der Kontospalte von 877 Umsatzzeilen überein; 142 Zeilen gehören zum belegten Abgleich-Import; alle 22 Importe hängen an diesem Konto und liegen im privaten Speicher; 0 verknüpfte Rechnungen eines anderen Mandanten oder einer anderen Währung (838 Rechnungen, alle Mandant DE, EUR).

**Entscheidung company_id.** Es gab bisher nirgends einen Wert. Verwendet wird die unveränderliche Kennung des bestehenden Mandanten als Text (`8e2ae7d9-8c34-46d1-9e6a-180e4871a905`); der Mandantencode „DE“ ist in der Mandantenpflege änderbar und daher ungeeignet. Kein zweiter Mandant angelegt.

| Datensatz | Anzahl | Alt | Neu |
|---|---:|---|---|
| Bankkonto SPK AL (67b37194…) | 1 | Mandant/Firma leer | Mandant Alix Germany (8e2ae7d9…), Firma 8e2ae7d9… |
| Kontoauszugs-Importe | 22 | leer | wie Konto |
| Bankumsätze | 1.019 | leer | wie Konto |
| Mandant Alix Germany, Firmierung | 1 | leer | Alix Lasers GmbH |

Die Firmierung wird im Code nur in der Mandantenpflege angezeigt und von der Bankdatensperre gelesen; kein Dokument druckt sie.

**Abgleich vorher / nachher (unmittelbar vor und nach der Anweisung gelesen).**
| Kennzahl | Vorher | Nachher |
|---|---|---|
| Bankumsätze gesamt / Summe | 1.142 / 356.966,31 | identisch |
| SPK AL: Anzahl / Summe / Eingänge / Ausgänge | 1.019 / 413.169,98 / 425.746,67 / −12.576,69 | identisch |
| SPK AL nach Status | verbucht 849 / 350.846,95 · offen 62 / 16.123,64 · sicher 63 / 28.684,00 · vorschlag 43 / 17.641,85 · ignoriert 2 / −126,46 | identisch |
| Prüfsumme aller Umsatz-Originalfelder (ohne Mandant/Firma/Änderungszeit) | b9213f6a… | identisch |
| Prüfsumme der Import-Originalfelder | a40c0d20… | identisch |
| Zuordnungen: Anzahl / Summe / Prüfsumme | 1.025 / 345.330,75 / 466106dc… | identisch |
| 838 verknüpfte Rechnungen: offener Betrag / Prüfsumme inkl. Änderungszeit | 49.110,82 / 963208f5… | identisch – keine Rechnung wurde angefasst |
| Alle 11.236 Rechnungen (Saldo, Status, Zahlstatus, Zahldatum) | 6c5dab86… | identisch |
| Rücklastschriften / COLLECT-Fälle | c97f73e6… / 9e750b17… | identisch |
| Revisionsprotokoll Bank | 2.777 | 3.820 (+1.043: 1.019 Umsätze, 22 Importe, 1 Konto, 1 Mandant) |
| Umsätze ohne Mandant | 1.142 | 123 (nur die manuell erfassten, siehe 11.4) |

Jeder Revisionseintrag (`gesellschaft_zugeordnet`) enthält Datensatz, alten und neuen Wert, Import- bzw. Umsatz-ID und die Belegquelle mit Prüfsummen.

**Ausführung.** Eine einzige Anweisung (`scripts/security/bank-scope-backfill.sql`), die nichts ändert, wenn eine Belegprüfung abweicht (IBAN, Anzahl Umsätze/Importe, eigene Kontospalte je Zeile, fremder Mandant/Währung/unauflösbare Rechnung), und bei Wiederholung nichts ändert. Rückfall ohne Löschung: `bank-scope-backfill-undo.sql` (nicht ausgeführt).

**Vorbereitende Regeländerung.** Die bestehende Saldoregel hätte bei der Zuordnung alle 838 Rechnungen neu geschrieben und damit COLLECT-Abgleich, Auftragsverknüpfung, GoBD-Prüfung und Statusbezeichnungen ausgelöst. Sie wurde so präzisiert, dass eine **Erstzuordnung** des Mandanten nur Rechnungen eines *anderen* Mandanten neu bewertet (nur dort ändert sich der Zahlungsnachweis). Alle anderen Änderungen wirken wie bisher. Nachweis in der isolierten Prüfung: gleicher Endzustand wie mit der alten Regel; gleiche Mandantenrechnungen werden gar nicht geschrieben.

**Wirkung auf Rechte.** Keine Regel und kein Recht wurde geändert. Die bestehende Zugriffsregel für Bankumsätze verlangt aber einen Mandanten: Solange er leer war, sahen nur Super Admins die Umsätze; jetzt sehen sie auch Admins mit Zugriff auf Alix Germany im Buchungskreis EU – so, wie die Regel es vorsieht. Manuelle Zahlungsbuchungen auf SPK-Umsätzen sind damit wieder möglich (seit den Schutzregeln von heute früh waren sie mangels Kontonachweis gesperrt).

### 11.3 Abgleichliste vom 01.09.2026 (142 Zeilen, 129 Bankbewegungen)
Die 13 zusätzlichen Zeilen sind die Aufteilung von 10 Sammelzahlungen (Nr. CSV 1, 2, 3, 7, 8, 23, 110, 126, 128, 129). Je Gruppe: Summe der Zeilen = „Betrag Buchung“ exakt, ein Zahler, ein Datum; die Zuordnungen je Gruppe ergeben netto genau den Bankbetrag. Keine Doppelzahlung, nichts storniert. Sonst gefunden: keine Überzuordnung eines Umsatzes, keine identischen Umsätze über mehrere Importe außer 11.5; die fünf bekannten Mehrfachzuordnungen sind alle ausgeglichen.

### 11.4 123 manuell erfasste Rücklastschriften ohne Konto (−56.203,67 EUR) – unverändert
Keine Bankauszugszeilen, sondern manuelle Dokumentation bestätigter Rücklastschriften (ohne Import, ohne Bankreferenz). **Kein Konto zugeordnet**, keine Bankbewegung erzeugt. Klassifizierung in `docs/finanz-klaerliste-manuelle-ruecklastschriften-2026-12-28.csv` (IDs, Datum, Betrag, Rechnungshinweis, ohne Kundennamen):
- 25 mit exakter Abstammung von einer SPK-Originalzahlung (Betrag, Währung, Reihenfolge),
- 2 mit verknüpfter Originalzahlung, aber abweichendem Betrag oder Datum,
- 96 ohne verknüpfte Originalzahlung.
- 6 Zeilen (3 Paare: INV-11244, INV-11252, INV-11950) wurden im Abstand von Sekunden bis Minuten zweimal mit gleichem Betrag erfasst – mögliche Doppelerfassung, **nur gekennzeichnet, nicht geändert**.
In der Buchungsliste tragen diese Zeilen jetzt den Hinweis „Manuell dokumentiert · Konto noch offen“. Sie halten die Mahnsperre weiter aufrecht (11.7) – bewusst kein Umgehen.

### 11.5 Doppelt importierter Bankumsatz −633,22 EUR vom 05.08.2026 (gekennzeichnet)
Gleicher Rohumsatz in zwei Importen. Verbuchte Zeile 42891571… mit Rücklastschrift eda7dbe3… (INV-11132, Mahnprozess) **unverändert**. Zweite Zeile bca38fc0… (schon „ignoriert“, keine Zuordnung) ist jetzt als Dublette der ersten gekennzeichnet; ihre offene Prüfung c64e3625… (ohne Rechnung, ohne Gebühr, nie bestätigt) steht auf „doppelt“. Damit kann daraus keine zweite Gebühr oder Mahnung entstehen. Revisionseintrag `dublette_gekennzeichnet`; nichts gelöscht.

### 11.6 Importe ohne eigene Zeilen – keine „Lücken“, sondern gelöschte Zeilen
9 Importe haben heute keine Umsatzzeilen (8 „verarbeitet“ mit zusammen 153 gemeldeten Umsätzen, dazu die PDF-Liste). Das Revisionsprotokoll zeigt **155 Löschungen durch Benutzer**: 7 am 05.08., **18 am 21.08.** (Tag des Imports von Outbank_Export_202608201.csv mit 18 Zeilen), **129 am 01.09.** (Tag des Imports von Outbank_Export_20260901.csv; danach wurde die Abgleichliste mit denselben 129 Bewegungen importiert), 1 am 05.11. Der Inhalt der gelöschten Zeilen ist im Protokoll nicht gespeichert. Am 28.08. wurden 18 Rücklastschriften manuell erfasst (−8.392,73 EUR).

Folge: Die 19 vom Eigentümer benannten Originalumsätze (18 aus …202608201.csv: 17 Rückbelastungen −7.702,78 und eine Überweisung −2.000,00; 1 aus …202608052.csv: +396,67 vom 15.07.) fehlen als Bankzeilen, wurden aber **nach dem Import bewusst entfernt**. Die 17 Rückbelastungen sind sehr wahrscheinlich dieselben Vorgänge wie manuell erfasste Rücklastschriften (dort Rechnungsbetrag, auf dem Auszug Rechnungsbetrag plus Bankgebühr – deshalb kein Betragstreffer). **Nicht erneut importiert:** ein Wiederimport ohne Einzelabgleich würde dieselben Rücklastschriften doppelt führen. Die Originaldateien wurden von der ausführenden Stelle nicht geladen. Die Importe bleiben unverändert als „verarbeitet“ stehen; Status nicht umgeschrieben. Angebot: gezielte Wiederaufnahme Zeile für Zeile gegen die manuell erfassten Fälle nach Freigabe.

### 11.7 Bankdatensperre – Stand je Konto
- **SPK AL:** Kontoinhaber, Mandant, Firma belegt. Letzter vollständiger Kontoauszug bis **15.12.2026** → veraltet → Mahnungen/Eskalationen bleiben gesperrt, bis der angekündigte vollständige Auszug ab 16.12. importiert ist.
- **DB AL:** bleibt erhalten, als „nicht freigegeben“ hinterlegt (Einstellung `bank_accounts_not_released`, Revisionseintrag). Blockiert SPK AL nicht mehr, solange dort keine Umsätze liegen und die automatische Buchung aus ist; Zahlungen können auf DB AL nicht gebucht werden.
- **123 manuelle Zeilen ohne Konto:** halten die Sperre weiterhin aufrecht. Das ist die einzige verbleibende Sperrursache neben dem veralteten Auszug und braucht eine Eigentümerentscheidung (11.10).
- Neu: Als aktueller Auszug zählt nur ein vollständiger Kontoauszug (CSV, MT940, CAMT.053). Dateien mit „nur_“, „gefiltert“, „Teil“, „Abgleich“, „Abstimm“ im Namen, Tabellen und PDF-Listen heben die Sperre nie auf (z. B. Outbank_Export_20261105_nur_Kunden.csv). Der Import zeigt dazu einen Hinweis.

### 11.8 Mahnwesen
**Sechs Stufe-4-Historien (nur beurteilt, nichts geändert):** alle 20 Versände durch denselben Benutzer, Vorlage identisch je Rechnung. 2025-12-0001 (offen 11,90 EUR): sieben Versände am 21.09. zwischen 00:50 und 06:25 UTC mit identischem Inhalt und Empfänger – sechs davon sind Wiederholungen ohne neuen Anlass; dazu je einer am 26.09. und 20.11. Die übrigen fünf Rechnungen: Versand am 21.09. und erneut am 26.09. (fünf Tage später, identischer Inhalt) bzw. am 20.11. (zwei Monate später; bei 2025-06-0363 mit geändertem Betrag). Ob fünf Tage eine neue Mahnperiode sind, ist eine fachliche Entscheidung (11.10).

**Neu, live in der Datenbank:** Reservierung vor dem E-Mail-Versand in Offene Posten Light. Je Rechnung, Mahnstufe und Weg wird innerhalb des Mindestabstands (Vorgabe 24 Stunden, Einstellung `op_light_dunning_min_interval_hours`) höchstens eine Mahnung reserviert – auch bei gleichzeitigen Klicks. Keine Reservierung bei bezahlter, stornierter, abgegebener Rechnung oder aktiver Klärung/Mahnsperre. Ein unbestätigter Versand bleibt reserviert und wird nicht automatisch wiederholt; nur eine ausdrückliche Ablehnung gilt als fehlgeschlagen. Der Versand erhält einen festen Schlüssel je Reservierung. Die sieben Versände vom 21.09. wären damit nicht möglich gewesen.

**Nicht umgesetzt:** dieselbe Reservierung für SMS aus Offene Posten Light und für den Versand aus dem Mahnwesen (dort bestehen Statusprüfung und fester Versandschlüssel je Mahnung); Ratenplan als serverseitiger Sperrgrund; Ableitung des aktiven Mahnstatus aus der Historie. Änderungen an Serverdiensten können derzeit nicht bereitgestellt werden (Supabase lehnt Bereitstellungen wegen zu vieler gespeicherter Schlüssel ab – Stand der letzten Versuche von heute früh, nicht erneut versucht).

### 11.9 Prüfungen
- Isolierte Wegwerf-Datenbank, künstliche Daten, wörtlich übernommene Live-Regeln: Kontozuordnung/Sperre **42**, Mahnreservierung **20** (inkl. acht parallele Versuche), Zahlungs-/Gebührensicherungen **26**, Dublettensperre **11**, Gegenbuchungskorrektur **18** – zusammen 117 bestanden.
- App-Tests: **868 / 147 Dateien** bestanden (13 neue), Typprüfung „build OK“.
- Produktion: keine Testzeilen, kein Versand, keine Bankbewegung, keine Gebühr, keine Rechnung geändert. Nicht isoliert nachgebaut wurden COLLECT-Abgleich und Auftragsverknüpfung – sie werden bei der Zuordnung nachweislich nicht ausgelöst.
- Nicht geprüft: angemeldete Bedienung im Browser (kein Mitarbeiterzugang aus der Arbeitsumgebung); SEPA-Exportkette (weiterhin 0 Mandate, 0 Läufe, nichts erfunden).
- 303 vorbestehende Datenbank-Prüfhinweise unverändert; die beiden neuen Hinweise der Mahnreservierung wurden behoben (Funktionskörper im geschützten Bereich, außen nur Weiterleitung mit Benutzerrechten).

### 11.10 Was live ist – und was nicht
Live: Kontozuordnung SPK AL, manuelle Zahlungsbuchung auf belegten SPK-Umsätzen, Dubletten-/Betrags-/Gesellschaftssperren, Vorschlagsabgleich, verschärfte Auszugsregel, Mahnreservierung (E-Mail, Offene Posten Light), 42-EUR-Vorgabe ohne automatische Gebühr.
**Nicht live:** automatische Zahlungsbuchung und jeder automatische Mahn-/Eskalationsversand. Voraussetzungen: (1) vollständiger Sparkassen-Auszug ab 16.12.2026 als Upload; (2) Entscheidung, ob die 123 manuell dokumentierten Rücklastschriften die Mahnsperre weiter halten oder als reine Dokumentation gelten; (3) Mindestabstand zwischen zwei Mahnungen derselben Stufe; (4) Bereinigung der Supabase-Schlüsselgrenze für Serverdienste; (5) Vertrags-/Rechtsfreigabe der 42-EUR-Gebühr; (6) Entscheidung zur Wiederaufnahme der 19 entfernten Auszugszeilen.

### 11.11 Unabhängige Prüfung und Veröffentlichung
Die unabhängige Prüfung meldete 0 kritische und 1 hohen Befund: Ein nicht freigegebenes Konto wäre auch dann von der Sperrprüfung ausgenommen geblieben, wenn es später einen Mandanten und passende Umsätze erhält. Behoben per weiterer additiver Regeländerung: Die Ausnahme gilt nur, solange auf dem Konto **keine** Umsätze liegen. Zusätzliche Prüfung ergänzt (Kontozuordnung/Sperre jetzt 43 Prüfungen, Zahlungssicherungen 26 erneut bestanden). Kein zweiter unabhängiger Durchlauf dieser Korrektur.

## 12. Fortsetzung 28.12.2026 08:40 UTC – Eigentümerentscheide, Prüfliste, Einzelfall-Sperre, einheitliche Mahnreservierung

### 12.1 Entscheide des Eigentümers
1. Geprüfte Fassung nach erfolgreicher Sicherheitsprüfung veröffentlichen.
2. Die 123 manuellen Rücklastschriften bleiben unverändert; Einzelfallprüfung, betroffene Rechnungen je Rechnung gesperrt.
3. Mindestabstand 7 Tage für eine erneute automatische Mahnung derselben Stufe; manuelle Wiederholungen gegen Doppelversand geschützt.
4. ElevenLabs-Verbindung nicht trennen, keine Schlüssel löschen.

### 12.2 Prüfliste der 19 entfernten Auszugszeilen (live, nur Protokoll)
- Ablage: bestehendes Bankprotokoll (`bank_audit_log`), Aktion `auszugszeile_pruefliste`, Liste `entfernte_auszugszeilen_2026_07_08`, Mandant DE. Lesbar nur für Admin und Super Admin. Keine neue Tabelle.
- 19 Einträge, davon 17 mit ursprünglichem Zahlungsumsatz. Je Eintrag: CSV-Zeile, Datum, Bankbetrag, Hauptforderung, Bankentgelt, Rechnungsnummer, ursprünglicher Zahlungsumsatz (ID, Buchungsdatum, Betrag, Status, Rücklastschrift-Kennzeichen), vorhandene Rücklastschrift-Fälle (ID, Datum, Betrag, Status, Gebührenbeleg), Rechnungsstand zum Eintragszeitpunkt, Prüfvorschlag, Belegquelle.
- Vor dem Eintrag gegen die Datenbank geprüft: alle 17 Zahlungsumsätze existieren, Buchungsdatum 17.08.2026, Betrag = Hauptforderung, je genau eine Rechnungszuordnung mit der genannten Rechnungsnummer, Konto und Mandant gesetzt.
- Summen: Hauptforderung der 17 Zeilen 7.615,06 EUR; davon 7 Zeilen ohne erfassten Rücklastschrift-Fall mit 3.174,72 EUR (INV-11239, INV-11246, INV-11288, INV-11257, INV-11323, INV-11308, INV-11178).
- Rücklastschrift-Kennzeichen am ursprünglichen positiven Zahlungsumsatz gesetzt bei 5 Zeilen: INV-10844, INV-11178, INV-11181, INV-11246, INV-11299 – als Prüfpunkt vermerkt, nicht geändert.
- Sonderfälle als Vorschlag vermerkt: INV-11244 (zwei echte Rückbelastungen 439,91 und 206,67, zwei manuelle Fälle je 439,91), INV-11252 (eine Rückbelastung, zwei manuelle Fälle), INV-11181 (manuell 984,72 statt 484,72), INV-11242/INV-11299 (spätere Zahlung 15.09.), Zeile 3 (Bankausgang −2.000,00, keine Kundenzahlung), Zeile 19 (+396,67 vom 15.07., abweichender Zahler/Mandat, INV-10846).
- Die Prüfsummen der Originaldateien stammen vom Eigentümer und wurden hier nicht nachgerechnet; die Originaldateien waren aus der Arbeitsumgebung nicht lesbar.
- Nicht geändert: Rechnungen, Zahlungen, Zuordnungen, Rücklastschrift-Fälle, Gebührenbelege. Kontrollwerte nach dem Eintrag unverändert: 1.142 Umsätze / 356.966,31 EUR, 1.025 Zuordnungen / 345.330,75 EUR, 145 Rücklastschrift-Fälle, 139 Gebührenbelege mit einheitlichem Altbetrag.

### 12.3 Einzelfall-Sperre je Rechnung (live in der Datenbank)
- `bank_invoice_review_hold`: Eine Rechnung ist gesperrt, solange sie zu einer manuell erfassten Rücklastschrift oder zu einer Zeile der Prüfliste gehört und für diesen Bankumsatz kein Protokolleintrag `einzelpruefung_abgeschlossen` vorliegt. Die Sperre wird abgeleitet, nichts wird an der Rechnung gespeichert.
- Stand: 140 Bankumsätze in offener Einzelprüfung (123 manuelle Rücklastschriften + 17 Prüfzeilen), 127 betroffene Rechnungen.
- Freigabe je Fall: ein Protokolleintrag durch Admin oder Super Admin. Eine Bedienoberfläche für diesen Abschluss gibt es noch nicht.
- Wirksam ab sofort in der Mahnreservierung der offenen Posten (E-Mail und SMS). In den Versanddiensten erst nach deren Bereitstellung (12.5).

### 12.4 Einheitliche Mahnreservierung der Versanddienste
- Datenbank (live): `finance_dunning_claim` / `finance_dunning_finish`, nur für die Serverdienste. Schlüssel: Vorgang + Stufe + Kanal. Automatische Läufe: 7 Tage (`dunning_auto_min_interval_hours`, Vorgabe 168). Manuelle Wiederholung: 24 Stunden Schutz gegen Doppelversand (`op_light_dunning_min_interval_hours`, Vorgabe 24). Unklares Versandergebnis bleibt reserviert; nur eine ausdrückliche Ablehnung gibt frei. Reservierungen sind unveränderliche Zeilen im bestehenden Protokoll.
- Grenze: Der Schlüssel gilt je Vorgang des jeweiligen Mahnwegs (Mahnung je Kunde/Währung, Inkassofall, Rücklastschrift, Auftrag, Ratenerinnerung). Eine wegübergreifende Sperre „dieselbe Rechnung über zwei verschiedene Mahnwege“ gibt es nicht; die Einzelfall-Sperre (12.3) gilt dagegen für alle Wege.
- Serverdienste im Repository umgesetzt und typgeprüft, **nicht bereitgestellt**:

| Dienst | Vorgang | Stufe | Kanal | Art |
|---|---|---|---|---|
| finance-reminder-send | Kunde + Währung | Mahnstufe | E-Mail | automatisch bei Maschinenaufruf, sonst manuell |
| collect-send-dunning | Inkassofall | Stufencode | E-Mail | manuell |
| collect-send-sms | Inkassofall | Stufencode | SMS / WhatsApp | automatisch bei Zeitplan, sonst manuell |
| bank-return-dunning-escalate | Rücklastschrift | nächste Stufe | E-Mail | automatisch bei Zeitplan |
| return-debit-dunning-resend | Rücklastschrift | aktuelle Stufe | E-Mail | manuell |
| send-anzahlung-mahnung | Auftrag | Stufen-ID | E-Mail / SMS | manuell |
| rz-reminder-send | Kunde + Rechnung + Fälligkeit | Erinnerung | E-Mail | automatisch bei Modus auto |
| cmr-dunning-run | Rechnungsdokument | nächste Stufe | E-Mail | automatisch |
| op-light-send-sms | Rechnung | – | SMS | zusätzliche serverseitige Einzelfall-Sperre |

### 12.5 Blockade der Bereitstellung
- Versuch 28.12.2026 08:49 UTC über den regulären Weg, alle neun Dienste in einem Auftrag: abgelehnt mit „There are too many secrets to deploy edge functions“. Kein Dienst wurde bereitgestellt.
- Ursache: Schlüsselgrenze des Projekts; seit der erneuten ElevenLabs-Verknüpfung wieder erreicht. Auftragsgemäß keine Verbindung getrennt, kein Schlüssel gelöscht.
- Nötig: Freigabe, entweder die ElevenLabs-Verknüpfung kurz zu lösen oder ungenutzte Schlüssel zu entfernen; danach diese neun Dienste bereitstellen.
- Dateien: `supabase/functions/_shared/dunning-claim.ts`, `_shared/dunning-claim_test.ts` und `index.ts` der neun Dienste aus 12.4.
- Folge bis dahin: Die Versanddienste arbeiten mit dem bisherigen Stand. Mahnungen und Eskalationen bleiben durch die Bankdaten-Sperre insgesamt gesperrt (letzter Umsatz 15.12.2026).

### 12.6 Importvorschau
- Der bestehende Bankimport zeigt vor der Übernahme eine Vorschau und legt nur offene Buchungen mit Vorschlägen an; er bucht nichts. Neu: Zeilen, die nach Datum und Bankbetrag einer offenen Prüflisten-Zeile entsprechen, sind in der Vorschau als „Prüfliste · nur Vorschlag“ gekennzeichnet, mit Anzahl und Hinweis. Für die Wiederaufnahme lädt der Eigentümer die Originaldatei im Bankimport hoch; bereits vorhandene Zeilen werden als Dublette erkannt.

### 12.7 Rücklastschriftgebühr
- Einstellung geprüft: 42,00 EUR als künftige Vorgabe, Freigabe erforderlich, automatische Gebührenerzeugung aus, Altbelege unverändert. Keine Gebühr erzeugt.

### 12.8 Prüfungen
- App-Regression nach dem letzten Fix wiederholt: 874 Tests in 148 Dateien bestanden.
- Isolierte Datenbankprüfungen (lokale Wegwerf-Datenbank, künstliche Daten): 26 + 11 + 18 + 43 + 26 + 21 = 145 bestanden, darunter je 8 parallele Reservierungen (genau eine gewinnt) und 6 parallele Abschlüsse (genau einer zählt).
- Serverdienst-Tests: 25 bestanden (Reservierungsbaustein, Sicherheitssperren, Abgabe-Regeln). Typprüfung aller neun Dienste ohne Fehler.
- Sicherheitsscan (Basisprüfung) 28.12.2026 08:51 UTC: keine Befunde. Tiefenscan nicht gestartet.
- Nicht geprüft: angemeldete Bedienung im Browser; die Versanddienste im Echtbetrieb (nicht bereitgestellt); SEPA-Kette (0 Mandate/Läufe).

### 12.9 Unverändert aus
Automatische Zahlungsbuchung, automatischer Mahnversand, Inkassoübergabe, Gebührenerzeugung. Die drei Gegenbuchungen aus Abschnitt 10 wurden nicht wiederholt. DB AL bleibt erhalten und ausgeschlossen.

### 12.10 Unabhängige Nachprüfung (28.12.2026 08:58 UTC)
Ergebnis: 0 kritische, 2 schwere Befunde – beide im Repository behoben, wegen der Schlüsselgrenze ebenfalls nicht bereitgestellt.
1. Die Rücklastschrift-Mahnung aus der Oberfläche ruft den zentralen E-Mail-Versand direkt auf und hätte Sperre und Reservierung umgangen. Behoben im zentralen Versand (`send-transactional-email`): Einzelfall-Sperre für Mahnung, Rücklastschrift-Mahnung und Gebührenrechnung nach Rechnungsnummern; Reservierung gegen Doppelversand für die Rücklastschrift-Mahnung direkt aus der Oberfläche (Empfänger + Rechnungsnummern + Stufe, 24 Stunden). Grenze: Schlägt ein solcher Versand ohne eindeutige Ablehnung fehl, bleibt die Mahnung 24 Stunden reserviert.
2. Automatischer Anzahlungs-Mahnlauf (`anzahlung-mahn-engine`) und Anzahlungs-SMS hatten weder Einzelfall-Sperre noch Reservierung. Behoben: Der Mahnlauf reserviert mit demselben Schlüssel wie die manuelle Anzahlungsmahnung (Auftrag, Stufe, Kanal; automatisch 7 Tage); `op-light-send-sms` prüft die Einzelfall-Sperre jetzt auch für Anzahlungs-SMS und Sperrankündigungen.
- Offene Frage der Prüfung geklärt: Benutzer können keine Protokollzeilen direkt anlegen (Einfügen für angemeldete Benutzer ist gesperrt); eine gefälschte Reservierung über diesen Weg ist nicht möglich.
- Damit warten elf Dienste auf Bereitstellung: die neun aus 12.4 sowie `send-transactional-email` und `anzahlung-mahn-engine`. Typprüfung aller elf ohne Fehler. Kein zweiter unabhängiger Durchlauf nach diesen Korrekturen.

### 12.11 Bereitstellung der elf Versanddienste (28.12.2026 09:07 UTC)
Nach ausdrücklicher Freigabe des Eigentümers wurde die ElevenLabs-Verknüpfung kurz gelöst, die elf Dienste wurden bereitgestellt und die Verknüpfung wurde wiederhergestellt (gleiche Verbindung, kein Schlüssel gelöscht). Bereitgestellt: send-transactional-email, anzahlung-mahn-engine, finance-reminder-send, collect-send-dunning, collect-send-sms, bank-return-dunning-escalate, return-debit-dunning-resend, send-anzahlung-mahnung, rz-reminder-send, cmr-dunning-run, op-light-send-sms. Kontrolle: alle elf sowie beide Telefoniedienste lehnen Aufrufe ohne Anmeldung mit 401 ab. Kein Versand ausgelöst; das Verhalten im echten Versand ist nicht geprüft, da Mahnungen wegen des Auszugsstands (15.12.) gesperrt bleiben.
