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

Gleiche Rechnungsnummer und Währung in mehr als einer Quelle: 0. Als „abgegeben“ markierte Rechnungen: 0. Laufende Rechtsfälle: 0. Rücklastschriften gesamt: 145.
Hinweis: Diese Zählung nimmt Entwürfe und stornierte Rechnungen nur über den Status „draft/void/paid“ aus; die Seite nutzt die etwas strengere bestehende Abfrage (zusätzlich „entwurf/storniert/cancelled“, Restbetrag über 0,009). Kleine Abweichungen zwischen dieser Tabelle und der Seite sind deshalb möglich und kein Buchungsfehler.

## 6. Offen / nicht umgesetzt

- Keine neuen serverseitigen Regeln für Zahlungsabgleich, Über-/Teilzahlung, Rücklastschriftgebühr (42 €), Mahnstopp oder Inkassoübergabe: Diese Abläufe bestehen bereits und wurden nicht verändert. Ihre Regeln wurden in diesem Auftrag nicht neu geprüft oder nachgewiesen.
- „Gesellschaft“ ist bei intern erzeugten, manuellen, ALIXSMART- und Shopify-Rechnungen die Rechnungsquelle. Die rechtliche Gesellschaft dieser Rechnungen liefert die bestehende Abfrage nicht; sie wird deshalb nicht geraten.
- Tagesbericht: Anzeige im System. Kein neuer Versand; der bestehende Morgenbericht blieb unangetastet.
- Angemeldete Prüfung im Browser war aus der Arbeitsumgebung nicht möglich (keine Sitzung für dieses Projekt). Startbildschirm und Bereichsseiten wurden in einer vorübergehenden, wieder entfernten Vorschau mit künstlichen Rollen bei 1280, 820 und 390 px geprüft; die vier Buchhaltungsbereiche mit echten Daten und die Leiste im angemeldeten Menü sind nicht im Browser geprüft.
