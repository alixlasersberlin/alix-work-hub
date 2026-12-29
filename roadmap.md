## Abschluss Mahnstufen + Einzelfall-Sperre 28.12.2026 20:45 UTC
- [x] Kanonische Mahnstufe je Mahnweg live (Mahnwesen/OP Light 1–4 = Inkasso reminder_friendly/dunning_1–3, CMR 1–3; Rücklastschrift/Anzahlung/Ratenerinnerung eigene Leitern); unklare Stufe oder Rechnung = kein Versand.
- [x] Einzelfall-Sperre auch für Prüflistenzeilen ohne Bankzeile (INV-10846), firmengenau; gezielter protokollierter Abschluss durch Admin/Super Admin.
- [x] Globale Sperre endet nur mit protokollierter Super-Admin-Bestätigung lückenloser Abdeckung je Konto; neuer Export oder Statuswechsel genügt nicht.
- [x] Direkter Mahn-Mailversand aus der Oberfläche (Sammel-Mail Anzahlungen) reserviert jetzt zentral.
- [x] Tests: 52 + 44 isolierte Datenbankprüfungen, 63 Serverprüfungen, 105 Bank-/Mahn-App-Tests, Live-Probe (zurückgerollt), 12 Dienste neu bereitgestellt, 16 Dienste 401.
- [ ] WARTET AUF NUTZER: vollständige Sparkassen-Auszüge 01.–28.12. (v. a. 02.–14.12., Ein- und Ausgänge), Originalquellen Juli/August, Nachweise DB AL; Auszug BI-2026-01002 (PDF-Abstimmliste, 0 Zeilen) steht noch „in Prüfung“ und verhindert die Abdeckungsbestätigung.
- [ ] Nicht gebaut: Schaltfläche für die Abdeckungsbestätigung (Dienst vorhanden, Super Admin); nicht geprüft: angemeldete Bedienung „Hinweis abschließen“.
- [ ] Bekannte Grenze: Sammel-Mail zu Anzahlungen und Anzahlungsmahnung erkennen sich nur über eine gemeinsame Rechnungsnummer.

## Fortsetzung Finanzauftrag 28.12.2026 19:44 UTC (zwei Befunde)
- [x] Saldo nach Rücklastschrift: Datenbank öffnet einmalig nur den zurückgebuchten Hauptbetrag, übrige Zahlungshistorie bleibt; Oberfläche schreibt den Saldo nicht mehr selbst. 26 Bestandsrechnungen nur markiert, Salden unverändert (nachgelesen).
- [x] Zentrale Mahnsperre je Forderung + Stufe über alle Kanäle/Wege (7 Tage automatisch, 24 h manuell); Mahn-SMS (Offene Posten Light, Anzahlungen, Gerätesperren) eingebunden, Vorankündigungen ausgenommen.
- [x] Tests: 44 isolierte Datenbankprüfungen inkl. 24/18/16 gleichzeitiger Anfragen und gemischter Zahlungsarten, 942 App-Tests, 43 SMS-/Reservierungsprüfungen, Live-Rollback-Proben, 18 Dienste 401. Unabhängige Prüfung: 1 hoher Befund (Rücklastschrift-Mahnlauf von Hand sperrte eigene Mail) behoben. 12 Dienste bereitgestellt.
- [x] Nelli Beauty / INV-5354 einmalig gebucht (Rücklastschrift 211,80 + Nachzahlung 206,67). Nicht wiederholen.
- [ ] WARTET: 26 Eingänge (11.298,34 EUR) und 6 Rücklastschrift-Fälle (2.419,43 EUR) in Prüfung mit Grund; 123 Altfälle durch berechtigte Person; Automatik bleibt AUS (Auszug 01.–28.12. lückenhaft, Juli/August-Originale, DB AL).
- [ ] Nicht geprüft: angemeldete Bedienung der geänderten Rücklastschrift-Bestätigung und der Mahn-SMS; 2 veraltete Serverprüfungen außerhalb der Buchhaltung (Dokumentversand, Kampagne) schlagen fehl.

## Finanzauftrag 28.12.2026 19:29 UTC (Eigentümerfreigabe)
- [x] 3 eindeutige Zahlungseingänge (1.428,54 EUR) und Rücklastschrift Tamo (516,33 EUR) einmalig gebucht, Probelauf vorher, Protokoll mit Vorher/Nachher-Saldo; 0 automatische Buchungen, keine Gebühr/Mahnung/Gerätesperre. Nicht wiederholen.
- [x] Tests: 175 Bank-/Finanzprüfungen, 49 Serverprüfungen, 18 Dienste live mit 401, Mahn- und Buchungssperren als Rollback-Probe; 12 Dienste neu bereitgestellt. Bericht in Files (ALIXWORK_Finanz_Abschlussbericht_2026-12-28.md).
- [ ] AUTOMATIK GESPERRT: vollständiger Sparkassen-Auszug 01.12.–heute fehlt (02.–14.12. keine Zeilen, 01./15.12. nur Eingänge); 123 manuelle Rücklastschriften ohne Konto.
- [ ] WARTET AUF ENTSCHEIDUNG: 27 Eingänge (11.505,01 EUR) und 7 Rücklastschrift-Fälle in Prüfung – Über-/Unterzahlungen, Gebührenrechnungen ohne Gesellschaft, Saldo-Neuberechnung bei Rechnungen mit Zahlungen außerhalb der Bank (INV-5354), Wedel (Widerspruch), Farah Beauty (Rechnung fehlt); zweiter Kanal derselben Mahnstufe.
- [ ] Nicht getestet: parallele Mahnanfragen, Offene Posten Light und Einzel-/Sammelansicht (Anmeldung nötig).

## Buchhaltung abarbeiten 28.12.2026 14:50 UTC
- [x] Freigabe des Auszugs gebaut (Importhistorie → „Auszug freigeben“): Eigentümerentscheid 14:50 UTC – Eingänge nur von Hand, Inkasso-Abgleich bucht aus freigegebenen Auszügen nichts; Status nur über geschützte Freigabe änderbar (Sperrprobe abgewiesen), Original + Begründung Pflicht, unveränderlicher Protokolleintrag. Dienste bereitgestellt. Angemeldete Bedienung ungeprüft, nicht veröffentlicht.
- [x] 28.12.2026 15:59 UTC: Original zu BI-2026-01022 vom Nutzer nachgereicht und Auszug von Hand freigegeben (Status freigegeben_manuell, Protokolleintrag vorhanden; 96 Zeilen, 0 Zuordnungen, 0 Fälle – nachgelesen).
- [x] 28.12.2026 16:06 UTC (Nutzerauftrag): 8 Rücklastschrift-Fälle zu den neuen Rückbelastungen von BI-2026-01022 im Status Prüfung angelegt (3.147,56 EUR; 0 Zuordnungen, keine Gebühr, keine Mahnstufe, je ein Protokolleintrag – nachgelesen). Nicht bestätigt.
- [x] 28.12.2026 16:20 UTC: Vorschlagsliste für die 30 Eingänge (12.933,55 EUR) nur lesend erstellt und in Files abgelegt: 2 passen genau, 5 offen mit Betragsabweichung, 6 Nachzahlungen nach Rücklastschrift (Fall zuerst bestätigen), 13 Rechnungen bereits als bezahlt geführt ohne Bankbezug, 4 Klärfälle. Nichts gebucht.
- [ ] WARTET AUF BUCHHALTUNG: 30 Eingänge von Hand zuordnen; die 8 Fälle prüfen (ursprüngliche Zahlung/Rechnung) und einzeln bestätigen; 123 alte Rücklastschriften in der Einzelprüfung abschließen. Die 8 neuen Rückbelastungen stehen nicht in der Einzelprüfung; Fälle dazu erst nach Freigabe von Hand.
- [x] Wegübergreifende Sperre gegen Doppelmahnung live in der Datenbank (Eigentümerentscheid 28.12.2026 15:07 UTC, 24 Stunden): Reservierungen merken Rechnungen, anderer Mahnweg wird abgewiesen, fehlgeschlagener Versand sperrt nicht; Rollback-Probe mit erfundenen Nummern bestätigt. Offene Posten Light in beide Richtungen eingebaut, dort nicht live geprobt (braucht Anmeldung). Zehn Versanddienste bereitgestellt.
- [x] Prüfliste der Einzelprüfung (123 manuelle Rücklastschriften + Prüflistenzeilen) als Excel-lesbare Datei aus der Einzelprüfseite herunterladbar; Abschluss je Fall bleibt bei der Buchhaltung.
- [ ] 19 entfernte Zeilen: wartet auf Upload der beiden Originaldateien Juli/August.

## Menü 28.12.2026 13:42 UTC
- [x] Alle Hauptgruppen auf Bereichsseiten und im Seitenmenü zunächst eingeklappt; einzeln wieder aufklappbar, Rechte und Links unverändert. Bereichsseite und tatsächlicher Arbeitsplatz-/KI-WATCH-Menüausschnitt isoliert im Browser geprüft, keine echte Anmeldung verfügbar.
- [x] Gelbe Menüfarben entfernt, einschließlich ALIX Copilot und KI WATCH; Menüakzent in Hell und Dunkel blau, rote Rückrufmeldung unverändert. Isolierter Browsercheck bestätigt; build OK. Menüänderungen noch nicht veröffentlicht.

## Vier Schritte nach Eigentümerfreigabe 28.12.2026 12:40 UTC
- [x] 96 Sparkassen-Bankzeilen in Prüfung übernommen (BI-2026-01022), Summen +12.933,55 / −39.375,46 EUR, 26 Rückbelastungen / 18 Altfälle nur vermerkt; 0 Zuordnungen / Fallanlagen / COLLECT-Ereignisse. Original-/Hash-/Feldkontrollsummen stimmen mit Einleser überein. Inkasso-Abgleich überspringt ungeprüfte Importe; Dienst bereitgestellt, ElevenLabs nicht getrennt. Original liegt in Files/Upload, noch nicht im bank-statements-Archiv (keine authentifizierte Sitzung verfügbar).
- [x] Einzelprüfung: geschützte Oberfläche mit Beleg, Prüfergebnis und Nachzahlungsbestätigung; service-only atomarer Abschluss mit aktiver Admin-/Super-Admin-Identität und bestehendem Elternzugriff, immutable Abschlussnachweis; keine automatische Korrektur. 37 gezielte Tests, isolierter Browsercheck, Deno check, build OK; unabhängige Prüfung ohne hohe/kritische Befunde; neue Funktion live mit ungültiger Anmeldung 401. Echte angemeldete Browserprüfung nicht verfügbar.
- [x] Veröffentlichung 28.12.2026 13:32 UTC angefordert (821d0394c); bestehender Versionsautomat erhöht bei Commit/Publish, aktuelle Grund-Sicherheitsprüfung ohne Befund. Fertige Bereitstellung noch nicht bestätigt; ältere Detailwarnungen bestehen.
- [x] Eine echte interne Testmail mit rein künstlichen Prüfzählern an buchhaltung@alix-operation.de über vorhandene Resend-Verbindung gesendet; 13:32:34 UTC, Provider-ID 01a2bcda-5420-759a-9677-97f7da8b8ae6. Einzelabruf bestätigt delivered; keine CC/BCC, keine Kundendaten. Nachweis in integration_logs. Kein erneutes Senden. Test deckt Connectorzustellung ab, nicht den authentifizierten produktiven notify-Endpunkt.

## Bankimport-Prüfbenachrichtigungen 28.12.2026
- [x] Zuverlässigkeitsauftrag 12:24 UTC: bisherigen Status bei wiederholter Vorschau aus geschütztem Versandnachweis lesen; Annahme und Unsicherheit unterscheiden, niemals automatisch erneut senden; Anbieter-ID speichern.
- [x] Veraltetes Einlesen nach Konto-/Bereichswechsel abbrechen; initiale Spaltenzuordnung löst nur einen Prüfhinweis aus. Kein Import oder Finanzschreiben durch Hinweise.
- [x] Versandadapter bereitgestellt, Deno check und build OK; 32 Tests mit künstlichen Daten und vollständig abgefangenem Versand bestanden; unabhängige Prüfung ohne kritische/hohe Befunde; bereitgestellter Dienst verweigert künstlichen ungültigen Token mit HTTP 401.
- [x] Empfänger buchhaltung@alix-operation.de bestätigt; bestehende Resend-Verbindung und Absender geprüft.
- [x] Neue Bankimport-Vorschauen melden Prüfzähler, Rückbelastungen, Dubletten, ungültige Zeilen und Prüflistentreffer; kein Datei-/Kundenversand, keine Finanzaktion.
- [x] Geschützte Reservierung in bestehenden integration_logs; identische oder unbestätigte Sendungen werden nicht erneut versendet.
- [x] 37 gezielte Tests bestanden, einschließlich tatsächlicher Importansicht mit künstlichen Daten; Server-Typprüfung und build OK; unabhängige Prüfung ohne kritische/hohe Befunde.
- [x] Nutzerfreigabe 28.12.2026 09:56 UTC ausgeführt: ElevenLabs kurz gelöst, bank-import-notify erfolgreich bereitgestellt und ElevenLabs unmittelbar wieder verbunden; Verknüpfung erneut geprüft, keine weiteren Schlüssel entfernt.
- [x] Live-Schutz geprüft: ungültige Anmeldung HTTP 401; Browser-Vorabprüfung HTTP 200 mit CORS. Kein echter E-Mail-Versand bei Tests.
- [x] Benachrichtigungs-Oberfläche bereits 12:39:49 UTC veröffentlicht (c82ffcc1b). Hinweise entstehen bei neuen Vorschauen, kein rückwirkender Hintergrundlauf. Neue Einzelprüfung 13:32 UTC zur Veröffentlichung angefordert.
- [x] Echte interne synthetische Testmail zugestellt (siehe vier Schritte); angemeldete Browserprüfung weiterhin nicht verfügbar. Tests selbst sind abgefangen; keine echten Zahlungsbuchungen oder Mahnungen.

## Hell / Dunkel 28.12.2026
- [x] Eigentümerfreigabe gespeichert; fünf Startkarten, Funktionen und Rechte erhalten.
- [x] Zentrale Hell-Dunkel-Auswahl im Start, in den Arbeitsbereichen und in der Personalisierung; Wiederherstellung und Farbschema für Hinweise.
- [x] Helle Grundgestaltung mit weißen Flächen, hellgrauem Hintergrund, dunkler Schrift und blauem Akzent.
- [x] Fehlerkontrolle: build OK; vollständige Regression 878 Tests / 149 Dateien; isolierter Browsercheck mit echtem Umschalter/Farbregeln (Hell/Dunkel, Neuladen, vier Dekorvarianten, 390 px). Geschützte Gesamtseiten nicht im Browser abgenommen: für externe Supabase keine Prüfanmeldung verfügbar.
- [x] Keine Veröffentlichung in diesem Auftrag ausgelöst; Vorschauänderungen gespeichert.

## Fortsetzung Buchhaltung 28.12.2026 08:40 UTC (Bericht Abschnitt 12)
- [x] Eigentümerentscheide festgehalten: 123 manuelle Rücklastschriften unverändert mit Einzelfall-Sperre; 7 Tage für automatische Wiederholung derselben Mahnstufe; ElevenLabs nicht trennen, keine Schlüssel löschen.
- [x] 28.12.2026 09:50 UTC: Importvorschau Sparkassen-Auszug 15.–28.12. (96 Zeilen) nur lesend erstellt – 0 Duplikate zum Bestand, 26 Rückbelastungen (18 bereits manuell erfasst, 8 ohne Fall), 1 Rückbelastung („REJECT“) vom Import nicht erkannt; nichts importiert
- [x] Erkennung „REJECT“ als eigenständiges Bankkennzeichen bei Ausgängen ergänzt; reine Importvorschau als neue Dateiversion aktualisiert, ohne Import oder finanzielle Aktion.
- [x] Reiner Import am 28.12.2026 nach Eigentümerfreigabe übernommen (BI-2026-01022), 18 Altfälle nur vermerkt. Die fachlichen Entscheidungen zu 8 neuen Rückbelastungen und 30 Eingängen bleiben der Buchhaltung vorbehalten.
- [x] Prüfliste der 19 entfernten Auszugszeilen im Bankprotokoll angelegt (17 mit ursprünglichem Zahlungsumsatz, 7.615,06 EUR; 7 ohne Rücklastschrift-Fall, 3.174,72 EUR); vorher gegen die Datenbank geprüft; keine Rechnung, Zahlung, Gebühr oder Altfall geändert.
- [x] Einzelfall-Sperre je Rechnung live in der Datenbank: 140 Bankumsätze in offener Einzelprüfung, 127 Rechnungen; wirkt in der Mahnreservierung der offenen Posten.
- [x] Einheitliche Mahnreservierung in der Datenbank live; neun Versanddienste im Repository umgesetzt und typgeprüft.
- [x] Importvorschau kennzeichnet Zeilen der Prüfliste („nur Vorschlag“).
- [x] 42-EUR-Vorgabe geprüft: Freigabe erforderlich, Automatik aus, Altbelege unverändert.
- [x] 874 App-Tests / 148 Dateien, 145 isolierte Datenbankprüfungen, 25 Serverdienst-Tests, Basis-Sicherheitsscan ohne Befund.
- [x] Unabhängige Nachprüfung: 0 kritische, 2 schwere Befunde (Rücklastschrift-Mahnung aus der Oberfläche, automatischer Anzahlungs-Mahnlauf/Anzahlungs-SMS) im Repository behoben; zusätzlich send-transactional-email und anzahlung-mahn-engine bereitzustellen (insgesamt elf Dienste). Kein zweiter Durchlauf.
- [x] Elf Versanddienste am 28.12.2026 09:07 UTC bereitgestellt (ElevenLabs kurz gelöst und wieder verknüpft). Frühere Blockade: Bereitstellung der neun Versanddienste (op-light-send-sms, finance-reminder-send, collect-send-dunning, collect-send-sms, bank-return-dunning-escalate, return-debit-dunning-resend, send-anzahlung-mahnung, rz-reminder-send, cmr-dunning-run) – abgelehnt 28.12. 08:49 UTC wegen Schlüsselgrenze. Braucht Freigabe: ElevenLabs kurz lösen oder ungenutzte Schlüssel entfernen.
- [x] Bedienoberfläche Einzelprüfung mit geschütztem Abschlussnachweis ergänzt; die tatsächliche Beleg-/Nachzahlungsprüfung der 123 + 19 Fälle bleibt bei der Buchhaltung, kein Fall automatisch freigegeben.
- [x] Wegübergreifende Sperre derselben Rechnung über verschiedene Mahnwege: siehe „Buchhaltung abarbeiten 28.12.2026“.
- [ ] WARTET AUF NUTZER: vollständiger Sparkassen-Kontoauszug ab 16.12.2026; Originaldateien Juli/August im Bankimport bereitstellen, falls die Zeilen wieder aufgenommen werden sollen.
- [ ] Automatische Zahlungsbuchung, Mahnung, Inkasso und Gebührenerzeugung bleiben AUS.

## Fortsetzung 28.12.2026 07:21 UTC
- [x] Veröffentlichung bestätigt: app.alixwork.de und alix-pro-hub.lovable.app liefern Version 6.06 mit der Mahnreservierung (Stand 4617290ee).
- [x] Bereitstellung voice-callback-request / voice-customer-lookup erneut versucht: weiterhin abgelehnt (99 gespeicherte Schlüssel). Nichts gelöscht.
- [x] Eigentümerfreigabe 28.12.2026 07:27 UTC: ausschließlich MFA_ENCRYPTION_KEY gelöscht; anschließend Liste geprüft, Schlüssel nicht mehr vorhanden (98 gespeicherte Schlüssel). Keine weiteren Schlüssel gelöscht.
- [x] 28.12. 08:33: ElevenLabs-Verknüpfung dieses Projekts mit Freigabe gelöst (Arbeitsbereichszugang und Sprachagent unverändert); danach voice-callback-request und voice-customer-lookup erfolgreich bereitgestellt. Namensfrage/Namenergänzung und Zweitanruf-Regel sind live; persönliche Namensfreigabe bleibt erforderlich. Echter Testanruf steht aus.
- [ ] BLOCKIERT: Abgleich der 19 entfernten Auszugszeilen – Löschprotokoll enthält keine Zeileninhalte, Originaldateien im privaten Speicher sind aus der Arbeitsumgebung nicht lesbar. Benötigt: Upload der beiden Dateien Outbank_Export_202608201.csv und Outbank_Export_202608052.csv.

## Finanzauftrag 28.12.2026 06:50 UTC + Ergänzung 07:06 UTC (Bericht Abschnitt 11)
- [x] SPK AL (endet 9595) der Alix Lasers GmbH zugeordnet: 1 Konto, 22 Importe, 1.019 Umsätze, Firmierung am Mandanten DE; 1.043 Revisionseinträge; Rechnungen/Zuordnungen/Originale prüfsummenidentisch.
- [x] Drei Gegenbuchungen bereits erledigt (Abschnitt 10) – nicht wiederholt.
- [x] Mahnsperre: nur vollständiger Kontoauszug zählt; DB AL erhalten und als nicht freigegeben ausgeschlossen (Eigentümerentscheid 07:06 UTC).
- [x] Doppelter Rohumsatz −633,22 vom 05.08.2026: Zweitzeile als Dublette, Zweitprüfung „doppelt“; Original unverändert.
- [x] Mahnreservierung vor E-Mail-Versand in Offene Posten Light (Datenbank + Oberfläche); 20 isolierte Prüfungen.
- [x] 123 manuelle Rücklastschriften klassifiziert (25/2/96, 3 mögliche Doppelerfassungen), Klärliste in docs; nichts geändert.
- [x] 19 „Importlücken“: Zeilen wurden nach dem Import von Benutzern gelöscht (155 Löschprotokolle); kein Wiederimport wegen Doppelzählungsgefahr.
- [x] 117 isolierte Datenbankprüfungen, 868 App-Tests / 147 Dateien, build OK.
- [x] Letzter Anruf ohne Eintrag/E-Mail: Ursache Schutzgrenze 3 Meldungen je Rufnummer/Stunde (12× abgewiesen); nichts geändert.
- [ ] WARTET AUF NUTZER: vollständiger Sparkassen-Kontoauszug ab 16.12.2026 (CSV/CAMT) als Upload – bis dahin Mahnungen/Eskalationen gesperrt.
- [ ] WARTET AUF ENTSCHEIDUNG: 123 manuelle Zeilen ohne Konto halten die Mahnsperre; Mindestabstand je Mahnstufe (Vorgabe 24 h); Wiederaufnahme der 19 entfernten Auszugszeilen; Grenze der Rückrufmeldungen je Rufnummer.
- [x] 28.12. 09:35: Mahn-SMS aus Offene Posten Light wird vor dem Versand reserviert (gleiche Regel wie E-Mail); eingehaltener Ratenplan sperrt die Mahnung in der Datenbank, solange die fälligen Raten durch eingegangene Zahlungen gedeckt sind (Prüfbefund behoben). 25 isolierte Prüfungen.
- [ ] NICHT UMGESETZT: Reservierung in den übrigen Mahnwegen (Mahnwesen-Versand, ALIX COLLECT, Rücklastschrift-, Anzahlungs- und RZ-Mahnung) – braucht Serverbereitstellung; Schlüsselgrenze beachten.
- [ ] NICHT GEPRÜFT: angemeldete Bedienung im Browser; SEPA-Exportkette (0 Mandate/Läufe).
- [ ] Automatische Zahlungsbuchung und automatischer Mahnversand bleiben AUS.

## Verbindliche Namensfrage und sichere Ergänzung (28.12.2026)
- [x] Rückruf vor Anlage nur nach Namensfrage vorbereitet; verweigerte Angabe darf leer bleiben.
- [x] Exakt gleichen Rückruf atomar nur bei leerem Namensfeld ergänzen vorbereitet, mit Verlauf und Versionsschutz; keine neue Benachrichtigung, persönliche Freigabe unverändert.
- [x] 77 isolierte Deno-Tests bestanden, Deno check und Build OK; unabhängige Prüfung 0 kritische/hohe Befunde. Keine echten Rückrufe oder Mails für Tests.
- [x] voice-callback-request bereitgestellt (siehe oben); bestehender Rückruf b0c53e1b nicht verändert.
- [x] ElevenLabs-Anweisung und Werkzeugvertrag gespeichert und nachgelesen; übrige Gesprächskonfiguration unverändert. Namensfrage vor Anlage, bei duplicate true niemals weitere E-Mail, Namenergänzung nur bei name_updated true bestätigen.
- [ ] Echten neuen Anruf mit Namensfrage prüfen: noch kein anschließender Testanruf; vorbereitete Speicherung erst nach erfolgreicher Bereitstellung testen.

## Rückrufnachtrag und Namensansprache (28.12.2026, 06:37 UTC)
- [x] Dieter Altner nach Originalbeleg einmalig in Sales nachgetragen, Rufnummer vorhanden, keine erneute E-Mail; Gespräch conv_8601maxftg39ecat1ev0w9m4v74w, Rückruf a08faa5e-ce66-4875-aae5-61211fdcd6a3.
- [x] Zweites getrenntes Kundengespräch als Voraussetzung implementiert: 70 isolierte Deno-Tests, Deno-Typprüfung und Build OK; unabhängige Prüfung 0 kritische/hohe Befunde. Persönliche Freigabe bleibt erforderlich.
- [x] voice-customer-lookup bereitgestellt (siehe oben).
- [x] Eigentümer bestätigt: persönliche Freigabe je Kunde bleibt erforderlich.

## Finanz-Abnahme – konkreter Eigentümerauftrag 28.12.2026 05:21 UTC
- [x] Rückrufzentrale: Rufnummer jedes Anrufers künftig speichern und im Reiter „Anrufe ohne Rückrufwunsch“ anzeigen (Eigentümerfreigabe 28.12.2026).
- [x] Bestätigten Stand 767918e65 / veröffentlicht ab4bb36fd und vorhandene Duplikatsperre geprüft; keine doppelte Datenkorrektur.
- [x] Read-only-Revalidierung: 1.142 unzugeordnete Bankumsätze, drei Netto-Dubletten plus zwei schon korrigierte Verdachtsfälle, alte Imports, 139 Gebührenbelege à 45 EUR, sechs Versandhistorien, 0 SEPA-Mandate/Läufe. IDs/Summen/Grenzen in Bericht Abschnitt 9.
- [x] Additive Konto-/Mandanten-/Währungs-/Betragsgates für Allocations und bestehende FIBU-RPCs; direkte manuelle Zahlung benötigt Währungsnachweis. Keine RLS-Erweiterung, keine neue Tabelle.
- [x] 42 EUR als künftige Vorgabe gespeichert, keine Komponenten erfunden; ungeklärte neue Gebühren/Belastungen gesperrt, Altbelege und Statusfortschreibung erhalten.
- [x] Bankabgleich nur Shadow-Vorschläge; echte serverseitige Bankdaten-Mahnsperre in geprüften Mail/SMS/Eskalationswegen, sichere Vorschauen und normale Rechnungsversandwege getrennt, Zeitpläne erhalten.
- [x] 26 isolierte echte-RPC-/SQL-Tests, 11 separate Duplikats-Integrationstests, 15 Deno-Sicherheitstests, 855 Vitest-Tests; Typprüfung OK; Browser ohne Sitzung verlangt Login.
- [x] Unabhängige erneute Menü-/Finanzprüfung: 3 hohe Befunde behoben, gezielte Regressionen bestanden; vollständige Server-Typprüfung 12/12, gezielte Bereitstellung bestätigt, drei Live-401 ohne Nutzertoken. Kein zweiter unabhängiger Fix-Durchlauf.
- [x] Letzte Gesamtregression: 855 Tests / 145 Dateien, 26 + 11 isolierte PostgreSQL-Szenarien bestanden; aktuelle Typprüfung OK.
- [x] Sichere Teilveröffentlichung von 256211845 (Shadow/Sicherungs-Gates, keine Finanzschreibautomatik) angefordert; Publishing scheduled. Vorherige Veröffentlichung 767918e65 nachträglich bestätigt; Bericht Abschnitt 9.9.
- [ ] WARTET AUF HOSTING: vollständige Auslieferung von 256211845 noch nicht bestätigt. Keine vollständige Finanzautomatik behaupten.
- [x] Kontonachweis SPK AL erbracht und zugeordnet (Abschnitt 11); DB AL nicht freigegeben; 123 kontolose Zeilen bleiben Klärfall.
- [ ] WARTET AUF AKTUELLE KONTOAUSZÜGE: letzter verarbeiteter Kontoauszug bis 15.12.2026, kein konfigurierter Bank-API-Feed. Automatische Finanzschreib-/Mahnfreigabe bleibt gesperrt.
- [x] Drei Doppelzuordnungen (INV-11283, INV-11380, INV-12556; 1.071,06 EUR) nach Einzelabnahme des Eigentümers per protokollierter Gegenbuchung korrigiert; 18 isolierte Szenarien vorab bestanden, Rechnungen bleiben bezahlt, Originale erhalten. Bericht Abschnitt 10.
- [ ] NICHT ABGENOMMEN: atomare Versand-Claim-/Outbox-Kette je Rechnung/Stufe/neuer Mahnperiode, Inhalt/Freigabe der sechs Versandhistorien, vollständige SEPA-Integration und quellenübergreifender Inkasso-Nachzahlungsabgleich. Keine automatische neue externe Eskalation aktivieren.
- [ ] WARTET AUF VERTRAGS-/RECHTS- UND KOMPONENTENFREIGABE: konkrete Berechtigung zur 42-EUR-Gebühr; keine pauschale Belastung/andere Währungen.
- [ ] NICHT GEPRÜFT: angemeldete Mitarbeiter-Browserabnahme (extern verwalteter Zugang nicht verfügbar).

## Startbildschirm und Arbeitsbereiche
- [x] Freigegebene fünf Kacheln, vier Buchhaltungshubs, /home-Weiterleitung und individuelle Menüfreigaben unverändert erhalten; Details Bericht Abschnitte 1–9.

## KI WATCH – persönliche Auswahl (28.12.2026)
- [x] Auswahl „Nutzen / Nicht nutzen“ direkt hinter KI WATCH; persönliche Speicherung in bestehenden Einstellungen. Deaktivierung blendet Empfehlungen aus und stoppt KI-WATCH-Zählung; andere Menüeinstellungen unverändert.
- [x] Sechs gezielte Tests bestanden; Typprüfung fehlerfrei. Angemeldete Browseransicht nicht verfügbar, da für den extern verwalteten Zugang keine Sitzung erstellt werden kann.

## Mediapaket – sofortiger Rechnungsversand (27.12.2026)
- [x] Neue Erst- und Jahresrechnungen mit Original-PDF sofort versenden; sichere Sperre, Fehlerprotokoll, keine alten Rechnungen automatisch senden.
- [x] 60 Mediapaket-Servertests, 31 Ansichtstests und 8 Shopify-Regeltests bestanden; unabhängige Prüfung ohne kritische/schwere Befunde, geschützt bereitgestellt (401 ohne gültigen Zugang). Kein echter Kundenversand für Tests. Lokale Paketauflösung nach Testlauf wiederhergestellt; Gesamt-Typprüfung fehlerfrei.

## ALIX Last Offer Management (27.12.2026)
- [x] Eigene Tabellen lo_* (nur Super Admin lesbar, kein Browser-Schreiben), Serverdienst last-offer, Kundenlink/Twilio-Gegenstelle last-offer-public, Rückmeldung im bestehenden resend-webhook ergänzt, Seite /verkauf/letztes-angebot, Kundenansicht /sonderangebot/:token, stündlicher Abgleich last-offer-tick (Minute 7).
- [x] Geprüft: 47 automatische Tests (Preis/Steuer/Rabatt, Kanalprüfung, Texte, CSV, Signaturen, Filter/Auswahl/Blättern, Rollensperre der Seite), zurückgerollter Datenbank-Prüflauf mit künstlichen Vorgängen (Doppelversand, gelb erst nach Annahme, 5-Tage-Frist, Antwort-Abbruch, Ablauf, unveränderbarer Aktenvermerk), 9 Live-Abweisungen ohne Anmeldung/mit falscher Signatur, PDF und Kundenansicht im Browser mit künstlichen Daten.
- [ ] NICHT GEPRÜFT: angemeldeter Durchlauf im Browser (keine Anmeldung aus der Arbeitsumgebung); ersatzweise Tests, unabhängige Prüfung und Browserprüfung ohne Anmeldung, siehe Bericht Abschnitt 7.
- [ ] WARTET AUF NUTZER: Durchlauf im Testbereich der Vorschau, danach Veröffentlichung; Produktivversand erst nach Freigabe in den Einstellungen.
- [ ] OFFEN (Anbieter): keine genehmigte WhatsApp-Vorlage und keine WhatsApp-Einwilligungen vorhanden → WhatsApp bleibt gesperrt; WhatsApp-Zustell-/Lesestatus und SMS-Antworten sind noch nicht angebunden; Nachweise der zulässigen Ansprache müssen je Kunde/Kanal erfasst werden; Übernahme eines angenommenen Sonderpreises in den bestehenden Unterschriftsweg erfolgt noch von Hand.

## eAnamnese Selfservice – Medi Metropole GmbH als Aussteller neuer Verträge (26.12.2026)
- [x] Entwurf: Aussteller je Vertrag (neu nur MM, Bestand Alix unverändert), eigener Mandant/Kundenbestand/Nummernkreis, unveränderliche Vertragsidentität, Testbranch-Nachtrag 07/08/09, neues Funktionsbündel; 54 + 37 Tests lokal, Nachtrag = Neuinstallation nachgewiesen.
- [x] Lesender Abgleich des echten Projekts (21:17 UTC): Mandant MM vorhanden und inaktiv, Quellschlüssel leer; Kanal nicht eingespielt; 256 Spalten/25 Funktionen vorhanden. Produktiv-Dateien P0/P1/P2 und PROD_MM_RUNBOOK.md im Entwurfsordner – NICHT ausgeführt.
- [ ] WARTET AUF BETREIBER: Nummernpräfix, Startwert/Stellen, erster Rechnungsmonat (P1); Bestätigung (P2); Steuernummer, Geschäftsführung, Buchhaltungskonfiguration, Mailabsender, Briefbogen, Mahnweg.
- [ ] WARTET AUF FREIGABE: Kanal-Migration sql/001 im echten Projekt, Anschluss des Dienstes an eanamnese-api samt Geheimnissen, Schalter des Kanals. Kein gemeinsamer Lauf hat stattgefunden.

## eAnamnese Sandbox-Status (26.12.2026, 06:48)
- [x] Ursache bestätigt: Monatsrechnung korrekt, Status nach aktuellem active statt Monat. Nur Sandbox-Statusnormalisierung (auch alte Event-Replays), keine Änderung von prod/rules/Produktionsfunktionen. Nur eanamnese-api für diesen Auftrag bereitgestellt; 61 isolierte Tests, signierter echter Sandbox-Prüflauf 8/8 mit 39 EUR, Vorbeginn/Kündigung/18 Tage=25,07 EUR/Replays bestanden; unabhängige Prüfung ohne schwere Befunde. Bericht: docs/eanamnese-sandbox-status-2026-12-26.md. Produktion AUS; echte Kunden/Rechnungen/E-Mails 0.
- [x] 26.12.2026, 07:21: Freigabe für alle Studios hinterlegt (gemeinsame Freigabe, Einzelsperre hat Vorrang), Schalter bleiben AUS; 63 Tests, zurückgerollter Prüflauf, eAnamnese-Rechnungen/Mails/Vermerke 0.
- [x] 26.12.2026, 07:49: Echtbetrieb nur geprüft (Nutzerwahl „Echtbetrieb vorbereiten“), nichts aktiviert. Stand: Schalter AUS, kein Zeitplan, 0 Produktionsmeldungen/Vermerke/Rechnungen/Mails; 3184 Kunden mit Ext. Kunden-ID, keine Doppelten; 130 gesperrter Mandant, 300 ohne Land, 1194 ohne direkte E-Mail.
- [x] Startumfang gewählt (26.12.2026, 07:51): Vermerke UND Rechnungen mit automatischem Versand am 1., erstmals frühestens Januar 2027, sobald eAnamnese auf Echtbetrieb umgestellt ist.
- [x] Echtbetrieb freigegeben und aktiviert (26.12.2026): beide Schalter EIN, alle Studios mit Einzelsperren; geschützter täglicher Fälligkeitslauf 08:31 UTC ab 01.01.2027 (volle Monate am 1., Teilmonate ab kostenpflichtigem Start). 66 Tests bestanden, signierte Voraktivierungsprüfung 12/12, echte geschützte Vorschau HTTP 200 / BEFORE_FIRST_BILLING_MONTH; 0 Produktionsmeldungen/Vermerke/Rechnungen/Mails. Anzeige isoliert mit künstlichen Antworten bei 1280/390 geprüft, angemeldete Verwaltungsseite nicht geprüft; unabhängige Teilmonatslücke korrigiert.

## 59 blockierende Sicherheitsbefunde (26.12.2026)
- [x] Alle 59 als behoben gemeldet, keine ignoriert (19 bereits A1–A5, 40 korrigiert). Vier freigegebene Rechtepakete und feste Vorlagen/gebundene Empfänger umgesetzt, Abmeldesignaturen, serverseitiger MFA-Nachweis, Rohdaten-Spaltenrechte, unabhängige Gerätezuordnung. 120 gezielte Servertests, 5 Ansichtstests, vollständig zurückgerollte Rollen-/Kanal-/Geräteprüfungen und 14 aktuelle Live-401-Abweisungen; Browser-Abmeldeseite nur mit künstlichen Antworten ohne Versand geprüft. Unabhängigen hohen Befund und PDF-Regressionen korrigiert. Kein Gesamt-Publish, keine echten Kunden/Rechnungen/Mails. Bericht: docs/security-blocking-2026-12-26.md.
- [ ] Frontend-Sicherheitskorrekturen in der veröffentlichten App: wartet auf ausdrückliche Veröffentlichung; echte Mitarbeiterabnahme und neuer Gesamtscan noch nicht ausgeführt. 175 Warnungen und 299 vorbestehende DB-Hinweise nicht im 59er-Auftrag.
- [ ] Externe Betriebsprüfung: reale COM-Mapping-Antwortstruktur und gewünschte konkrete Journey-Webhook-Ziele können erst mit gültigem freigegebenem Ziel/Empfänger bzw. bewusstem echten Abruf bestätigt werden. Unsichere Übertragung bleibt gesperrt. Alte unsignierte Werbelinks: Abmeldewunsch manuell per Antwort auf ursprüngliche Mail, keine unsichere automatische Ausnahme.

## Restbilder nachliefern (25.12.2026)
- [x] Alle Originalbilder erhalten, Start mit 10, restliche Pakete nach bestätigtem Abschluss ans gleiche Projekt; Rechnung erst nach letzter Bestätigung.
- [x] 41 Serverprüfungen, 6 Ansichtstests, Browserprüfung bei 1280/390/320 px mit künstlichen Daten; Build OK, unabhängige Sicherheitsprüfung ohne kritische/hohe Befunde. Gezielte Bereitstellung von mediapaket-website; kein echter Kundenauftrag für Tests gestartet.

## Mediapaket – Website-Automatisierung (25.12.2026, aktiv; erster echter Auftrag steht aus)
- [x] Bereich „Website“ im Mediapaket mit Datenprüfung, versionierten Prompts, Lovable-Auftrag, Originalbild-Übergabe; ungewisse Aufträge werden nie automatisch wiederholt.
- [x] Rechnungsautomatik aktiv (Freigabe 25.12. 07:45 UTC): Tabellen mediapaket_website_contracts / mediapaket_website_oauth (nur Server), RPCs mpw_billing_*; Erstrechnung + Jahresvertrag genau einmal nach gespeichertem Erfolg, Jahresrechnung 10 Tage vor Jahrestag, Nachholen, Pause/Kündigung. Trockenlauf in der echten Datenbank mit 23 Prüfungen bestanden und vollständig zurückgerollt (0 Verträge, 0 Rechnungen, 0 Testkunden verblieben).
- [x] Stündlicher Hintergrundlauf mediapaket-website-hourly (Minute 41) mit geschütztem Maschinenzugang; Probelauf 200, nichts zu tun. Unberechtigte Aufrufe 401.
- [x] OAuth-Anbindung laut offizieller Lovable-Anleitung gebaut (Web-server-Client, PKCE S256, Scopes offline/projects:read/projects:write/workspaces:read/workspaces:write); Tokens verschlüsselt, nur Server. Workspace-Schlüssel bleibt Rückfall, wird aber vom MCP-Dienst mit 403 authentication_type_forbidden abgelehnt.
- [x] Lovable-Autorisierung durch Super Admin am 25.12. 08:24 UTC; serverseitige Lese-Prüfung (Anmeldung, Werkzeugverträge, Workspace) um 08:29 UTC über den Hintergrundlauf bestanden. Der stündliche Lauf prüft die Verbindung jetzt bei jedem Lauf; ein Ausfall entzieht die Bestätigung nicht, eine Ablehnung schon.
- [x] Zweiter Abrechnungs-Probelauf 25.12. 08:31 UTC in der echten Datenbank mit künstlichen Daten, vollständig zurückgerollt (Zähler vorher/nachher identisch): Erstrechnung 0,00 + 29,95 netto, 19 % = 35,64 brutto; Wiederholung ohne Dublette; Jahresrechnung genau 10 Tage vorher; Nachholen; Pause/Kündigung; Auslandskunde gesperrt (tax_review).
- [ ] WARTET AUF ERSTEN ECHTEN AUFTRAG: Projektanlage, Originalbild-Übergabe, Statusabgleich bis „erstellt“, Erstrechnung und Rechnungs-PDF in der Rechnungsliste sind mit einem echten Kundenprojekt noch nicht erprobt; ebenso die Token-Erneuerung nach Ablauf (erstmals ab 09:24 UTC im Stundenlauf sichtbar).
- [ ] Automatische Rechnung nur für Alix Deutschland und deutsche Rechnungsanschrift; andere Fälle erhalten eine Prüfmarkierung statt Rechnung.

## Premium-Beratung Gesamtintegration (25.12.2026)
- [x] Einstieg: 18 native Faktenkacheln im Nutzerwortlaut direkt unter dem Startbutton, 6/3/2 Spalten; beide Routen bei 1280/768/390/320 px geprüft, bestehende 35 Premium-Tests bestanden. Keine anderen Formularschritte oder Sicherheitsregeln geändert.
- [x] Premium-Beratung + Mediapaket-Website live seit 25.12. 06:12 UTC (Commit c03d43c0a, extern veröffentlicht, Nutzerfreigabe 06:19 UTC). Live-Abnahme ticket.alix-operation.de beide Adressen grün; echte Cloudflare-Abfrage lädt ohne Fehlercode.
- [ ] Wartet auf Nutzer: eine echte Testanfrage mit gelöster Sicherheitsabfrage (gültiges Token, Zustellung in Anfragen) – nur durch Nutzer möglich. APP_VERSION bei dieser externen Veröffentlichung nicht erhöht.
- [x] Sechs Kategorien in 2×3, ursprüngliche Bilder unverändert; ALIX Beauty / Luxme Germany mit ausdrücklich neutralen Markenflächen und ohne erfundene Empfehlungen.
- [x] Bedarf und Kontaktdaten jeweils eine Seite; Nachrichtenkapitel ID 5 nach Profil, Abschluss ID 4 stets zuletzt; bestehendes Layout [2,3,1,4] ohne DB-Schreiben ergänzt, Studio Beratung bleibt ausgeblendet.
- [x] Premium-Vertrag alix-premium-consultation/1: consent_data/consent_contact null, eigener Anfragezweck und gewählte Kontaktwege, Turnstile strikt geprüft; Standard-/Mietvalidierung unverändert; keine automatische Kundenbestätigungsmail oder neue KI-Datenübermittlung.
- [x] Offizielle Datenschutzhinweise und Impressumsanschrift gelesen; Kontaktbereich nur nach erfolgreichem Absenden, tel/WhatsApp-Links und lokal eingebundenes Markensymbol geprüft.
- [x] Build OK, 22 Frontend-/Layouttests, 19 isolierte Server-/Handlerprüfungen, Deno check, elf Browserprüfungen (beide Adressen, 320/390/768/1280 Pixel, vier Sprachen); unabhängige Prüfung ohne kritische/hohe Befunde. Kein echter Lead, Anruf, Mail oder WhatsApp-Test.
- [x] Stand 25.12.2026 05:41 UTC: Oberfläche (ca16115d1) wurde extern veröffentlicht; sales-wizard-submit ist live im neuen Premium-Vertrag (Probe: ungültiger Token → 403 captcha_failed, kein Lead). Frontend und Server passen zusammen.
- [x] Sicherheitsprüfung Premium: eigene Komponente PremiumTurnstile (Ladefehler/Zeitlimit, Fehlercode sichtbar, begrenzte Wiederholung, Klick „erneut versuchen“, Telefonalternative, Token-Reset nach Ablauf/abgelehntem Versand); Login/Standard/Miete unverändert. 35 Frontend-, 22 Servertests, 7 Browserabläufe mit abgefangenem Versand.
- [ ] Wartet auf Nutzer: Turnstile-Reparatur ist gespeichert, aber NICHT veröffentlicht. Vor Freigabe einmal von Hand die echte Prüfung lösen (Vorschau und ticket.alix-operation.de) – automatisiert nicht möglich/zulässig. Cloudflare-Zugang des Projekts sieht kein Konto; Hostnamenliste des Widgets daher nicht lesbar.


## UVP-Anzeige Beauty Shop Deutschland (24.12.2026)
- [x] Getrennte, versionierte und protokollierte UVP-Bestätigung nur für Beauty/DE (drei neue Serverfunktionen plus Schalter, zwei additive Migrationen, live in der Datenbank); optionale Felder display_uvp / beauty_excluded im signierten Commerce/de-Manifest, product-cloud-shadow bereitgestellt.
- [x] 226 Product-Hub-Tests, 102 Product-Cloud-Tests, zurückgerollte Serverprüfung market-beauty-uvp.sql, sieben Live-Abweisungen ohne Anmeldung (401); Build OK.
- [ ] Wartet auf Nutzer (angemeldeter Super Admin): G15 PRO 14.900 EUR netto im Geräteeditor eintragen; BodyGlow-Dublette (ohne SKU) im Dialog für Beauty ausschließen; UVPs sammelbestätigen. Nichts davon wurde durch den Agenten ausgeführt.
- [ ] Übertragungsschalter bleibt aus, bis Commerce und Beauty die Zusatzfelder annehmen; danach durch Super Admin einschalten.
- [ ] Oberfläche nicht veröffentlicht. Abschließendes Nachlesen der echten Daten nicht möglich, weil die Supabase-Verbindung während der Arbeit abgelaufen ist (neu verbinden).
- [ ] Sechs freigegebene Geräte haben Leistungsvarianten mit abweichenden Preisen; übertragen würde nur die eine gespeicherte UVP – Entscheidung des Nutzers, ob diese bestätigt werden.

## Sammelfreigabe Deutschland – Übersicht, Preisbestätigung, Abgleichstatus (24.12.2026)
- [x] Tabelle mit Marktfreigabe, Master/Commerce/Hold, deutschem Preis mit Währung, öffentlicher Preisanzeige, Preisnachweis/Datum, Bildvorschau/-anzahl, Compliance als Information, erwartetem und signiertem Exportstand, Blockern, Filtern und Mehrfachauswahl.
- [x] Getrennte Sammelaktion „Deutsche Preise bestätigen“ für erteilte Freigaben (zwei additive Migrationen, live in der Datenbank); Status/Nachweis/Gültigkeit der Freigabe unverändert, kein Preis und keine Preisanzeige geändert.
- [x] Nur lesender Abgleichstatus in product-cloud-shadow (bereitgestellt) und gezielter manueller Abgleich im Dialog.
- [x] 210 Product-Hub-Tests, 78 Product-Cloud-Tests, zwei zurückgerollte Serverprüfungen, Vorschau-Dialog mit künstlichen Daten; echte Daten nur gelesen.
- [ ] Oberfläche nicht veröffentlicht: Nutzer prüft und veröffentlicht selbst. Angemeldete Abnahme (Super Admin, Rollenabweisung) nicht möglich gewesen.
- [ ] Datenlücke: nur 2 der 45 freigegebenen Geräte haben einen öffentlich gekennzeichneten deutschen Preis; 43 bleiben „Auf Anfrage“, bis die öffentliche Preisanzeige je Gerät bewusst eingeschaltet wird (Entscheidung des Nutzers). 8 freigegebene Geräte ohne Hauptbild, 1 ohne deutschen Preis.
- [ ] Commerce/Beauty: Empfang des Manifests inkl. Preis und Checkout-Sperre im jeweiligen Projekt prüfen; hier nicht änderbar.

## Compliance-Prüfsperre abschalten (24.12.2026)
- [x] Nur Compliance als Exportvoraussetzung entfernen; Markt-, Preis-, Widerrufs- und Zugriffsgates erhalten, keine echten Freigaben verändern.
- [x] 194 Product-Hub-Tests, 73 Product-Cloud-Tests, zurückgerollte serverseitige Berechtigungs-/Nachweis-/Teilerfolgs-/Widerrufs-/Preis-/Snapshotprüfungen und isolierter Vorschau-Dialog bestanden; Build OK.
- [ ] Neue Oberflächenhinweise/entfernte Prüfstatus-Spalte noch nicht veröffentlicht; wartet auf App-Veröffentlichung. Serverseitige Regel bereits live; Commerce/Beauty-Endabnahme mit echter Anmeldung hier nicht möglich.

## Marktfreigabeverwaltung (24.12.2026, freigegeben)
- [x] Nach A2: explizite ISO-Länderfreigaben im bestehenden Cockpit/Geräteeditor mit internem Nachweis, UTC-Gültigkeit, Widerruf und Audit. Bestehende Einstellungen als geschütztes Register, keine neuen Tabellen/echten Freigaben/Preis- oder Produktstatusänderungen.
- [x] Additives signiertes Marktmanifest ausschließlich Commerce/de: aktuelle explizite Freigaben plus Master/Compliance/Hold, bestätigte gültige öffentliche EUR-Preise, leere Liste unabhängig von Medienrückfällen. 72 Product-Cloud-Tests, 43 relevante UI/Regeltests und SQL-Abweisung unbekannter Identität bestanden; isolierter Desktop-/Mobilbrowser geprüft.
- [x] product-cloud-shadow gezielt bereitgestellt; Live-R2 Commerce/de seq 3 am 24.12.2026 01:32:07Z: alix-market-releases/1, complete true, releases 0, 375 Produkte, SHA256 geprüft, HMAC-Feld vorhanden. Kein Gesamt-Publish. Manuell genutzter lokaler Automatikzugang live 401; bestehender echter Abgleich hat den Manifeststand geschrieben.
- [ ] Marktverwaltung: echte Mitarbeiter-Speicherung/Auditabnahme braucht bewusste Nutzerprüfung; keine reale Freigabe für Tests erzeugt. Oberfläche nur Vorschau, nicht Gesamt-App veröffentlicht.
- [ ] Commerce/Beauty-Empfänger: Manifestannahme, HMAC-Frische/Replay und Checkout-Sperre im jeweiligen Webseitenprojekt umsetzen/prüfen; in diesem Projekt keine Änderungen dort möglich. Live-HMAC nicht mit dem dortigen geheimen Schlüssel gegengeprüft; Vertrag und synthetische Signaturen geprüft. EUR-only v1, andere Währungen ergeben Anfrage.

## Read-only commerce audit (24.12.2026)
- [x] Read-only audit delivered: no distinct documented country market approval; source eligible DE 15 / Beauty 35 / Commerce 375, two usable public DE display prices / one fixed Commerce price; INT catalog approval lacks standard price and approval evidence. Stored live snapshot not read back; no source/price changes.

## Sicherheit, Ladezeit, ungenutzte Bereiche (24.12.2026)
- [x] Softwarepakete aktualisiert: 43 Schwachstellenhinweise auf 0 (Excel-Import 0.20.3 vom Hersteller, von der Prüfung nicht bewertbar); 544 Tests und Build OK. PDF-, Word- und Excel-Funktionen nicht mit Anmeldung geprüft.
- [x] Ticketliste: Reiterwechsel reagiert sofort, Liste folgt nachgelagert (gemessen p75 1,8 s je Klick). Nicht im angemeldeten Browser gemessen.
- [x] A5: exakte aktive Super-Admin-Prüfung für geschützte ALIXSMART-Rollenimporte und administrative Passwortänderung; 18 synthetische Serverprüfungen und Deno check bestanden. Beide Funktionen gezielt bereitgestellt; je ohne/ungültige Anmeldung live 401. Andere Rollenimporte unverändert.
- [ ] A5 echte Mitarbeiterabnahme: wartet auf bewusste Nutzerprüfung mit Anmeldung; keine echten Rollen oder Passwörter für Tests verändert.
- [x] A1: Dokumente/Dateien/Exporte/Suche/Analyse/Zuordnungen und neue Freigabelinks auf zugeordnete Firmen begrenzt; ausschließlich aktiver exakter Super Admin übergreifend. Dokumentgebundene Versionen und Cloud-Zuordnung durchgesetzt. 21 Funktionen live; 67 Servertests, 8 SQL-Dateipfadfälle, echte authenticated-Leerumfangprüfung, 20 Live-401 und synthetischer öffentlicher Link 404 bestanden. Deno check/Build OK; keine neue globale Prüfung/Veröffentlichung.
- [ ] A1 angemeldete Mitarbeiterabnahme: wartet auf bewussten Dokumentabruf/Export des Nutzers; keine externe Mitarbeiter-Browsersitzung verfügbar.
- [x] A1 bestätigte Altbestände: 333 AlixDocs-2-Dokumente und Cloud-Verbindung sowie 198 von 201 älteren Dokumenten DE zugeordnet; keine Austria-Kunden/-Aufträge oder Geräte umgeschrieben.
- [ ] A1 drei ältere Dokumente: Firmenherkunft des verknüpften Geräts fehlt; coiffeur ramez2.pdf, Reperatur_Aesthera_260422D00008H06.pdf, Maiboroda_rekla_01.06.26.pdf bleiben geschützt und unverändert. Wartet auf Klärung der Gerätezuordnung, keine Sicherheitsregel umgehen.
- [x] A2: sechs Finanzfunktionen gezielt bereitgestellt; 64 additive Tabellenregeln und Provisions-Fälligkeitsschutz. 31 synthetische Serverprüfungen, SQL-Leerumfangprüfung für authenticated sowie sechs Live-401 bestanden. Negative belegte Rückforderungen erhalten; keine Finanzdaten/Schlüssel geändert.
- [ ] A2 echte Mitarbeiterabnahme: eigener und fremder Firmen-/Regionszugriff benötigt bewusste Nutzerprüfung mit Anmeldung. 299 vorbestehende Hinweise bleiben offen.
- [x] A3: Echtzeit-Zusammenarbeit liefert Kunden-/Auftrags-/Ticketdetails nur für zugeordnete Firmen, exakter Super Admin übergreifend; fremde und unbekannte Datensätze antworten gleich. Raum teilt nur den Verweis. ac-realtime-collab gezielt bereitgestellt; 11 Server- und 3 Regeltests, Live-Abweisungen bestanden; unabhängige Prüfung: 1 hoher Befund (nicht vorhandene Felder) korrigiert, Feldliste gegen die Datenbank geprüft. Kein Gesamt-Publish; Seite nur Vorschau.
- [ ] A3 echte Mitarbeiterabnahme (eigene/fremde Firma) wartet auf bewusste Nutzerprüfung mit Anmeldung. Freie Raumnotizen und Raumnamen sind nicht firmengebunden; Einschränkung braucht eigene Freigabe.
- [x] A4: fünf additive restriktive Regeln auf Teamkanälen/Mitgliedschaften/Nachrichten; Portalstatus vor Lesen und vor Linkausgabe, erneute Freigabeprüfung bei AlixDocs-Links. Acht Funktionen gezielt live, 66 synthetische Servertests, Deno check, SQL-Prüfung mit synthetischem JWT und Live 7×401/1×404 bestanden. Unabhängige Prüfung ohne schwere Befunde. Neue Dokument-/Exportlinks höchstens 60 Sekunden, keine Rollen/Konten geändert; kein Gesamt-Publish.
- [ ] A4 echte Mitarbeiter-/Portalabnahme: bewusste Nutzerprüfung mit Anmeldung nötig. Bereits vor A4 ausgestellte Storage-Links behalten ihre damalige Laufzeit (Export bis sieben Tage); einzelne Storage-Links können ohne andere Eingriffe nicht nachträglich widerrufen werden. Bereits heruntergeladene Daten bleiben beim Empfänger.
- [ ] Wartet auf Nutzer: Entfernen der Demo-/Entwurfsseiten und zweier unbenutzter Zusatzpakete freigeben; Behalten-/Prüfen-Liste liegt in Dateien.
- [ ] Offen: langsame Reaktion im Angebotseditor (p75 0,5 s, 175 Klicks), Terminkalender und Dashboard; Ursache noch nicht bestätigt, braucht Messung mit Mitarbeiteranmeldung.

## Deutscher Neuvorgang für Austria-Kunden (23.12.2026)
- [x] Bewusste Vorbereitung im Angebotseditor über separate deutsche Kundenanlage; Kontakt und Adresse prüfen, Bestätigung nötig. Neuer Angebots-/Vorgangsbezug, keine Austria-Bestandsänderung, keine RLS-/Serveränderung.
- [x] 13 Regel-/Seitentests bestanden; tatsächlicher Editor mit synthetischen Abrufen prüft Austria-Sperre, Abbrechen ohne Schreiben, bestätigte deutsche Anlage, Lieferadresse, erneute Mandantenbestätigung und Speicherung eines neuen deutschen Angebots ohne Altänderung. Build OK.
- [ ] Echte deutsche Kundenanlage und Angebotsspeicherung mit Mitarbeiteranmeldung: wartet auf bewusste Bedienung des Nutzers; keine echten Kunden für Tests angelegt.

## Tageszeitanrede Voice Connect (23.12.2026)
- [x] Nur caller_greeting des Hauptagenten nach Europe/Berlin ergänzen; restliche Texte, Namensfreigabe und Antwortschema unverändert.
- [x] 78 Servertests bestanden (21 neue Tageszeitprüfungen, 57 bestehende Voice-Tests), Deno-Prüfung und Build OK; ausschließlich voice-customer-lookup bereitgestellt. Live ohne/falsches Secret 401, GET 405; keine echten Daten oder Benachrichtigungen erzeugt.
- [ ] Erster tatsächlicher ElevenLabs-Anruf mit gültigem Secret bleibt ungeprüft; wartet auf Nutzerprüfung ohne Änderung der Telefonie.

## Anrufe löschen (23.12.2026)
- [x] Einzelnen Rückruf ausschließlich Super Admin mit Bestätigung und Mandanten-/Versionsprüfung löschen; keine Telefonieänderung oder Bestandslöschung.
- [x] 57 Servertests und 3 Seitentests bestanden; isolierte Browserprüfung für Super Admin/Mitarbeiter, Abbrechen und bestätigtes Löschen erfolgreich. voice-connect-admin bereitgestellt; ohne Anmeldung live 401; keine echten Anrufe gelöscht.
- [ ] Echte Löschung mit Super-Admin-Anmeldung bleibt ungeprüft; wartet auf eine bewusste Löschentscheidung des Nutzers.

## Anrufe in Kundenakte (23.12.2026)
- [x] Anrufe in Alle Vorgänge: bestätigte Voice-Connect-Zuordnungen serverseitig nach Kunden-/Abteilungsrechten; Telefonnotizen in bestehenden customer_notes mit aktuellem Autor. Keine Migration oder Änderung an Telefonie, Kunden oder Benachrichtigungen.
- [x] 9 Server- und 3 Seitentests bestanden; isolierte Kundenansicht mit erfundenen Einträgen prüft Anrufbereich, Filter, Suche und Links; Live-Abweisung ungültiger Anmeldung 401.
- [ ] Echte angemeldete Kundenansicht und Notizspeicherung prüfen: externe Supabase stellt keine Mitarbeiter-Sitzung für das Prüfwerkzeug bereit.

## Namensbegrüßung Voice Connect (23.12.2026)
- [x] Freigabe je Kunde (Tabelle voice_greeting_consents, ohne Browserzugriff, kein Eintrag angelegt) und Variable caller_greeting nur für den Hauptagenten; 56 Server- und 2 Seitentests bestanden; Kundenerkennung und Verwaltung bereitgestellt.
- [ ] Wartet auf Nutzer: in ElevenLabs die erste Nachricht des Hauptagenten auf {{caller_greeting}} mit neutralem Standardwert umstellen; erster echter Anruf mit Freigabe ungeprüft.
- [ ] Wartet auf Nutzer: bestätigen, ob neben Admin/Super Admin weitere Rollen Freigaben eintragen dürfen.

## Rückrufzentrale (23.12.2026)
- [x] Seite Operations → Rückrufzentrale mit Filtern, Suche, Frist, Details, Übernahme, Notiz, Verlauf, Kundenzuordnung, Regeln & Empfänger; zwei additive Spalten-Migrationen angewandt; 27 Server- und 7 Frontendprüfungen bestanden; unberechtigte Aufrufe live abgewiesen. Bestehender echter Rückruf unverändert.
- [x] Geschäftszeiten und Rückruffrist vom Nutzer bestätigt: Mo–Fr 10–17 Uhr Europe/Berlin, 4 Geschäftsstunden; außerhalb dieser Zeiten läuft die Frist nicht. Als Vorgabe festgehalten, noch nicht in der App gespeichert.
- [ ] Mitarbeiter je Abteilung festlegen: wartet auf Namen/Freigabe des Nutzers; danach Zuordnung mit bestätigten Zeiten und Frist über die autorisierte Verwaltung speichern. Benachrichtigungen und Eskalation bleiben auf Nutzerwunsch aus.
- [ ] Wartet auf Nutzer: Eskalationsregel und Empfänger bestätigen; erst danach den Prüflauf einplanen (bisher kein Zeitplan angelegt).
- [x] Mitarbeiterzugriff nur auf explizit zugewiesene Abteilungen ergänzt; Super Admin ordnet aktive interne DE-Mitarbeiter unter Regeln & Empfänger zu. 35 Servertests und 11 Frontendtests bestanden; isolierter Browser prüft Zuordnung/Speichern ohne Benachrichtigung und Mitarbeiterfilter. Server bereitgestellt; kein Bestand geändert, keine Zuordnung vorgenommen.
- [ ] Angemeldete Ansicht mit echten Daten prüfen – keine Mitarbeiter-Sitzung für das Prüfwerkzeug.

## Supabase-Ausfallwarnungen (21.12.2026)
- [x] Persönliche E-Mail-Adresse und SMS-Mobilnummer vom Nutzer bestätigt und in der Projekt-Memory festgehalten.
- [x] Unabhängige Überwachung als Voraussetzung geprüft; ein Datenbank-Zeitplan fällt mit der überwachten Datenbank aus. UptimeRobot unterstützt externe Prüfungen sowie E-Mail- und SMS-Warnungen laut Anbieter.
- [x] UptimeRobot vom Nutzer freigegeben und verbunden; bestätigte E-Mail-Adresse als aktiver UpAndDown-Kontakt angelegt und ausschließlich dem neuen Monitor „AlixWork · Supabase-Datenbank“ zugewiesen. Bestehender Webseitenmonitor unverändert.
- [x] Unabhängige Prüfung alle 60 Sekunden eingerichtet: GET auf system_maintenance mit limit=0, öffentlicher App-Schlüssel, ausschließlich HTTP 200 erfolgreich, keine Weiterleitungen, 15 Sekunden Zeitgrenze, keine Wiederholungsalarme. Direkter Probeabruf ergibt 200 und []; gespeicherte Einstellungen erneut kontrolliert. Bestehender Solo-Tarif und 10 SMS-Credits geprüft; nichts gebucht.
- [ ] SMS-Verifizierung und Kontaktanlage vom Nutzer als abgeschlossen bestätigt (21.12.2026, 11:35/11:38 UTC). Erneute Prüfung der persönlichen Kontakte, aller Alarmkontakte und Integrationen zeigt weiterhin keinen SMS-Kontakt für die bestätigte Nummer; nur E-Mail-Kontakte verfügbar. Wartet auf Bildschirmfoto des angelegten Kontakts mit Typ und Status (ohne API-Schlüssel), um die Abweichung zum verbundenen Konto rde@alix-lasers.com zu klären. SMS bleibt nicht eingerichtet.
- [x] Erste externe Datenbankprüfung erfolgreich: UptimeRobot meldet UP; E-Mail-Kontakt weiterhin aktiv und zugeordnet. Keine Störung zu Testzwecken ausgelöst und keine Testnachricht verschickt.
- [ ] Tatsächliche E-Mail-/SMS-Zustellung noch nicht nachgewiesen; keine Teststörung ausgelöst.

## Ausgewählte Sicherheitsmeldungen (21.12.2026)
- [x] 4 von 255 ausgewählten Meldungen technisch korrigiert, bereitgestellt und als behoben gemeldet: Signaturlinks (ALIX SIGN, Digitale Signatur) nur noch auf eigene App-Adressen, Sprachangabe der Antwortvorschläge nur aus fester Liste, Empfängeradresse nicht mehr im Protokoll des Rücklastschrift-Mahnversands. 9 neue/bestehende Serverprüfungen bestanden. Eine Datenbankmeldung (Kunden zusammenführen) nach Prüfung der Funktionsdefinition als nicht zutreffend abgelegt.
- [x] 22.12.2026 (erneute Auswahl derselben 250 Meldungen): 4 weitere technisch korrigiert und bereitgestellt – Lieferstatus-Mitteilung nimmt nur feste Lieferphasen an (2), Anmeldeprüfung zählt je Absender und E-Mail statt nur je E-Mail, Lead-Import speichert Zusatzangaben nur begrenzt. 10 Serverprüfungen bestanden. 2 Meldungen zu den KI-Assistenten als nicht zutreffend abgelegt (keine Werkzeuge, Antwort geht nur an den Fragenden).
- [ ] Wartet auf Nutzer: 244 übrige ausgewählte Meldungen (Stand 22.12.2026; zuvor 250) ändern Zugriffsrechte, Mandantengrenzen oder freie Kundenanschreiben (Vorgabe 06.12.2026: nur mit ausdrücklicher Freigabe je Gruppe). Gruppen: freier Text/Empfänger bei E-Mail/SMS/WhatsApp (~150), Mandanten-/Regionsgrenzen in Dokumenten- und Finanzfunktionen (~55), Freigabe-/Rollenprüfungen (~13), öffentliche Formulare und KI-Zugänge (~15), Links nach Widerruf (~10), Upload-Grenzen und Sonstiges (~7).

## Erneuter SMS-404 (18.12.2026)
- [x] Alle fünf fehlgeschlagenen Vorschauen geprüft: vier Sperren ohne Kunden-/Rechnungslink, eine interne Monatslauf-Rechnung. Exakte lesbare Rechnungsnummernauflösung mit eindeutiger Kunden-/Mandantenidentität; interne Rechnungen nutzen bestehende DE-Zuordnung.
- [x] Gemeinsamen Ablauf für Gerätesperren, OP Light (Rechnung/Anzahlung), Offene Anzahlungen und Vorankündigungen gelesen; separaten Kunden-Dokumentversand ebenfalls auf bestehende Herkunftszuordnung umgestellt. Keine Bestandsdaten, Rollen oder Versandaufträge geändert.
- [x] 33 isolierte SMS-Prüfungen bestanden, darunter mehrdeutige Nummern, fremde Mandanten, Mahnsperren und Vorschau ohne Versand.
- [ ] Angemeldeten Ablauf mit echten Daten prüfen – externe Supabase stellt keine Vorschau-Sitzung für das Prüfwerkzeug bereit.

## SMS-Gerätesperren: fehlender Rechnungslink (18.12.2026)
- [x] 404 bei zwei Vorschauaufrufen bestätigt: Sperren haben gültige interne Kunden-IDs, aber keine invoice_id. Caller-RLS-Kundenauflösung ohne Rechnungslink ergänzt; vorhandene Rechnungslinks bleiben maßgeblich, Mandanten- und Mahnsperren unverändert.
- [x] 26 Serverprüfungen bestanden; op-light-send-sms bereitgestellt, keine echten SMS gesendet.
- [ ] Angemeldete SMS-Vorschau in Gerätesperren prüfen – Werkzeug erhält bei externem Supabase keine Sitzung (401).

## Gerätesperren-Statistik (18.12.2026)
- [x] Belegte Zahlungsdauer, kundenbezogene Zahlerquote (alle Fälle beglichen), Median, Spannweite, Teilzahlungen, Betragsquote je Währung und Diagramme mit Datumsfilter ergänzt; keine Buchungen oder Nachrichten ausgelöst.
- [x] 13 Tests bestanden; isolierte Browserprüfung mit synthetischen Nachweisen prüft Diagramme, Kennzahlen, Datumsfilter und mobile Ansicht. Build OK.
- [ ] Echte angemeldete Gerätesperren-Statistik prüfen – externe Supabase stellt keine Mitarbeiter-Sitzung bereit; fehlende/unsichtbare Zahlungsnachweise werden nicht als bezahlt angenommen.

## ALIX SIGN ohne E-Mail (11.12.2026)
- [x] Hinweis „Bitte zuerst den Mandanten bestätigen“ nachvollzogen: Bestätigung direkt über die Aktionsbuttons verschoben. Isolierter Browserablauf bei 1203 × 817 prüft sichtbare Bestätigung, Link ohne E-Mail und bisherigen Versandbutton; drei Mandantenregeltests bestanden, Austria-Sperre unverändert.
- [x] Zusätzlicher Button „ALIX SIGN OeMail“ im Angebotseditor; bestehende Speicherung, vollständiges Angebots-PDF und Mandantenbestätigung wiederverwendet; Link sichtbar und kopierbar.
- [x] Validiertes `send_email=false` beendet die Anfrage vor dem Einladungsversand; bisheriger E-Mail-Button bleibt erhalten. Funktion bereitgestellt, drei Serverregressionen und isolierter Browserablauf beider Buttons bestanden; Build OK.
- [ ] Echter angemeldeter Linkabruf wartet auf eine verfügbare Mitarbeiter-Sitzung des externen Supabase; keine Kundenmails für Tests ausgelöst.

## Rechnungserstellung prüfen und korrigieren (Auftrag 11.12.2026)
- [x] Prüfbericht A–H gegen Code und Daten geliefert; nichts an der Rechnungserstellung geändert
- [x] Aussteller Austria: Alix Lasers GmbH bestätigt; Steuerlogik unverändert
- [x] Zusatzbefunde 1–4: Original-PDF privat bewahren und wiederverwenden; Versand ohne PDF verhindern; bestätigte Firmenangaben vereinheitlichen; Rechnungsdatum Europe/Berlin
- [x] 27 Anwendungstests, 17 Funktionsprüfungen, acht Funktions-Typprüfungen bestanden; echter isolierter Rechnungsfensterablauf samt bytegleichem Download und vier PDF-Sichtprüfungen; acht Funktionen bereitgestellt, zwei Live-401-Prüfungen bestanden; bestehende Rechnungen unverändert
- [ ] Nicht geprüft: echter angemeldeter Rechnungsversand mit Mitarbeiterkonto – externe Supabase stellt keine Sitzung bereit; isolierter Fensterablauf und Versandtests prüfen ohne Geschäftsdaten
- [ ] Wartet auf Nutzer: eigene USt-IdNr./Steuernummer/Bankverbindung bestätigen; A–H sowie Korrektur von 2026-12-0015 nicht freigegeben

## Inkasso-Abgaben aus dem Mahnlauf ausschließen (Auftrag 09.12.2026)
- [x] Feldgruppe „Forderung abgegeben“ an der Rechnung (Abgegeben an, Abgabedatum, Partner, Aktenzeichen); einzeln und per Mehrfachauswahl, Kennzeichen in der Liste, Details in der Klappe
- [x] Harte Mahnsperre je Rechnung: überfälliger Betrag, Mahn-Engine, Versenden (mit Hinweis auf den Partner)
- [x] Recht & Inkasso: Kundenauswahl + offene Rechnungen ankreuzen; COLLECT-Kacheln zählen Abgaben mit
- [x] Mahnentwurf löschen: Admin und Super Admin (Nutzerentscheid), Dialog in der Anwendung statt Browser-Abfrage
- [x] Bestandsdaten unverändert; „Inkasso Intern“ ohne Mahnwirkung
- [ ] Nicht geprüft: angemeldete Bedienung (keine Sitzung für das externe Backend)
- [x] 09.12.2026: Sperre auf alle Mahnwege ausgedehnt (ALIX COLLECT, Offene Posten Light, Anzahlungs- und Rücklastschrift-Mahnungen, SMS); bei abgegebener Rechnung keine Rücklastschriftgebühr, keine Gebührenrechnung, keine Gerätesperre. Zurückgenommener Probelauf in der Datenbank bestanden.
- [x] 09.12.2026: Gegenüberstellung der überfälligen Beträge je Kunde geliefert (Ueberfaellige_Betraege_Gegenueberstellung_2026-12-09.xlsx); nichts umgestellt.
- [ ] Wartet auf Nutzer: Gegenüberstellung prüfen und Umstellung der überfälligen Beträge freigeben oder ablehnen
- [ ] Nicht geprüft: echter Versand/Bedienung der Mahnwege mit einer abgegebenen Rechnung (keine Sitzung; derzeit ist keine Rechnung abgegeben)

## Angebot automatisch speichern (08.12.2026)
- [x] Ungespeicherte Änderungen alle fünf Minuten über die bestehende Speicherung sichern; manuelles Speichern setzt die Frist zurück, parallele Speicherung verhindern.
- [x] 15 Tests bestanden (Fünf-Minuten-Frist, Fristneustart nach manuellem Speichern, keine Doppelspeicherung, Änderungen während Speicherung sowie Rabatt-/Zahlungsregeln); Anwendung fehlerfrei geprüft.
- [ ] Angemeldete Angebotsspeicherung prüfen — für das externe Supabase ist hier keine Nutzersitzung verfügbar.

## ALIX OFFER CONTROL V2.0 (Auftrag 02.12.2026)
- [x] 08.12.2026: Mediapaket-403: Kunde und Auftrag sind manual und gehören bereits DE; gemeinsame vorhandene Quellenzuordnung statt Zoho-only-Vergleich eingesetzt. Drei Regressionstests und Build bestanden, mediapaket-portal bereitgestellt; Rollen, Firmenmitgliedschaften und Datenrechte unverändert.
- [ ] Mediapaket erneut zusenden angemeldet prüfen — externe Supabase stellt hier keine Nutzersitzung bereit; kein Testversand an Kunden ausgelöst.
- [x] Reine Regeln + 22 Tests (Fristen, Abschluss, Farben, Sortierung, Sammelbericht, Versandkennungen, Bestandsanalyse)
- [x] Eigene Tabellen (ofc_*), Zugriffsregeln, Auslöser für Aktivierung/Abschluss; 508 Altangebote ohne Versand übernommen
- [x] Zentraler Scheduler (5 Min.), E-Mails Stufe 1–3, Sammeleskalation, Tagesbericht, Versandprotokoll, interne Benachrichtigungen
- [x] Oberfläche: Angebotsmonitor, Meine Angebote, Fällige Kontakte, Eskaliert, Mitarbeiterübersicht, Kontakthistorie, Versandprotokoll, Einstellungen
- [x] Beraterzuordnung, Bestandsanalyse/Altangebote, Testmodus-Vorschau und Simulation
- [x] Alte Nachfass-Automatik stoppt automatisch bei produktiver Freigabe
- [ ] Wartet auf Nutzer: Beraternamen zuordnen, Vorschau prüfen, Altangebote in Gruppen übernehmen, produktiv freigeben
- [ ] Nicht geprüft: angemeldete Seitenansicht und echter Versand (keine Sitzung für externes Backend)

## Monatslauf ohne Zoho (Spezifikation 01.12.2026)
- [x] Belegart je Vertrag (Fenster „Vertrag bearbeiten“), S.Tetik GmbH = Rechnung mit MwSt
- [x] Eigener lückenloser Nummernkreis RA-JJJJ-MM-NNNN; Rechnung mit MwSt im bestehenden Rechnungskreis (RE-…)
- [x] Beleg-PDFs nach den gelieferten Mustern (docs/monatslauf/)
- [x] Seite Finanzen → Monatslauf: Starttermine (ab 15.12.2026, Zahltage auf 1./15.), Vorschau, Ausführen, Protokoll, Automatik-Schalter
- [x] Versand je Beleg genau einmal, BCC rde@alix-lasers.com, Fehlerliste, Zusammenfassung an k.trinh@alix-lasers.com
- [x] Zeitplan am 1./15. eingerichtet (wirkungslos bis zur Freigabe); Zoho-Abgleich überschreibt Verträge nach dem Umstieg nicht mehr
- [x] 02.12.2026: Zoho-Abschaltung vom Nutzer bestätigt; Starttermine gesetzt (196 × 15.12.2026, 211 × 01.01.2027), alte Termine im Finanzprotokoll gesichert
- [x] 02.12.2026: Abgleich mit Auftragstext: Belegart-Spalte + Filter in der Vertragstabelle, Knopf „Monatslauf starten“ auf Wiederkehrende Zahler, echtes Logo im Beleg-PDF
- [ ] Wartet auf Nutzer: erster Lauf am 15.12. mit Vorschau prüfen und ausführen, danach Automatik einschalten
- [ ] Nicht geprüft: echter Versand und angemeldete Seitenansicht (externe Anmeldung nicht verfügbar)

- [x] 01.12.2026: 63 ausdrücklich ausgewählte Sicherheitsmeldungen in elf Gruppen korrigiert/bereitgestellt/als behoben gemeldet (35 kritisch, 28 Warnungen); 48 Server- und fünf Anwendungstests, vollständig zurückgenommene authentifizierte Zahlungsantragsprüfung sowie neun echte 401-Abweisungen bestanden. Private Automatikzugänge, Geschäftsdaten, Zeitpläne und Product-Hub-Betrieb unverändert; keine Kundenmails oder neue Scans. Nachweis: docs/security-selected-2026-12-01.md.
- [ ] 01.12.2026: 537 weitere ausgewählte Meldungen bleiben aktiv (202 kritisch, 335 Warnungen), nicht vollständig einzeln korrigiert. Eingriffsreiche Fachrollen-/Importquellen-/öffentliche Token- und Kundenmatchingänderungen benötigen bestätigte Geschäftsregeln; echte Mitarbeiterabnahme benötigt eine verfügbare externe Supabase-Sitzung.
- [ ] 01.12.2026: Historische Fortschrittsanzeige blockiert durch vorbestehenden Ledgergeneratorfehler KeyError 'Uni'; 23 passende Marker gespeichert, weitere 40 aktuelle Identitäten im Teilbericht erhalten. Nicht ausgewählter Generator unverändert, Freigabe für dessen gesonderte Korrektur erforderlich.
- [x] Unterzeichnete Angebote: hochgeladene AGB ab 01.11.2026 bei Ansicht und Download als 14 abschließende PDF-Seiten ergänzt; Originalarchiv unverändert. Sieben Tests und isolierter Browserdownload mit echter AGB-Datei bestanden (15 Seiten einschließlich Testangebot; sämtliche AGB-Texte in Originalreihenfolge geprüft). Angemeldeter Originalabruf bleibt mangels externer Sitzung ungeprüft.
- [x] Unterzeichnete Angebote: zweite Zeile mit Ansicht und PDF-Download über bestehenden geschützten Signatur-PDF-Abruf ergänzt; neun Regressionstests, isolierte Browser-Ansicht und Download bestanden, Build OK. Echter angemeldeter Dokumentabruf mangels verfügbarer externer Supabase-Sitzung nicht geprüft.
- [x] Verkauf: „Auftrag unterzeichnet“ als rein lesende, vollständig paginierte Übersicht mit Suche und Unterschriftsdatum-Sortierung ergänzt; Regel-/Navigationsprüfungen bestanden. Angemeldete Sichtprüfung wegen externer Supabase-Sitzung nicht verfügbar.
- [x] 30.11.2026: Umwandlung nach Unterschrift repariert (Serverschlüssel statt Mitarbeiter-Anmeldung), AB-2026-04697 angelegt.
- [x] ANG-2026-04713 in Auftrag AB-2026-04713 umgewandelt (5 Positionen, 50.300 €).
- [x] Angebotsliste: unterschriebene Angebote ohne Auftrag (letzte 14 Tage) einmal pro Sitzung erneut umwandeln.
- [ ] Automatische Vorgänge ohne Mitarbeiter-Anmeldung: Liste gezeigt (.lovable/reviews/automatik-anmeldung.md), Umstellung wartet auf Bestätigung.
- [x] 30.11.2026: 403 bei Angebotsumwandlung – interne Kunden über bestehende source_to_tenant_code-Zuordnung geprüft; Auftragsanlage und Folgepfad Auftragsbestätigung korrigiert/bereitgestellt. 22 Umwandlungs-/Identitäts-/Zugriffstests bestanden; echte angemeldete Umwandlung mangels externer Supabase-Sitzung nicht verfügbar, keine Geschäftsaufträge oder Kundenmails für Tests erstellt.
- [x] 30.11.2026: Gefährlichste Sicherheitsbefunde (ohne Anmeldung/Rechteumgehung) behoben – Rundmail-Funktion mit festem Schlüssel entfernt, Dokumentverknüpfung ohne Anmeldung gesperrt, sicherer Signaturcode, Preislisten-Zugangscode serverseitig, Verkaufsformular verknüpft Kunden nicht mehr automatisch, Alix-ID-Status nicht selbst änderbar, Lieferfreigabe-Stufen und Mailvorlagen-Kategorien serverseitig, Eskalationsregeln nur Admin. Zurückgenommener Rollen-Probelauf bestanden (supabase/tests/critical-access-guards.sql). Warnungen bewusst nicht pauschal geschlossen; übrige ~175 kritische Befunde auf Nutzerwunsch nicht bearbeitet.
- [x] Product Hub 29.11.2026 12:18 UTC: genau zehn historische Control-Blocker nachgeprüft/korrigiert und mit Nachweisen geschlossen; sieben alte Scanner-IDs bereits nicht mehr im aktuellen gespeicherten Bestand, keine neuen Scannerbefunde gelöscht/ignoriert. 9 Import-/10 COM-/18 Berichts- und Freigabetests sowie 9 App-Tests bestanden; tatsächliche authenticated-Rollen-/SCC-Insert-/Update-/Delete- und service_role-Readback-Prüfungen vollständig zurückgenommen. Zwei Metadaten-Migrationen und vier Funktionen bereitgestellt, vier Live-401-Abweisungen; alle anderen Befundobjekte unverändert. Keine Scans, Produktänderungen oder Aktivierung; enabled=false, DE/COM blocked, Notstopp aktiv. Bericht: docs/security-v7/producthub-zehn-blocker-2026-11-29.md.
- [ ] Product Hub aktualisierten Sicherheitsbericht angemeldet in der Webseite abnehmen — externe Supabase stellt keine automatisierte Nutzersitzung bereit; isolierter autorisierter Berichts-Readback bestanden, kein echter angemeldeter Browserablauf. Vollständige Sicherheitsabnahme bleibt unvollständig; kein neuer Scan oder Erfolgsnachweis erzeugt.
- [x] Product Hub 29.11.2026: ausschließlich bestehende Befunde lov_finding_56d0c79c1318c3ea (COM-Render-URL) und lov_finding_bb5f669412527726 (direktes Einfügen gefälschter ch_releases) korrigiert und als behoben gemeldet; fünf URL-Tests und echter authenticated-SQL-Abweisungs-/Rechte-/WORM-Test bestanden. Migration und Funktion bereitgestellt; keine neuen Scans oder Aktivierung. Bericht: docs/security-v7/producthub-zwei-korrekturen-2026-11-29.md. Betriebsmodi, Notstopp, Daten und Schlüssel unverändert; kein vollständiger Sicherheitsnachweis aus zwei Einzelkorrekturen.
- [ ] Product Hub COM-Renderdiagnose angemeldet prüfen — externes Supabase stellt keine nutzbare Sitzung bereit; Live-Abweisung ohne Anmeldung 401 und isolierte URL-/Weiterleitungstests ersetzen keinen angemeldeten Erfolgsablauf.
- [ ] Product Hub Live-Abnahmeauftrag 29.11.2026 03:50 UTC: echter isolierter Restore und angemeldete Abnahme ausdrücklich beauftragt, keine Aktivierung/Produktdaten-/Sperrenänderung. Aktuelle Vollsicherung 9bf75deb-5820-49a9-bee5-865913e241f6 laut Metadaten success/valid, abgeschlossen 03:18:58 UTC, 1.518.834.865 Bytes/1.963 Dateien; kein eigener Vollständigkeits-/Restorebeweis. Blocker: kein Restore-Ziel in 17 zugänglichen Projekten, keine lokale RESTORE_DATABASE_URL/Isolationsbestätigung, keine passende verbundene Zielumgebung; Ziel beim Nutzer erfragt. Supabase-Sitzung erneut wegen user-managed Backend nicht ausstellbar; angemeldete Abnahme nicht durchgeführt oder freigegeben. Historisches Schema-/Dateiprüfsummenmanifest und vertrauenswürdiger Restore-Nachweisadapter benötigen Prüfung am tatsächlichen Ziel. Keine erneuten Scans oder simulierten Abschlüsse.
- [x] Product Hub Gerätebearbeitung: Stammdaten/Beschreibungen getrennt, Bilder und Dokumente strukturiert, Uploads eingeklappt, Medien-/Dokumentanzahl, sprachbezogenes Speichern und erreichbarer Gerätespeicherbutton. 15 Regressionstests einschließlich isoliertem Bearbeiten/Tabwechsel/Speichern bestanden; tatsächlicher Editor mit synthetischen Daten auf Desktop/Smartphone ohne Überlauf geprüft, Build OK. Keine Produktdaten-/Rechte-/Freigabeänderung.
- [ ] Product Hub Gerätebearbeitung angemeldet abnehmen — externe Supabase stellt automatisiert keine Sitzung bereit; isolierte Testdaten-/Speicherprüfung ersetzt keine echte Benutzerabnahme. Webseiten-Sperren und Notstopp unverändert, keine Veröffentlichung.
- [x] Ausgewählte Sicherheitsbefunde 29.11.2026, erster Block: fünf konkrete Korrekturen und ein bereits korrigierter Ticketpfad regressionsgeprüft; genau sechs ausgewählte IDs geschlossen, 29 neue Handler-/Policytests und sechs Ledgerregressionen bestanden, Funktionen bereitgestellt. Keine anderen Befunde geschlossen/ignoriert, keine Tiefenscans/Geschäftssendungen/Produktivfreigaben.
- [ ] Auswahl 29.11.2026: 357 weitere Scannerbefunde noch nicht abschließend bearbeitet; Mitarbeiter-Ende-zu-Ende-Abnahme extern nicht verfügbar. Vorbestehender Ledger-Generator scheitert an Linterrubrik „Uni“; nicht im ausgewählten Korrekturumfang, sechs Einträge gezielt aktualisiert. Nachweise: docs/security-selected-2026-11-29.md.
- [x] Product Hub: Geräteübersicht von 14 auf sieben Spalten verdichtet, Themen-Navigation im Editor, deutsche Status-/Aktionsbezeichnungen und gemeinsame Bereichsnavigation; bestehende Aktionen/Rechte/Sperren unverändert, keine Live-Aktivierung. 22 bestehende Regressionstests bestanden.
- [ ] Product Hub vereinfachte Oberfläche angemeldet mit echten Geräten prüfen — externe Supabase stellt automatisiert keine Sitzung bereit; isolierte Navigation ist kein Ersatz für diese Abnahme.
- [x] Kalender-Sicherheitsabgleich: direkten postgres-Cron ohne JWT/Rollenwechsel separat autorisiert; Mitarbeiter-Planungsrechte/Mandantengrenzen und Zeitplan unverändert. Zurückgenommene SQL-Regressionen (automatischer Umfang, unberechtigter Mitarbeiter, gefälschte Maschinenrolle, öffentliche/interne Zugriffe) bestanden; regulärer Lauf 29.11.2026 03:20 UTC erfolgreich (runid 823100, 0,18 s). Keine weiteren Sicherheitsaufträge ausgeführt; 277 vorbestehende DB-Hinweise unverändert.
- [ ] SECURITY V10: Genehmigte kontinuierliche Bereinigung über das bestehende V7-Ledger; P0 dauerhafte fallbezogene Sperre der 14 Zoho-Inkassofälle, lesender 21-Rechnungsabgleich, danach priorisierte technische Pakete. Tests und Bereitstellungen nachvollziehbar nachführen; externe Voraussetzungen gesammelt behandeln. Keine Sicherheitsfreigabe ohne Pflichtnachweise.
- [x] v3.1 Fortsetzung 06:17: 15 Funktionen bereitgestellt, 18 Befunde gezielt geschlossen; 234 gemeinsame Server-/277 Anwendungstests bestanden, Live-Abweisung mit falschem sowie tatsächlichem öffentlichem Schlüssel 15×401. Acht vorhandene Cron-Aufrufheader abgesichert, 102 Zeitpläne/44 Geräte/DE-COM-Sperren/Notstopp unverändert. Drei geprüfte Quellarchive dauerhaft privat gesichert; Bilanz/Bericht: docs/security-remediation-v3-1/fortsetzung-0617.md und native-bilanz-0617.csv. Vorgänger-Tiefenscan fehlgeschlagen; neuer Tiefenscan bindet cbb54a7fc statt Korrekturcommit faae9db23 (Task security_scan/security-scan-13914134-4b95-4f3f-a064-71f725c7d887-cbb54a7fcfa75a3be5c1f7fd7615d5dfe9bd2394-c2f5e03c), deshalb kein aktueller Abnahmenachweis; nach Benachrichtigung aktuellen Speicherstand prüfen, kein Polling.
- [x] v3.1: 19 Funktionen mit bestehenden Mitarbeiter-/Maschinengates, Kontakt-/Fall-/Aufgabenrechten und gebundenen Kundenempfängern; acht bestehende Zeitplanaufrufe sicher angebunden, Zeiten unverändert. 170 Server-/277 Anwendungstests; Live-Abweisung 19×401, davon 18 zusätzlich mit echtem öffentlichem Schlüssel. Druckfelder lokal korrigiert, noch nicht veröffentlicht und Befund aktiv; 44 Produkte/102 Jobs/DE-COM-Sperren/Notstopp erhalten. Bericht: docs/security-remediation-v3-1/zwischenstand.md.
- [x] FULL SECURITY REMEDIATION v3.0-Zwischenstand mit 49 Korrekturen archiviert; verbleibende Arbeiten ausdrücklich in v3.1 oben fortgesetzt, keine Gesamtabnahme. Bericht: docs/security-remediation-v3/zwischenstand.md.
- [x] v3.0 erste Umsetzungsgruppen: exakte aktive Rollen-/Mandantenarchitektur, fünf verpflichtende Tabellenrestriktionen, 25 Eingänge abgesichert, sieben vorhandene private Schedulerbindungen, CAMT-Kontozuordnung und HTML-Bereinigung; 34 Funktionen bereitgestellt. 142 Server-/275 Anwendungstests, 30 letzte Endpunktregressionen und echte 24×401/1×503-Prüfung; authenticated-SQL-Zugriffsmatrix bestanden. 44 Produkte/102 Zeitpläne/Notstopp unverändert, keine Geschäftsaktion oder Schlüsselrotation.
- [x] SECURITY REMEDIATION v2.1 Abschlussstand: zwei temporäre A0-Kontofunktionen gezielt ohne Daten-/Providerzugriff gesperrt; 6 neue/84 gesamte Servertests und echte anonyme/ungültige HTTP-Ablehnungen bestanden, Liveversionen 675/273. Genau zwei freigegebene Scanner-IDs geschlossen. 22-Maßnahmen-Matrix mit 2 behoben/20 blockiert, Aufbewahrungs- und gezielter Zugangsvorschlag erstellt. Keine A1–A8-Ausführung; Produkte/102 Jobs unverändert.
- [ ] A0 v2.1 verbleibende 20 Maßnahmen: Rollen-/Tenant-/Konto-/Maschinen-/Quellhost-/Wiederherstellungsregeln nicht ausreichend geklärt; keine pauschalen Geschäftsbereichssperren. Angemeldete Control-Center-Dokumentation/Benutzer-/Mandantenabnahme mangels externer Sitzung offen. Vollständiger alter Live-Bundle-Export und isolierter Datenbank-Restore nicht verfügbar. Konto-/Schlüsselprüfung und Retention benötigen gesonderte Freigabe.
- [ ] Neuer Tiefenscan security_scan/security-scan-13914134-4b95-4f3f-a064-71f725c7d887-09cc587a1da669c60fe83b2f5a27bde71f5809f3-c2f5e03c läuft: Task bindet Voränderungscommit 09cc587a1, deshalb noch kein Scan des Korrekturcommits 19f3527e9. Nach Benachrichtigung Ergebnis lesen und korrigierten Speicherstand separat nachprüfen, jetzt kein Polling. Voriger Tiefenscan fehlgeschlagen; Basisscan abgeschlossen, keine Gesamtabnahme.
- [x] SECURITY REMEDIATION v2.0: 266 IDs verlustfrei A1–A8 zugeordnet, 178 Korrekturgruppen, A0 mit 22 priorisierten IDs als Overlay vorbereitet; acht konkrete Teilpaketpläne und CSV, Logprüfung mit begrenzter Abdeckung. Metadatenantworten bytegleich privat gesichert, Providerseiten unverändert verschlüsselt mit SHA-256 und Gleichheitsprüfung. Produkte/102 Jobs per Fingerprint unverändert, keine Korrektur/Rotation/Veröffentlichung.
- [ ] REMEDIATION v2.0 Nachweise: A0-Freigabe inzwischen durch v2.1 erteilt; verbleibende Maßnahmen und konkrete Blocker oben. Vollständige historische Originallogs, Aufrufer-/Gateway-/Egressnachweise und unabhängige Definitionssicherungen/isolierte Testumgebung fehlen. 65 ursprüngliche Befunde ungeklärt; historische missbräuchliche Nutzung nicht bestätigt oder ausgeschlossen.
- [x] CRITICAL SECURITY RESOLUTION v1.0: alle 266 kritischen Scanner-IDs einzeln statisch geprüft; 187 bestätigte kritische Quellcodelücken, 4 Fehlkonfigurationen, 9 Doppelmeldungen, 1 im aktuellen Code geschützter Pfad, 65 ungeklärte. Vollständiger Prüfbericht, Paket A, 266-ID-CSV und Veröffentlichungsmaßnahmen erstellt. Keine Korrektur, neue Veröffentlichung oder Schlüssel-/Produkt-/Zeitplanänderung.
- [ ] CRITICAL v1.0 offene Nachweise: 65 ursprüngliche kritische IDs benötigen zusätzliche Berechtigungs-/Gateway-/Datenbank-/Provider- oder Benutzerabnahme; keine Live-Ausnutzbarkeit behauptet. Tiefenscan 2da1eceded… ist fehlgeschlagen, Ersatzscan oben dokumentiert. Nur die 22 A0-Maßnahmen sind freigegeben; keine A1–A8-Ausführung.
- [x] CRITICAL v1.0 Bestands-/Gateprüfung: veröffentlicht laut Settings 28.11.2026 04:37:10 UTC, keine aktuelle Hosting-Ablehnung bestätigt; 942 Tabellen mit RLS, 31 private Buckets, Rollenvererbung/Policy-Eskalation und veränderbare Freigabetabelle bestätigt. Produkte (44)/Zeitpläne (102) per Fingerprint unverändert, DE/COM blocked, Notstopp aktiv. Keine Korrektur oder neue Veröffentlichung.
- [x] SECURITY CONTROL CENTER FINAL AUDIT: aktuellen Scan (474 IDs, weiterhin incomplete), 188 Altbefunde und 493 DB-Hinweise mit Quellen/Objekten abgeglichen; 995 getrennte Prüfeinträge, 8 bestätigte Risikoeinträge, 2 manuell bestätigte Dubletten, 25 historische Korrekturen; Pakete A–E und Bericht vorbereitet, nur PH-relevante Risiken angezeigt. Keine Paketausführung.
- [ ] FINAL AUDIT: vollständige semantische Einzelabnahme und Dublettenprüfung — 958 Prüfeinträge nicht abschließend prüfbar; Scanner weiterhin incomplete, reale Benutzer-/Mandanten-/Provider-Nachweise fehlen. Keine vollständige Sicherheitsabnahme behauptet.
- [ ] FINAL AUDIT: veröffentlichte Systemsicherheit mit echtem Super Admin bedienen — externe Supabase stellt hier keine nutzbare Sitzung bereit; keine Simulation als Abnahme verwenden.
- [x] PRODUCT HUB kontrollierte Freigabe: getrennte Betriebsmodi, Einzelgeräte-Pilot, Notstopp, revisionsgebundene Warteschlange und geschützte Prüfnachweise; isolierte Browserprüfung, Sicherheits- und Regressionstests bestanden. DE/COM bleiben gesperrt, 0 produktive Ereignisse.
- [ ] PRODUCT HUB Pilotempfänger: COM-/DE-Prompts im tatsächlich veröffentlichten Webseitenprojekt umsetzen; Empfänger-Einzelgeräte-Sperre und Cache aller Instanzen nachweisen. Webseitenprojekte hier nur lesbar.
- [ ] PRODUCT HUB kontrollierte Freigabe angemeldet prüfen — externe Anmeldung automatisiert nicht verfügbar. Produktiver Livetest wartet zusätzlich auf Vollsicherung, Wiederherstellung und ausdrückliche Super-Admin-Freigabe.
- [x] PRODUCT HUB 2.0, Prompt 1 (27.11.): Bestandsanalyse, bereinigte geprüfte PRODUCT-HUB-Teilsicherung sowie Wiederherstellungs-/Migrationsplan erstellt; 62 bestehende Tests bestanden. Keine Produktivschaltungen, Migrationen oder Datenänderungen.
- [x] Prompt 1.1: Ursache der Backup-Ausfälle seit 06.11. gefunden (Signaturzeilen bis 7,3 MB, Worker-Absturz bei alix_sign_signatures); Seitengröße 1 und eine Seite je Worker; alle 39 ph_*-Tabellen sowie product-hub-docs/ph-catalog-media in Backup und Hetzner-Spiegel aufgenommen; Funktionen bereitgestellt.
- [ ] Prompt 1.1: Erfolgreiches Vollbackup nachweisen — manueller Start hier mangels Admin-Sitzung abgewiesen (401); nächster automatischer Lauf heute 22:00 UTC, Hetzner-Spiegel 22:30 UTC. Danach Status, Dateizahl, Prüfsummen kontrollieren.
- [ ] Prompt 1.2: Wiederherstellungstest — keine isolierte Testumgebung verfügbar (Blocker); benötigt separates Supabase-Testprojekt ohne Webseiten-/Mailzugriff.
- [x] Backup-Verwaltung: Fortschritt (Tabelle/Speicher i von n, MB, Ausstehendes), SHA-256 je Teil, Hetzner-Abgleich, Watchdog-Fehlermail, 24-h-Dashboardwarnung, Fortsetzen; Restore-Secrets dokumentiert; externe Dateien gelistet (425 Verweise, 8 defekt) mit Sicherungskonzept.
- [ ] Externe Produktdateien zusätzlich sichern (Konzept backup-external-media) — wartet auf Freigabe.
- [ ] ALIXWORK RESTORE TEST — Administrator muss Supabase-Projekt + separates Lovable-Projekt anlegen (Anleitung in docs/backup-wiederherstellung-2026-11-27.md).
- [x] PRODUCT HUB 2.0 Prompt 3.1: gesperrter signierter Versand, dauerhafte Warteschlange, vollständige Ereignisse, Rückmeldungen, Tests und Schattenvergleich umgesetzt.
- [ ] PRODUCT HUB 2.0 Prompt 4: Empfangsmodule in ALIX DE und ALIX COM bauen — Webseitenprojekte hier nicht bearbeitbar; Prompt liegt bereit.
- [x] PRODUCT HUB 2.0 Prompt 5: Testoberfläche Geräte/Webseiten/Protokoll hinter Feature Flag; Schalter nur lokal.
- [ ] PRODUCT HUB 2.0 Aktivierung: wartet auf Vollsicherung, Wiederherstellungstest, Empfangsmodule, Kanal-Secrets und ausdrückliche Freigabe.
- [x] Auftrag 25.11. 07:42 AlixWork: Kanalüberschattung in Abschaltprüfung korrigiert (DE-inaktive/COM-aktive Geräte ohne Hold und eigene OFFLINE-Belege); 17 Tests und Build OK. Bestehende COM-/DE-Kontrollen erhalten, private Veröffentlichung vorbereitet.
- [ ] Auftrag 25.11. 07:42 Webseiten: COM-/DE-Entwurf im GLOBAL-Projekt 96eb1020 liest serverseitig PRODUCT_HUB_API_KEY; hier nur lesbar, Veröffentlichung und Schlüsselbestätigung dort erforderlich. Öffentliche Listen gelesen, aber Geräteabwesenheit ohne identitätsgesicherten vollständigen Abruf nicht als Erfolg bestätigt. Angemeldete AlixWork-Ende-zu-Ende-Abnahme wegen fehlender externer Supabase-Sitzung offen.
- [x] DE-Abschaltprüfung analog COM: automatische getrennte Kartenkontrolle nach echten DE-Abschaltaktionen, eigene Menüseite /product-hub/de-abschaltpruefung, getrennte DE-IDs/Protokolle und Meldungen; Sender bereitgestellt. 48 Edge-Tests und 57 Frontendtests bestanden (56 vor zusätzlichem DE-Ereignistest, 13 betroffene danach). Echter DE-Katalog mit 19 Karten ausgewertet und im Browser bestätigt; keine Testabschaltungen.
- [ ] DE-Abschaltprüfung angemeldet vollständig abnehmen — externe Supabase stellt keine nutzbare Super-Admin-Sitzung bereit; geschützter Leseaufruf 401, Browser zeigt Anmeldung. Keine echte Abschaltung für Tests ausgeführt.
- [x] COM-Abschaltprüfung: Geschützter Sender kontrolliert nach echten COM-Abschaltaktionen die öffentliche Gerätekartenliste, getrennt vom OFFLINE-Nachweis; bestätigte aktuelle Detail-URLs, zwei vollständige Abwesenheitsabrufe, begrenzte reine Leseversuche und bestehendes ph_sync_log. Neue Seite PRODUCT HUB → COM-Abschaltprüfung mit Suche, Ergebnisfiltern, Einzelprüfung und Zeit/Nachweisen. 17 Frontend- und 14 Edge-Tests bestanden; Hifu Pro bei zwei echten öffentlichen Abrufen verschwunden, Browser bestätigt denselben 15-Karten-Bestand. Sender bereitgestellt, keine Abschaltbefehle zu Testzwecken ausgeführt.
- [ ] COM-Abschaltprüfung angemeldet von einer echten Abschaltaktion bis zur gespeicherten Anzeige abnehmen — user-managed Supabase stellt hier keine Super-Admin-Sitzung bereit; echte öffentliche Kartenkontrolle und isolierter Seitenablauf getestet, vollständiger angemeldeter Ablauf noch nicht verifiziert.
- [x] AE-Anschlussauftrag 21.11. 08:52 UTC: Vertrag 7869afb8 für POST https://alix-lasers.ae/api/public/product-hub/direct-release angeschlossen (Freigabe, Abschaltung, explizite Reaktivierung); AE_PRODUCT_HUB_DIRECT_RELEASE_KEY sicher gespeichert. Eigene dubai-IDs, kanalübergreifend konsistente AE-Versionsfolge, aktive Super-Admin-/Mandantenprüfung und service-only Reservierungen; Einzel-/Domain-/Editorwege und ONLINE/OFFLINE-Anzeige angeschlossen. 43 Frontend-/28 Edge-Tests und vollständig zurückgenommene serverseitige Zuordnungs-/Duplikat-/Identitäts-/Abschalt-/Reaktivierungsprüfungen bestanden; echter Empfang unsigniert 401 INVALID_SIGNATURE. Kein echter Artikel geändert; 494 bestehende Sicherheitshinweise unverändert.
- [ ] AE-Gerätezuordnung und echte Abnahme: 0 von 44 Artikeln mit bestätigter AE-ID; Export aus AE mit id, hub_product_id, slug, hub_direct_version, hub_offline_at sowie passenden letzten Direct-Operationsergebnissen benötigt. Frage nach CSV gestellt. Keine Kennungen aus Namen oder fremden Kanälen übernehmen. Zusätzlich verfügbare aktive Super-Admin-Sitzung und ausdrücklich gewähltes Testgerät erforderlich; gemeinsame Schlüsselgleichheit und erfolgreicher signierter Liveversand noch nicht nachgewiesen.
- [x] PRODUCT HUB → Webseiten: Aktiv/Inaktiv je Artikel und Domain unmittelbar über bestehende Super-Admin-Aktionen steuerbar; Zurückhalten berücksichtigt, lokaler Sollstatus und bestätigte ONLINE/OFFLINE-Nachweise getrennt, tatsächliche Versand-/Abrufanschlüsse ausgewiesen. Keine zweite redaktionelle Webseitenfreigabe, keine echten Artikel geändert.
- [x] PRODUCT HUB → Webseiten: zentrale Aktionen je Domain „Alle aktivieren“, „Alle deaktivieren“ und „Abgleich senden“ gemäß Geräteübersicht; nur Super Admin, US ausgeschlossen, vollständige paginierte Bestände, sequentielle geschützte Einzelaktionen, Ergebnis je Artikel mit OFFLINE-Antwort, keine erfundenen Sync-Erfolge. Keine echte Sammeländerung ausgeführt.
- [ ] Domain-Steuerung mit angemeldetem Super Admin echt abnehmen — externe Supabase-Sitzung hier nicht verfügbar; vorhandene Zuordnungs-, Reaktivierungs- und Unsicherheitsblockaden bleiben erhalten.
- [x] DE-Abschaltauftrag: 16 weitere fehlende DE-Zuordnungen anhand GLOBAL-Originalexport mit exakter eindeutiger Alix-ID ergänzt und protokolliert; 21 von 33 lokalen deaktivierten/zurückgehaltenen Geräten jetzt bestätigt zugeordnet. Keine Aktivflags, Preise oder anderen Kanäle geändert; keine neuen Sicherheitshinweise, 494 ältere unverändert.
- [ ] DE-Abschaltauftrag: echte Sendung weiterhin mit 401 „Nicht angemeldet“ blockiert; benötigt verfügbare aktive Super-Admin-Sitzung. 12 Artikel ohne eindeutige eigene Alix-ID-Zuordnung: Aesthéra, Alix Alexion AI, Alix Apex, ALIX G15 PRO, Alix iSense Pad, Alix Luxe, Alix Nexus KI, Alix NovaStar, Alix O2, Alix Secret Twin OF, Alix Speed, BodyGlow. Aktivflags enthalten keine Remote-IDs; fremde/mehrdeutige Kennungen nicht zuweisen. Bestehende Hifu-Pro/Skin-Master-Mini-DE-OFFLINE-Nachweise unverändert.
- [x] Nutzerauftrag 21.11.: eigene COM-Zuordnungen für Aesthéra Pro 23D (1ae43538-af1c-4388-927d-ba66a3fa666e) und Alix Body Glow (7c42735c-0d96-4e6f-bf50-82873e83089d) bestätigt und zurückgelesen; alte Kennungen und Aesthéra-OFFLINE-Nachweis vollständig archiviert, nicht auf neue Kennungen übertragen. EMS-Twin-Zuordnung bestätigt; Geräte bleiben lokal deaktiviert, DE/Preise/Inhalte unverändert.
- [ ] Nutzerauftrag 21.11.: COM-Echtabschaltung für Aesthéra, Body Glow und EMS Twin — EMS/Aesthéra-Probeläufe mit 401 „Nicht angemeldet“, Body-Glow-Aufruf vom Werkzeug abgebrochen; keine echte Sendung und keine aktuelle OFFLINE-Antwort. Benötigt verfügbare aktive Super-Admin-Sitzung für den geschützten Sender; keine Anmeldung umgangen. 494 ältere Sicherheitshinweise unverändert, keine neuen durch Zuordnungskorrektur.
- [x] DE-Zuordnungen für Alix EMS Twin Voltera AI, Aesthéra Pro 23D und Alix Body Glow anhand GLOBAL f362a897 Originalexport ergänzt; jeweils eindeutige Alix-ID/status=ok, keine anderen Länder/Preise/Inhalte geändert.
- [ ] DE-Echtabschaltung dieser drei Geräte — geschützter Probelauf ohne externe Nutzersitzung mit 401 abgewiesen; benötigt angemeldeten Super Admin und „Abschaltung senden“ im jeweiligen DE-Kanal. Keine externe Abschaltung behauptet oder Anmeldung umgangen.
- [x] Geräteliste: Auf Nutzerantwort externe Links durch direkte Aktivierung/Deaktivierung ersetzt, nur Super Admin und konkret angeklickter Kanal, mit Bestätigung und bestehenden geschützten Freigabe-/Abschaltaktionen. US ausgeschlossen, bestätigte Abschaltsperren bleiben gesperrt, kein doppelter Abschaltversand; Ergebnis und Grenzen sichtbar. Angemeldete Echtprüfung wegen externer Supabase-Sitzung nicht verfügbar.
- [x] PRODUCT HUB: Direktlink „DE-Abschaltung“ für Super Admin zum Webseiten-Reiter von Skin Master Mini ergänzt; Tab wird per URL direkt geöffnet, ohne Abschaltung automatisch auszulösen.
- [x] Skin Master Mini: fehlende DE-Zuordnung anhand GLOBAL c5a51f49 Originalexport wiederhergestellt (eindeutige Alix-ID, eigene DE-ID, status=ok); separates „Abschaltung senden“ je angeschlossenem Kanal ergänzt, ohne COM oder lokale Freigaben umzuschreiben. Keine Wiederaktivierung.
- [ ] Skin Master Mini: echte DE-Abschaltung und OFFLINE-Nachweis — externe Super-Admin-Sitzung hier nicht verfügbar; im Geräteeditor unter Webseiten → Deutschland „Abschaltung senden“ ausführen. Unsichere Vorgänge bleiben ohne automatischen Neuversand gesperrt.
- [x] Product Hub: DE/AT/AE/Beauty-Quellstände und vorhandene Empfänger geprüft; konkreter Projektauftrag in docs/producthub-direct-website-release.md und sichtbarer Übergabehinweis vorbereitet. Bestehende COM-Verbindung unverändert; keine echten Gerätefreigaben.
- [x] Beauty-Abschaltsender gemäß Vertrag e24bcde2 implementiert und bereitgestellt: eigener sicher gespeicherter Zugang, beautyco-Kanal, PATCH-Probelauf/Write, Reservierung und exakter OFFLINE-Nachweis. 22 Frontend-/13 Vertragstests sowie vollständig zurückgenommener DB-Test bestanden; keine echte Abschaltung und keine neuen Sicherheitshinweise, 494 ältere unverändert.
- [ ] Beauty produktiv abnehmen — alle 44 AlixWork-Beauty-Kanalstände ohne bestätigten Beauty-ONLINE-Versionsnachweis; Vertrag verlangt diesen vor Abschaltung, daher stoppt Sender sicher. Zunächst geschützten Beauty-ONLINE-/Bestandsnachweis anschließen, dann explizite Beauty-Testauswahl und verfügbare aktive Super-Admin-Sitzung; externe Anmeldung hier nicht automatisiert verfügbar.
- [x] COM/DE-Abschaltung gemäß GLOBAL-Vertrag c5a51f49 angeschlossen und Sender bereitgestellt: signierter Abschaltvorgang, Reservierung, identischer Probelauf/Write, OFFLINE-Nachweise und sämtliche Deaktivierungswege; 21 Frontend- und 9 Vertragstests sowie vollständig zurückgenommene DB-Prüfungen bestanden. Keine echte Abschaltung.
- [ ] Echte COM/DE-OFFLINE-Abnahme mit ausgewähltem Hifu Pro — Veröffentlichung des GLOBAL-Abschaltstands und verfügbare Super-Admin-Sitzung erforderlich; externe Anmeldung hier nicht automatisiert prüfbar. AT/AE/Beauty fehlen weiterhin; US bleibt ausgeschlossen. Reaktivierungsvertrag fehlt ausdrücklich.
- [x] Deaktivierungen nicht als bestätigte Webseitenabschaltung melden: Auswahl, Zurückhalten und gesamte Offline-Aktion behalten ausstehende Änderungen; keine erfundenen Sync-Zeitpunkte. Webseitenauftrag um Abschaltung ergänzt.
- [x] COM/DE GLOBAL-Direktfreigabe: Vertrag 4c242e67, sicherer gemeinsamer Zugang, bestätigte Hifu-Pro-DE-Zuordnung; signierter gemeinsamer Sender in Liste/Editor/Sammelfreigabe und altem COM-Aufruf angeschlossen und bereitgestellt. Elf Frontend-/fünf Vertragstests und zurückgerollte Reservierungs-/Preisbestandstests bestanden; keine neuen Sicherheitshinweise, 494 ältere unverändert.
- [ ] Echte Hifu-Pro-Freigabe COM/DE: externe Super-Admin-Anmeldung hier nicht automatisiert verfügbar; englische Hifu-Pro-Übersetzung steht auf outdated und muss geprüft/freigegeben werden. Beide öffentlichen Geräteansichten HTTP 200 mit Hifu Pro, aber ohne Direktrelease-Marker; kein signierter Liveversand und keine Preisänderung erfolgt.
- [x] QA Fälligkeitsänderung: RLS-Fehler unter authenticated mit Nichtadmin/FIBU LIGHT reproduziert; öffentliche Invoker-Fassade und private geschützte Fälligkeitsfunktion korrigiert. Alle vier Buchhaltungsrollen unter authenticated mit Datum, Notiz, Autor, unveränderten Rechnungswerten, Wiederholung und Konfliktsperre geprüft; vollständig zurückgenommen, allgemeine Rechnungsbearbeitung weiterhin gesperrt, keine neuen Sicherheitshinweise. Angemeldete Ansicht wegen externer Anmeldung weiterhin nicht automatisiert prüfbar.
- [x] Product Hub: alix-lasers.us auf Nutzerwunsch vorerst aus dem Umstellungsauftrag ausgenommen; bestehende US-Anbindung unverändert.
- [x] Product Hub: „WEB Freigabe“ direkt je Artikel für Super Admins, auswählbare Webseiten ohne US, bestehende Freigabe-/COM-Sendewege und getrennte Ergebnisse für bestätigte Übertragung versus Abrufbereitschaft.
- [x] WEB-Freigabemeldungen: AlixWork ausdrücklich alleinige Freigabestelle, keine manuelle Webseitenannahme; technische Abruf-/Übertragungsstände bleiben sichtbar und werden nicht als Online-Nachweis ausgegeben.
- [ ] WEB Freigabe mit echtem angemeldetem Artikel abnehmen — externe Anmeldung nicht automatisiert verfügbar; COM/DE angeschlossen, AT/AE/Beauty warten weiterhin auf bestätigte Webseitenempfänger.
- [x] Auftrag „alle Webseiten umstellen“: aktuelle AT/AE/Beauty-Quellstände geprüft; vorhandenen Beauty-Direktfreigabevertrag e24bcde2 in AlixWork angeschlossen und Sender bereitgestellt. Geräteeditor, WEB-Freigabe, Sammel-/Domainsteuerung und ONLINE-Anzeige nutzen geschützten Beauty-Einzelversand; passende beauty_online-Version für spätere Abschaltungen gespeichert. 31 Frontend-/21 Edge-Tests und vollständig zurückgenommene serverseitige Reservierungs-/Kanal-/Zurückhalte-/Reaktivierungssperrtests bestanden. Keine echten Geräte verändert, keine Preise oder US-Anbindung geändert; 494 bestehende Sicherheitshinweise unverändert.
- [ ] Auftrag „alle Webseiten umstellen“: AT benötigt direkte Freigabe-, Inhalts- und Abschaltempfänger in seinem separat nur lesbaren Projekt; präziser Projektauftrag in docs/producthub-direct-website-release.md. AE-Vertrag jetzt angeschlossen, Zuordnung und Echtabnahme oben offen. COM/DE/Beauty benötigen zusätzlich explizite sichere Reaktivierungsverträge, bevor bestätigte Abschaltungen aufgehoben werden dürfen. Danach bestätigte Sender anschließen und jede Domain echt prüfen. US bleibt vorerst ausgenommen.
- [ ] Beauty-Direktfreigabe angemeldet echt abnehmen — externe Supabase-Sitzung hier nicht verfügbar. ALIX G15 PRO ist aktuell active_de=false; der bestätigte Beauty-Empfang verlangt active_de=true, deshalb keine Deutschland-Freigabe eigenmächtig setzen oder Testgerät online stellen. Anschluss und synthetische Tests sind kein echter ONLINE-Nachweis.
- [x] Bemerkung im Fälligkeitsfenster für Einzel-/Mehrfachauswahl atomar mit Datum in bestehenden Rechnungsnotizen; maximal 2000 Zeichen, keine doppelte Notiz bei Wiederholung. Echter serverseitiger Schreib-/Autor-/Wiederholungstest vollständig zurückgenommen, acht Tests und isolierte Fensterprüfung bestanden.
- [ ] Fälligkeitsbemerkung angemeldet prüfen — externe Anmeldung automatisiert nicht verfügbar; serverseitiges Speichern/Lesen und isolierte Mehrfachübergabe geprüft.
- [x] Zahlungsziel neben Bankvorschläge: protokolliert nach hinten verschobene Fälligkeiten oder Zahlungstermin mehr als sechs Monate ab heute; vorhandene Rechnungsliste und Aktionen wiederverwendet. Acht Tests, geschützter lesender Abruf und isolierter Browserablauf bestanden; keine Rechnungs-/Buchungsänderung, keine neuen Sicherheitshinweise.
- [ ] Zahlungsziel mit echter Anmeldung abnehmen — externe Anmeldung automatisiert nicht verfügbar; geschützte Abfrage serverseitig und Ansicht isoliert geprüft.
- [x] Mehrfachauswahl: Fälligkeit markierter Rechnungen über bestehende geschützte Einzeländerung, manuelle deutsche Datumseingabe und Kalender, Fortschritt und Fehler je Rechnung; elf Tests und isolierter Fensterablauf bestanden, keine echten Rechnungen geändert.
- [ ] Mehrfach-Fälligkeit angemeldet mit echten Rechnungen abnehmen — externe Anmeldung automatisiert nicht verfügbar; bestehender geschützter Speicherweg unverändert.
- [x] Rechnungsfälligkeit: „Fälligkeit ändern“ in der Rechnungsakte, deutsche Datumsauswahl und Festschreiben; geschützte Invoker-Korrektur, Rechnungsprotokoll, Konfliktprüfung und Schutz vor externem Überschreiben. Echte Datumsänderung mit unveränderten Beträgen/Nummern, Protokoll und Wiederholung geprüft und vollständig zurückgenommen; sieben bestehende Tests und Build OK. Keine neuen Sicherheitshinweise, 501 vorbestehende unverändert.
- [ ] Fälligkeitsänderung angemeldet in der Ansicht abnehmen — externe Anmeldung nicht verfügbar; serverseitige echte Datumsänderung getestet, keine Kundenrechnung dauerhaft geändert.
- [x] Stumme Buchungssperre im Screenshot: Buttons trotz fehlender Angaben anklickbar, Validierung und Buchungsfehler direkt im Fenster sichtbar; Zahlungsnachweis und serverseitiger Schutz unverändert.
- [x] Manuelle Buchungsmaske: vorhandene Zahlungserfassung unter Offene Posten Light um offene Rechnungsliste und Kundenkonto-Auswahl mit getrennten Quellen/Währungen erweitert; vier Auswahltests bestanden, Build OK. Keine Buchungslogik geändert oder echte Zahlung erfasst.
- [x] Manuelle Zahlungen mit ausdrücklich eingegebenem Betrag, Datum und verpflichtendem Belegverweis ergänzt; bestehende RPC prüft aktive Rolle/Mandant, sperrt Überzahlung/Entwurf/Storno, protokolliert Beleg und wiederholbare Buchungskennung. Sieben Frontendtests und vier serverseitige Sperrprüfungen bestanden, Build OK; keine echten Zahlungen angelegt, 501 ältere Sicherheitshinweise unverändert.
- [ ] Manuelle Buchungsmaske mit echtem Zahlungsbeleg angemeldet abnehmen — externe Anmeldung nicht verfügbar; erfolgreiche Buchung und Wiederholung noch nicht Ende-zu-Ende geprüft. Belegverweis ist eine manuelle Bestätigung, keine automatische Belegprüfung oder Dateiablage.
- [x] Revisionsabschluss „Geprüft“ verrechnet nur eindeutig mandanten-/währungsgleiche, bereits verbuchte Nettozahlungen atomar und protokolliert; fehlende Belege, Überzuordnungen und unbestätigte Rücklastschriften blockieren. Keine neue Zahlung/Abschreibung. Wiederholter realer INV-12314-Ausgleich mit ausschließlich testweise bestätigtem Bankmandanten, fehlender Zahlungsnachweis und unveränderte Zahlungsanzahl geprüft; gesamte Testzuordnung zurückgenommen, drei Frontendtests und Build OK.
- [ ] Revisionsabschluss mit echtem vollständig zugeordnetem Bankbeleg in der Ansicht abnehmen — externe Anmeldung nicht verfügbar; vorhandene Bankbelege haben keinen bestätigten Mandanten und bleiben absichtlich gesperrt, bis dieser in der Buchhaltung bestätigt wird.
- [x] REVISION: eigener Menübereich und /revision für aktive Admins/Super Admins; aktuelle Bank-/Rechnungsabweichungen, Suche, Filter, Prüfvermerke und Verlauf im vorhandenen bank_audit_log. Bestehende Einzelbuchungsfenster wiederverwendet, keine automatische Korrektur/neue Rolle/neue Tabelle. Sechs Tests, echte authenticated-Fallabfrage und Speichern/Lesen mit vollständiger Testrücknahme bestanden; Invoker-Rechte, keine neuen Sicherheitshinweise, Build OK.
- [ ] REVISION angemeldet visuell abnehmen — externe Supabase-Anmeldung hier nicht verfügbar; geschützter Direktaufruf zeigt Anmeldung, serverseitiges Speichern/Lesen unter echten bestehenden Rechten bestanden. Einzelkorrekturen noch nicht ausgeführt.
- [x] Verbuchte Bankeinzüge: 106 wiederkehrende Rechnungen um 42.396,89 € korrigiert; Gegenbuchungen berücksichtigt, Rücklastschrift-Umsätze ausgeschlossen. Datenbank-Schutz für beide Rechnungsquellen und Buchungsabschluss, sieben Saldo-Regeltests sowie echter wiederholter INV-12314-Überschreibungsversuch mit vollständiger Testrücknahme bestanden. ALIX COLLECT wiederholte Aktualisierung repariert und betroffene Fälle neu berechnet; keine Zahlung/Rechnung/Mahnung angelegt.
- [ ] Korrigierte OP-Ansicht angemeldet prüfen — externe Supabase-Anmeldung automatisiert nicht verfügbar; Rechnungs- und Kundensalden serverseitig gelesen und getestet. Frühere Excel-OP-Liste bleibt überholt und unverändert.
- [x] Sanae: Ticket-Erstellung und eigene neue Tickets freigeschaltet; bestehende Rolle erlaubt Schreiben, gezielte zusätzliche Rolle öffnet Liste/Detail. Serverseitig erzwungener unveränderlicher Ersteller, keine fremden Ticketrechte. Drei Tests, Build und echtes Speichern/Lesen unter authenticated mit vollständiger Testrücknahme bestanden; keine Kundenmail.
- [ ] Sanaes Ticket-Erstellung angemeldet in der Ansicht prüfen — externe Anmeldung automatisiert nicht verfügbar; tatsächliche Datenrechte durch Speichern/Lesen serverseitig geprüft.
- [x] L. Scheidlers Verkaufsanfragen-Lesezugriff gezielt wiederhergestellt: eigene Leserolle, Menü/Liste/Detail und geschützte Verlauf-/Wiedervorlagen-Leserechte; andere Benutzer, Schreiben, Löschen und WhatsApp-Eingang unverändert. 34 Regeltests, Build und tatsächliche authenticated-Datenrechte serverseitig geprüft.
- [ ] L. Scheidlers Anfragenansicht angemeldet prüfen — externe Supabase-Anmeldung automatisiert nicht verfügbar; serverseitige Datenprüfung bestanden.
- [x] Versandliste: leere Abfragen für zwei markierte interne Kundenkennungen im Protokoll reproduziert; vorhandene Rechnungen unter Zoho-Kennungen bestätigt. Quellsichere Zuordnung und Empfänger aus bestehender Kundenakte ergänzt; zehn Tests und isolierter Browserablauf mit unterschiedlicher Kennung bestanden, Build OK. Keine Rechteänderung oder Kundenmail; angemeldeter Echtversand weiterhin ungeprüft.
- [x] Auswahlübergabe korrigiert: Rechnungen markierter Kundenkonten beim Öffnen automatisch geladen und neueste Rechnungen vorausgewählt; historische Rechnungen nicht pauschal markiert. Neun Tests und isolierter Browserablauf einschließlich Abwahl bestanden, Build OK; kein Kundenversand, angemeldete Echtprüfung durch externe Anmeldung weiterhin nicht verfügbar.
- [x] Leere Rechnungsauswahl korrigiert: vorhandene Kundenrechnungen vom 01.11. statt 15.11. bestätigt; standardmäßig alle Daten, ausdrückliche Rechnungsauswahl, optionaler Datumsfilter und Datum je Rechnung. Acht Tests und isolierter Browserablauf bestanden, Build OK; kein Kundenversand. Angemeldete Echtprüfung bleibt wegen externer Anmeldung offen.
- [x] Wiederkehrende Zahler: E-Mail-Button für markierte Kundenkonten, paginierte Rechnungsauswahl nach Datum, Empfängerprüfung, bestehender PDF-/Mailversand und Einzelstatus ergänzt; Dubletten/Entwürfe/Stornos/Platzhalter ausgeschlossen, unsichere Sendungen stoppen ohne Wiederholung. Sieben Tests und Build bestanden.
- [ ] Rechnungs-Sammelversand angemeldet prüfen — externe Supabase-Anmeldung automatisiert nicht verfügbar; Browser zeigt fehlerfrei die Anmeldung, keine Kunden-E-Mail versendet.
- [x] Anfragen ausschließlich Super Admin: gemeinsames Menü-/Direktzugriff-/Zuweisungsgate und direkte Datenrechte für Anfragen, Verlauf und Wiedervorlagen beschränkt; exakte aktive Super-Admin-Rolle statt vererbter Admin-Prüfung. 27 Regeltests und serverseitiger Rollenvergleich für bestehende Nutzer bestanden; persönliche Lead-RPCs und übrige Verkaufsrechte unverändert.
- [ ] Neue Anfragen-Sperre mit angemeldeten Admin-/Super-Admin-Konten in der Ansicht prüfen — externe Supabase-Anmeldung steht automatisiert nicht zur Verfügung.
- [x] Angebote: Ratenplan-/Mietkauf-Vorschau und lokal herunterladbare Demo-PDFs mit bestehender Vorlage ergänzt; keine Finanzbuchung, Dokumentarchivierung oder Vertragsfreigabe. Sechs Regeltests, Build und beide isolierten Browser-Downloads mit 11.000 € Kaufpreis / 2.000 € Anzahlung bestanden.
- [ ] Angebotsvorschauen mit echtem angemeldetem Angebot prüfen — externe Anmeldung steht automatisiert nicht zur Verfügung; Direktaufruf führt fehlerfrei zur Anmeldung.
- [ ] Gemeldeten Fehler auf /verkauf eindeutig zuordnen: aktuelle Aufrufe erfolgreich, Protokoll enthält PageHeader-Ref-Warnung; genauer sichtbarer Fehlertext/Screenshot fehlt. Shopify-Bestellzugang wurde vor Ausführung abgebrochen, kein Import.
- [x] Shopify-App-Zugangsdaten sicher gespeichert; serverseitiger Client-Credentials-Grant mit Ablauf-/Token-Erneuerung und geschütztem GraphQL-Verbindungstest bereitgestellt. Drei Tests bestanden; Prüfung in Onlineshops ergänzt, bestehende Hollywood-Secret-Aktionen unverändert.
- [x] Shopify-Import vorbereitet: paginierter Testlauf ohne Auftragserstellung, Zahl/Protokoll mit Download, ausdrückliche Freigabe nach vollständigem fehlerfreiem Test; service-only atomare Anlage mit Shopify-ID-Duplikatsperre, Kunden/Positionen/Preisen/Zahlung/Adressen und SHOPIFY-Kennzeichnung. Signierter Ereignisempfänger und Registrierung nach Freigabe bereitgestellt; lokale Änderungen werden nicht überschrieben. Neun Regeltests und Funktionsprüfung bestanden, keine neuen Sicherheitshinweise (501 vorbestehend). Shopify-Zugangsdaten unverändert.
- [x] Shopify-Live-Test und produktiven Import freigeben: geschützter Testaufruf ohne externe Nutzersitzung mit 401 abgewiesen. Unter Onlineshops „Bestellimport testen“ ausführen; erst danach Anzahl bestätigen und Produktivimport freigeben. Null Shopify-Aufträge angelegt, keine Webhooks registriert; echte Änderungen/Storno/Erstattung noch nicht Ende-zu-Ende geprüft.
- [x] Rechnungs-PDF INV-12275: konkreten Rechnungsabruf statt Ratenprofil in Rechnungen, Offenen Posten und gemeinsamer Vorschau korrigiert; zwei Regressionstests und Build OK. Versand verwendet denselben PDF-Abruf; keine Kundenmail versendet.
- [ ] Rechnungs-PDF-/Versandablauf angemeldet prüfen — externe Anmeldung nicht automatisiert verfügbar; geschützter Prüfruf verweigert Mandantenzugriff. Keine Rechte umgangen, keine Veröffentlichung erfolgt.
- [x] Notizerstellung: Auftragsformular vom Admin-Bearbeitungsrecht getrennt, interne Ticketnachrichten für alle aktiven Rollen geöffnet (kein Kundenversand/neue Zuweisung); bestehende Kunden-/Auftrags-/Ticket-INSERT-Freigaben einschließlich Read Only angepasst. Persönliche Leadnotizen erlauben bereits alle aktiven Benutzer an ihren zugänglichen Leads. Zehn Tests und Build OK; keine Sichtbarkeits-/Bearbeitungs-/Löschrechte erweitert, keine neue Sicherheitswarnung.
- [ ] Notizerstellung mit angemeldetem Mitarbeiter durch Speichern und erneutes Öffnen prüfen — externe Supabase-Anmeldung steht hier nicht zur Verfügung; unangemeldeter Direktaufruf führt fehlerfrei zur Anmeldung. Bestehende Angebots-Kurznotizen sind Bearbeitungen und unverändert.
- [x] Verkaufsberater statt Erfasser in Angebotsliste/Kacheln, Suche, Filtern, Auswertungen, CSV/PDF-Export und Angebotskalender verwenden. ANG-2026-04527: gespeicherter Berater Eitner statt Erfasser L. Scheidler; sechs Regressionstests und Build OK. Fehlende Berater bleiben nicht angegeben, Urheberschaft/Rechte unverändert. Angemeldete Sichtprüfung wegen externer Anmeldung nicht verfügbar; öffentliche Prüfung führt fehlerfrei zur Anmeldung.
- [x] Buchung AW-261106-MW1T gefunden: Ticketliste verglich Eingangskanal booking_portal fälschlich mit Zoho-Firma. Diesen automatischen Frontendfilter entfernt; vorhandene Zugriffsregeln und auswählbare Ticketfilter unverändert. Angemeldete Sichtprüfung wegen externer Anmeldung nicht verfügbar.
- [x] Externen ALIXSMART-Profilabrufer auf 60 Minuten umgestellt: bestehender Job 59 mit cron.alter_job auf „0 * * * *“ gesetzt; aktiven Stundenzeitplan per erneuter Datenbankabfrage bestätigt. Bestehender Aufruf, Zuordnungsprüfung und WhatsApp-Echtzeit unverändert; kein Abruf manuell gestartet.
- [ ] Auftrag 03.11.: ALIXSMART aktivieren und exakte Lead-/Gesprächszuordnung bestätigen — aktueller Quellstand 0dc8ed4f enthält Admin-Kontoverknüpfung unter Systemeinstellungen → Integrationen und „An AlixWork übergeben“ im Sales-Chat. Aktivierung/Bestätigung ausschließlich im ALIXSMART-Projekt; hier nur lesbarer Snapshot, keine ALIXSMART-MCP-Verbindung und keine externe Nutzersitzung. Keine Identitäten erfunden, keine Rechte umgangen, kein Import oder Kundenversand.
- [x] ALIXSMART-Quellstand für neuen Auftrag geprüft: Commit 5911a688 enthält alixwork-sales-bridge und alixwork-sales-dispatch; konkreten Aktivierungs-/CSV-Exportauftrag mit Quellfeldern ergänzt. Kein Nachweis produktiver Bereitstellung, keine privaten Gespräche gelesen oder übertragen.
- [x] ALIXSMART-API-Chatübersicht AlixWork-seitig angeschlossen: direkte paginierte API-Liste statt Leadimport; aktive Profil-/Rollen-/Firmenberechtigung vor und nach API-Aufruf, Mitarbeiter zusätzlich anhand bestehender geschützter Chatzuordnungen begrenzt. Alle Gesprächsstatus einschließlich geschlossen. 7 Edge- und 8 Frontendtests bestanden, Build OK; geschützter Direktaufruf führt ohne Laufzeitfehler zur Anmeldung.
- [ ] ALIXSMART live abnehmen und Gespräche öffnen — benötigte Firmen-/Mitarbeiterzuordnung in ALIXSMART noch unbestätigt, API-Aufruf hier ohne Nutzersitzung mit 401 abgewiesen. Quelle liefert bei list nur IDs/Status und verlangt für read weiterhin bestätigte Leadbindung; direkter Textchat ohne Leadimport und belastbare Ereignisaktualisierung warten auf erweiterten Quellvertrag und angemeldete Abnahme. Keine Import-/AlixWorld-Anbindung, kein Kundenversand.
- [x] Super-Admin-Benutzerauswahl: bestehende geschützte Benutzerliste vollständig paginiert, auch Benutzer ohne Leads und inaktive Benutzer, Filter „Alle Benutzer“ / „Nicht zugewiesen“ / einzelne Benutzer; Zuweisungsrechte unverändert. Angemeldete Prüfung wartet auf externen Zugang.
- [x] Super-Admin-WhatsApp-Ansicht: Gesprächsstatus getrennt vom Leadstatus, alle Status einschließlich geschlossen ohne Ausschluss, zusätzlich bestätigte WhatsApp-Zuordnungen unabhängig von der Leadquelle; 13 Tests und Build bestanden, Anmeldung ohne Laufzeitfehler. Fehlende Quellstatus bleiben „Nicht übermittelt“.
- [ ] Super-Admin-Sessions mit echten geschlossenen ALIXSMART-Gesprächen abnehmen — Quellverbindung und Übernahme bestehender Gespräche fehlen; externe Anmeldung verhindert automatisierte angemeldete Prüfung. 497 ältere Sicherheitshinweise unverändert, keine neuen durch diese Änderung.
- [x] Super-Admin-Zugang: Gesamtübersicht über alle zugänglichen Lead-/Chatverläufe und verknüpften Angebote unabhängig vom Mandantenfilter; gesperrte serverseitige Neuzuweisung an aktive Mitarbeiter desselben Mandanten samt Angeboten/offenen Wiedervorlagen ohne Änderung der Urheberschaft oder Finanzdaten. Zehn Tests bestanden, Build OK, nicht veröffentlicht.
- [ ] Super-Admin-Neuzuweisung angemeldet Ende-zu-Ende prüfen — externe Anmeldung verhindert automatisierten Zugriff; echte ALIXSMART-Verläufe warten weiterhin auf die Quellschnittstelle. Keine echten Mitarbeiterzuweisungen zu Testzwecken geändert.
- [x] ALIXWORK-Chatseite ergänzt: geschützter paginierter Verlauf aus bestehender Leadhistorie, signierter serverseitiger Adapter, Empfang eingehender/ausgehender Chatereignisse und Zustellmeldungen ohne neue Tabellen; 34 Frontend-/Regeltests, 12 Edge-Tests und zurückgerollte SQL-Zugriff-/Duplikatprüfungen bestanden. Adapter und Empfänger bereitgestellt, App nicht veröffentlicht.
- [ ] Vollständige ALIXSMART-Live-Verbindung — aktuelle Quelle bietet alixwork-sales-bridge und alixwork-sales-dispatch, deren produktive Bereitstellung/Datenbankgrundlagen, bestätigte direkte Zugriffszuordnung und erfolgreicher Ereigniseingang fehlen als Nachweis. ALIXSMART ist hier nur lesbar; dort docs/alixsmart-sales-bridge-implementation.md zur API-/Echtzeitaktivierung umsetzen, danach angemeldete Ende-zu-Ende-Abnahme. Kein CSV-Import und keine AlixWorld-Anbindung. Medien-/Vorlagenfunktionen bleiben unbestätigt; keine echte Nachricht versendet, keine zweite WhatsApp-Anbindung.
- [x] Eigenständiges Sales-Portal `/meine-leads` als unveröffentlichter Entwurf: vorhandene Anmeldung/OTP mit erlaubter Rückleitung, eigene Navigation, persönliche Leadakte/Angebotseditor und verknüpfte Vorgänge wiederverwendet; eigenes Manifest nur für aktive Nutzer mit genehmigtem registriertem Gerät, keine Offline-Kopien. Direktaufruf und Neuladen auf Desktop/Smartphone/Tablet führen fehlerfrei zur Anmeldung und behalten das Ziel; Rollen-/Navigations-/Geräteregeln getestet.
- [ ] Sales-Portal angemeldet abnehmen und nach Freigabe veröffentlichen — externe Anmeldung verhindert automatisierte OTP-, Mitarbeiter-/Admin- und Smartphone-Portal-Abnahme; vollständiger WhatsApp-Chat benötigt die bestätigte ALIXSMART-Schnittstelle. Kein Domain-/DNS-Wechsel, keine Veröffentlichung erfolgt.
- [x] Meine Leads + bestehendes ALIXSMART WhatsApp Sales: beide Quellprojekte lesend geprüft, Rollen geklärt (nur Admin/Super Admin fremde Leads), Integrationsplan erstellt; keine Produktivänderung.
- [x] Meine Leads: persönliche Übersicht/Detailseite, Filter, Kennzahlen, Kontaktversuche, Status, Wiedervorlagen, Dokumente und Originalanfrage mit geschützten RPCs erstellt; Angebotsübergabe und serverseitige Zuordnung ergänzt, 35 Tests bestanden. Nicht angemeldeter Zugriff führt ohne Laufzeitfehler zur Anmeldung; keine Veröffentlichung.
- [ ] Bestehende 93 Leads für Mitarbeiter nutzbar machen — alle 93 ohne bestätigten Mandanten; Administrator muss eindeutige Zuordnung in der Leadakte bestätigen. Keine pauschale Umschreibung vorgenommen.
- [ ] Meine Leads: echte Zwei-Mitarbeiter-Abnahme inklusive Angebotsanlage, Dokumenten und Neuzuweisung — externe Anmeldung verhindert automatisierten Zugriff; serverseitige Prüfungen und synthetische Tests ersetzen diese Abnahme nicht.
- [ ] ALIXSMART WhatsApp Sales live einbetten — autorisierter Lese-/Versand-/Ereignisvertrag im separaten Projekt und geschützter Zwei-Mitarbeiter-Test noch erforderlich; Vertrag unter docs/alixsmart-leads-bridge-contract.md dokumentiert, Anzeige „Nicht verbunden“, keine zweite WhatsApp-Anbindung.
- [x] WhatsApp-Auto-Leads ALIXWORK-seitig: Admin-only Eingang und Zuweisung, service-only atomare Zuordnung, Event-/Nachrichten-Duplikatsperre, Katalogerkennung, Priorität, interne Nachrichten und stündliche Fälligkeitshinweise ergänzt. 6 Deno-Tests, 35 bestehende Tests und synthetische SQL-Prüfung mit vollständigem Rollback bestanden; Build OK, Anmeldung ohne Laufzeitfehler erreicht; bestehenden Inbound-Empfänger deployed, App nicht veröffentlicht.
- [ ] WhatsApp-Auto-Leads produktiv verbinden und prüfen — ALIXSMART muss bestätigte sales.whatsapp.inbound-Ereignisse gemäß docs/alixsmart-leads-bridge-contract.md senden; vollständiger Chat/Medien/Versand benötigen bestätigte Quellschnittstelle. Echte Zwei-Mitarbeiter-Abnahme wegen externer Anmeldung nicht möglich. Telefonnummer-only-Konflikte bleiben in Adminprüfung ohne automatische Kunden-/Leadverknüpfung.
- [x] Anfragen ausschließlich für Admin/Super Admin: Menü und Schnellsuche, direkte Seitenzugriffe, Zuweisungsfenster und bestehende Daten-Leserechte beschränkt; 26 Rollen-/Zugriffstests bestanden. Angebote/Aufträge unverändert.
- [ ] Anfragen-Rollensperre mit echten angemeldeten Konten prüfen — externe Anmeldung verhindert automatisierten Mitarbeiterzugriff; keine Benutzerrollen zu Testzwecken geändert.
- [x] Elf weiterhin fällige, nachweisbar blockierte Mahnungen vom 30.10. erneut als Zahlungserinnerungen ohne Inkassodrohung gesendet, CC k.trinh@alix-operation.de; alle elf beim Anbieter delivered, Mailcenter und Versandprotokoll geprüft. Zwei nicht überfällige Forderungen (01.11.2026 / 16.06.2028) ausgeschlossen, Forderungen/Mahnstufen unverändert.
- [x] Weitere Oktober-Ticketbewertungen: 45 eindeutige Kunden mit gültigen unbeantworteten Links und bestätigter Provider-Sperre einmal erneut angeschrieben, Archiv-BCC rde@alix-lasers.com; alle 45 delivered und im Mailcenter gespeichert. Mehrere Tickets je Kunde nicht mehrfach angeschrieben; mas@alix-lasers.com wegen bestehender Empfängersperre ausgeschlossen.
- [x] Verfügbare Anbieter-Historie bis zum Ende paginiert: ältester Eintrag 03.10.2026; mindestens 949 unterdrückte AlixWork-Oktober-Nachrichten inklusive separater Kopien belegt, vor 03.10. keine Provider-Nachweise verfügbar. Auch die Trustpilot-Kampagne vom 13.10. war betroffen, frühere Annahme ist kein Zustellnachweis.
- [ ] Weitere Oktober-Wiederholungen: historische Mahnungen/Gerätesperrungen benötigen aktuelle Forderungs- und Sperrprüfung; Vertrags-/Rechnungsversand benötigt Originalanhänge und aktuelle Dokumentgültigkeit; Mediapaket-Rückfragen benötigen aktuellen Bearbeitungsstand, Trustpilot-Einladungen Abgleich bereits ausgelöster Einladungen. Diese Nachrichten nicht blind erneut senden; kein automatischer Job läuft. Geschützter interner Versandzugriff steht automatisiert wegen externer Anmeldung nicht zur Verfügung.
- [x] Phase 9A: ausschließlich lesender Backup-/Hetzner-Audit, 31-Bucket-Matrix und vier Berichte erstellt; Zielprefixe und Konfigurationsmetadaten gelesen, keine Jobs, Wiederherstellung, Originaldownloads, Migration oder Veröffentlichung. ALIX-GLOBAL-Importsperre bleibt bestehen.
- [x] Phase 9B: sieben Architekturberichte, 942 Tabellen einzeln plus weitere DB-Objektklassen, alle 31 Buckets, isolierter Control-Center-Prototyp und 21 bestandene synthetische Tests; sechs Ansichten und kleine Bildschirmansicht ohne Netzwerk geprüft. Keine Produktivänderung, Jobs, Originaldateien oder Wiederherstellung.
- [ ] Backup 2.0 weiter umsetzen — wartet auf ausdrückliche neue Freigabe, genehmigtes isoliertes Ziel/Testbudget, Provider-/PITR-Nachweise und fachliche RPO/RTO-/Retentionentscheidung; bestehende Sicherungen bleiben unverändert.
- [ ] Backup-Nachweise: vollständige Zielinventur, Inhaltsintegrität, Provider-PITR/IAM und Wiederherstellung offen — benötigen kontrollierte Ziel-/Provider-Nachweise und für Inhaltstests/Restore ausdrückliche neue Freigabe; Phase 9B ist ausschließlich Planung und isolierte Entwicklung.
- [x] Geräteeditor: Webseiten-Kästchen unter dem Menü, Speichern ohne Versand, Freigabe nur an ausgewählte Webseiten; eigene Webseiten nutzen dieselbe vorgemerkte Auswahl.
- [x] Product Hub: Spalten „Deaktiviert auf“ (rot) und daneben „Aktiviert auf“ (grün) direkt nach Kategorie mit vorhandenen Webseitenkennungen und Geräte-Aktivstatus ergänzt; keine Webseitenfreigaben geändert.
- [x] Product Hub: „Abgleich All“ mit Bestätigung, vollständigem Laden aller Geräte, aktiven Webseiten, bestätigten COM-Zuordnungen, Fortschritt und ehrlichen Einzelergebnissen ergänzt; drei Tests bestanden.
- [ ] Product Hub: Sammelfreigabe angemeldet mit echten Geräten prüfen — externe Anmeldung verhindert automatisierten Mitarbeiterzugriff; kein echter Sammelversand ausgeführt. Andere Webseiten bestätigen ihren Abruf bisher nicht zurück.
- [x] Auswahlkästchen, Gesamtauswahl und bestehenden Einzel-E-Mail-Sammelversand in Haupt-/Geliefert-Liste, Schweiz, Prio, Klärung, Bestellung möglich, ungeplanten Auslieferungen, mobiler Auftragsliste und beiden Kundenakten-Auftragsansichten ergänzt; 11 Tests bestanden, Anzeige fehlerfrei.
- [x] Aufträge AT: markierte Aufträge einzeln per frei formulierter E-Mail mit Anhängen, Vorschau und Versandstatus anschreiben; Nachrichten und Anhänge vor Versand in bestehender Kundenakte speichern; 13 Tests bestanden.
- [ ] Auftrags-Sammelversand mit echten Kundendaten prüfen — externe Anmeldung verhindert automatisierten End-to-End-Test; keine Kunden-E-Mails zur Prüfung versendet.
- [x] Auftrags-Sammelversand: service@alix-lasers.com als echten Absender ergänzt, 15 Tests bestanden und Versandfunktion bereitgestellt.
- [ ] Versand über alix-lasers.com aktivieren — DNS-Einträge müssen beim Domainanbieter ergänzt und von Resend verifiziert werden; Anleitung als Download bereitgestellt, kein Test an Kunden versendet.
- [x] Alix-Sign-Festschreibung und vorhandenen Rechnungs-/Versandablauf prüfen.
- [x] Automatische Anzahlungsrechnung nach zwei Stunden ohne Duplikate einrichten: PDF, Ablage, Kunde + CC Buchhaltung.
- [ ] Echten Ablauf mit einem neuen Alix-Sign-Auftrag beobachten — wartet auf eine echte Unterschrift, damit keine Testrechnung an einen Kunden geht.
- [x] Anzahl Zoho-DE-Rechnungen vom 15.10.2026 ermitteln und beantworten: 176, direkt in Zoho gelesen.
- [x] Provisionsregel „new“ mit zwei getrennten Netto-Tranchen gespeichert, Berechnung und Prüfung vor Freigabe/Auszahlung aktiviert; drei Regeltests bestanden.
- [ ] Provisionsregel „new“ im angemeldeten Ablauf prüfen — externe Supabase-Anmeldung steht für automatisierte Prüfungen nicht zur Verfügung; Mitarbeiterzuordnungen bleiben unverändert.
- [x] Kundennamen in Provisionslisten und Abrechnungen durchsuchbar gemacht; drei Suchtests bestanden, Prüfung mit echten Daten in angemeldeter Ansicht bleibt wegen externer Anmeldung unverifiziert.
- [x] „Angebot bearbeiten“ in Kundenakte → Alle Vorgänge → Angebote ergänzt und mit dem bestehenden Angebotseditor verknüpft.
- [x] Bilder in Mediapaket und AlixDocs einzeln als Download oder gesammelt als ZIP angeboten; drei Tests und Browser-Downloads mit Testbildern bestanden.
- [ ] Bild-Downloads mit echten Auftragsdaten prüfen — externe Anmeldung verhindert den automatisierten Zugriff auf die angemeldete Auftragsansicht.
- [x] OPERATION → Mediapaket ergänzt; bestehende geschützte Übersicht mit Status-Auswahl/Zählern und vollständigem Laden statt 500er-Limit, zwei Tests bestanden.
- [ ] Mediapaket-Übersicht mit echten Daten prüfen — externe Anmeldung verhindert automatisierten Zugriff auf die angemeldete Ansicht.
- [x] Mediapaket-Ladefehler durch nicht vorhandene Namensfelder korrigiert; Übersicht, Analytics und Administration verwenden die bestehenden Kunden- und Mitarbeiternamen.
- [x] Branding-PDF-Download ergänzt; vollständige Beispieltexte und Umlaute über zwei Seiten visuell ohne Abschneiden geprüft, drei Download-Tests bestanden.
- [ ] Branding-PDF mit echten Auftragsdaten herunterladen — externe Anmeldung verhindert die automatisierte Prüfung der angemeldeten Ansicht.
- [x] Anzahlungsversand AB-2026-04568 untersucht: gespeicherte Adresse mit „İ“ wird vom echten Versandvalidator abgelehnt; verständliche Fehlermeldung ergänzt, keine Kundenadresse geändert und keine E-Mail erneut versendet.
- [ ] Versand der vorhandenen Anzahlungsrechnung AB-2026-04568 prüfen — korrekte Kundenadresse muss bestätigt werden; externe Anmeldung verhindert angemeldeten End-to-End-Test.
- [x] Auftrags-Sammelversand: Abfrage der nicht vorhandenen user_roles.role-Spalte entfernt; bestehende is_admin/has_role-Prüfung bleibt maßgeblich. 19 Tests bestanden, send-mail bereitgestellt; keine Kunden-E-Mail versendet.
- [ ] Korrigierten Auftragsversand angemeldet prüfen — externe Anmeldung steht automatisiert nicht zur Verfügung; direkter Prü Aufruf wurde mit 401 abgewiesen.
- [x] Hollywood Secret: bestehende Auftragsprozesse und Shop-Vertrag geprüft; Plan für Alix Deutschland freigegeben, isolierte Testablage ohne neue Tabellen eingerichtet.
- [x] Hollywood Secret: shopbezogene Schnittstelle bereitgestellt, Onlineshop-Verwaltung und Dokumentationsdownload ergänzt; zehn Tests einschließlich echter isolierter Auftragserstellung, Parallelität, Duplikatsperre, Kundenkennung, Rückabwicklung und Anfragebegrenzung bestanden. Produktiv gesperrt, keine echten Shop-Aufträge angelegt.
- [ ] Hollywood Secret: externen Shop-Adapter und gemeinsamen Testzugang im separaten Shop-Projekt anschließen — das andere Projekt ist hier nur lesbar; Anleitung unter Einstellungen → Schnittstellen → Onlineshops verfügbar.
- [ ] Hollywood Secret: Administrationsansicht angemeldet prüfen — externe Anmeldung verhindert automatisierten Mitarbeiterzugriff; unangemeldeter Zugriff wird gesperrt.
- [ ] Hollywood Secret: Produktivfreigabe — wartet auf bestätigte Artikel-/Steuer-/Versandzuordnungen, separaten Produktivzugang, Shop-Ende-zu-Ende-Nachweis und ausdrückliche Zustimmung.
- [x] Hollywood Secret: gesicherten Artikelimport über den Shopzugang ergänzt; 13 Tests inklusive HTTP-Import, paralleler Wiederholung und atomarer Konfliktsperre bestanden. Keine echten Katalogartikel erstellt; bestehende Artikel, Preise und Freigaben unverändert.
- [ ] Hollywood Secret: Artikelimport im separaten Shop-Adapter anschließen — anderes Projekt hier nur lesbar; aktualisierte Anleitung unter Onlineshops verfügbar, Produktivbetrieb bleibt gesperrt.
- [x] Hollywood Secret: Zustimmung vom 25.10.2026 umgesetzt — echte Artikelentwürfe separat freigegeben; Produktivschlüssel mit HTTP-Rückweisung von Bestellungen/Preisfeldern geprüft, 14 Tests bestanden. Bestehende Artikel unverändert, 0 echte Artikel bisher übertragen.
- [ ] Hollywood Secret: echte Artikel übertragen — benötigt Aufruf aus Shop-Projekt oder CSV-Export mit external_article_id, sku, name; private Shop-Datenbank hier nicht zugänglich. Bestellungen warten weiterhin auf Preise/Steuern/Versand und Shop-Ende-zu-Ende-Nachweis.
- [x] WhatsApp Sales als Gesprächsliste mit Kontaktkennzeichnung, Statusreitern, Zeit und Zuweisung statt UUID-Tabelle gestaltet; bestehende API und Rechte unverändert. Namen/Vorschauen fehlen im strikten Quellvertrag, daher ausdrücklich als nicht übermittelt gekennzeichnet.
- [ ] Gewünschte Kundennamen und Nachrichtenvorschauen anzeigen — ALIXSMART muss diese im autorisierten Listenvertrag bereitstellen; kein Import, keine erfundenen Vorschautexte. Angemeldete Ansichtsprüfung wegen externer Anmeldung offen.

- [x] Zeitüberschreitung in Meine Leads: Kennzahlenabfrage mit unveränderten Zugriffskontrollen materialisiert und Auftragsverknüpfungen indexiert; gemessene Abfrage von 8,84 Sekunden auf 37 Millisekunden reduziert. Liste lädt unabhängig von Kennzahlenfehlern; angemeldete Abnahme wegen externer Anmeldung nicht verfügbar.
- [x] Mitarbeiterzuweisung in der Leadakte: alle 17 geschützten Benutzer anzeigen, acht vorhandene Mandantenfreigaben auswählbar; inaktive/nicht freigegebene Benutzer sichtbar deaktiviert. Keine Benutzer-/Mandantenrechte verändert.

- [x] Auf ausdrücklichen Auftrag alle 17 bestehenden Mitarbeiter für alle sieben bestehenden Mandanten freigegeben; fehlende Mitgliedschaften idempotent ergänzt, bestehende Rollen/Kontosperren unverändert. Vollständigkeit serverseitig geprüft.
- [x] Auftragsliste: große 500er-Lese-/Detailblöcke durch sequentielle 50–100er-Seiten mit sofortiger Anzeige ersetzt; keine doppelte Detailabfrage, Sortieren ohne erneutes Laden, kleinere Wiederholung nur bei Zeitüberschreitung. Vollständige Historie und Rechte unverändert; elf Tests bestanden, Build OK.
- [ ] Auftragsliste angemeldet auf tatsächliche Ladezeit prüfen — externe Anmeldung steht automatisiert nicht zur Verfügung; Direktaufruf zeigt Anmeldung ohne Laufzeitfehler. Noch nicht veröffentlicht.
- [x] Such-Zeitüberschreitungen behoben: Rechte-/Mandantenprüfungen laufen einmal pro Abfrage statt pro Zeile (alle mandantengetrennten Bereiche). Mit Sanaes Rechten gemessen: Kundensuche 40 s → 0,04 s, Angebotssuche 4 s → 0,1 s, sichtbare Datensätze unverändert.
- [x] Fehlende Shopify-Bestellung #2359181036235918 automatisch nachgeholt; 15-Minuten-Abgleich als Absicherung gegen verpasste Shopify-Meldungen eingerichtet.
- [ ] Shopify-Meldungen kommen trotz eingerichteter Zustellung nicht an: in Shopify unter App → Zugriff auf geschützte Kundendaten prüfen (wartet auf Nutzer).
- [x] Neue Shopify-Aufträge sofort vollständig fakturieren und mit PDF an die Bestell-E-Mail senden; atomare Rechnungssperre, archivierter Versand und keine Wiederholung unklarer Sendungen. 17 Regeltests, zurückgerollte echte Rechnungs-/Parallelitätstests und lesender Shopify-Test (59,90 €) bestanden; Vorlagenabruf erfolgreich, Funktionen bereitgestellt. Keine Altaufträge fakturiert, kein Testversand an Kunden.
- [ ] Automatischen Rechnungsversand mit dem nächsten echten Shopify-Neuauftrag bis zur Zustellbestätigung beobachten — wartet auf neuen Auftrag; 501 vorbestehende Sicherheitshinweise unverändert.
- [x] Zweite Anzahlungsrate AB-2026-04691: Betrags-Duplikatsperre reproduziert und für eindeutig nummerierte Raten korrigiert; 5.000 + 5.000 = 10.000 serverseitig getestet und vollständig zurückgenommen, Doppelnummer und Überschreitung gesperrt. Bestehende Rechnungen/Zahlungen/Rechte unverändert.
- [ ] Zweite Anzahlungsrate angemeldet speichern und Versand abnehmen — externe Supabase stellt hier keine Nutzersitzung bereit; kein Kundenversand zu Testzwecken.
- [x] Release Control v1.1: isoliertes lokales Restore-Werkzeug, Manifest-Vorprüfung und Einrichtungsanleitung vorbereitet; Arbeitsspeicherprüfung kein endgültiger Nachweis.
- [x] Release Control v1.1: Kommunikations-/Apex-Schaltflächen je DE/COM, Vorschau ohne Übernahme und serverseitige frische kanalbezogene Nachweismatrix; keine Aktivierung. 266 UI-, 93 Server-, fünf Isolations- und zurückgerollte DB-/Rollenprüfungen bestanden.
- [x] Release Control v1.1: 493 bestehende Hinweise vorläufig einzeln klassifiziert, zusätzliche 213 Scannerbefunde ausgewertet, Sicherheits-/Abschlussbericht erstellt; bestätigte Product-Hub-Risiken blockieren, keine alten Richtlinien geändert.
- [ ] Release Control v1.1: echten isolierten Restore abnehmen — Administrator bestätigt fehlendes ALIXWORK RESTORE TEST; authentifizierter historischer Schema-Snapshot, echte Dateiprüfsummen und getrennte lesende API fehlen.
- [ ] Release Control v1.1: signierte Apex-/Notstopp-/Änderungsnachweise der Webseiten — unveränderter Testvertrag liefert diese Informationen nicht; vertrauenswürdiger Empfängernachweis benötigt gesonderte Freigabe.
- [ ] Release Control v1.1: bestätigte Import-/Super-Admin-Risiken korrigieren und vollständige Sicherheitsabnahme — ausdrückliche Freigabe für bestehende Sicherheitskorrekturen erforderlich; aktuelle Sichtung bleibt rein lesend.
- [ ] Release Control v1.1: neue Aktionen angemeldet Ende-zu-Ende abnehmen — externe Supabase stellt hier keine Mitarbeiter-Sitzung bereit; UI nur isoliert geprüft, echter unangemeldeter Zugriff mit 401 gesperrt.
- [x] Release Control v1.1: fehlende Einbindung im Webseiten-Tab von PRODUCT HUB 2.0 ergänzt; dieselbe geschützte Übersicht wie in der bisherigen Ansicht. 17 betroffene Tests und isolierte Desktop-/Mobilprüfung bestanden; echter angemeldeter Zugriff nicht verfügbar, noch nicht veröffentlicht. Keine Produkt- oder Freigabeänderung.
- [x] Ausgewählte Sicherheitsbefunde: sechs Nachrichten-/Medien-/Meetingzugriffslücken korrigiert, fünf Server- und 266 Frontendtests bestanden, drei Funktionen bereitgestellt und ungültige Token mit 401 zurückgewiesen; nur diese sechs Befunde als behoben gemeldet.
- [x] Freigegebene Sicherheitsfortsetzung: 19 weitere ausgewählte Befunde an zwölf automatischen/Provider-Eingängen korrigiert und bereitgestellt; vorhandene Zeitplan-Zugangsdaten ohne Terminänderung, acht Servertests, zwölf echte 401-Abweisungen und positiver geschützter Live-Test ohne Versand. Insgesamt 25/213 korrigiert; andere Scannerbefunde unverändert.
- [ ] Verbleibende 188 ausgewählte Sicherheitsbefunde — nicht behoben, Einzelanalyse und weitere Korrekturen erforderlich; Freigabe automatischer Aufrufer liegt vor. Für 3CX/Meta fehlen bestätigte Provider-Geheimnisse; echte manuelle Mitarbeiter-/Providerabnahme mangels Sitzung und Testzustellung offen. Details: docs/security-selected-2026-11-28.md und docs/security-selected-open-2026-11-28.csv.
- [x] SECURITY CONTROL CENTER v1.0: bestehende Systemsicherheit um geschützte Übersicht, vollständiges priorisiertes Quellinventar 188/493 + 25 behoben, Downloadberichte, kontrollierte revisionsgebundene Einzel-/Komponentenfreigaben ohne Ausführung und Release-Control-Verknüpfung ergänzt; 17 Server-/17 Frontendtests, zwölf echte 401-Abweisungen, isolierte Desktop-/Mobil-/Freigabe-Readback-Prüfung bestanden. Client-proof-Injektion live durch vorhandene RPC-/Log-Sperren abgewiesen, hohe/kritische Nachweise gesperrt. Berichtsfunktion bereitgestellt; UI noch nicht veröffentlicht. Geräte/Schlüssel/Zeitpläne/Notstopp unverändert.

- [x] FINAL AUDIT Veröffentlichung auf ausdrücklichen Auftrag angefordert (28.11.2026 04:23 UTC), vom Nutzer bestätigt: nur veröffentlichen, keine Korrekturpakete ausführen. Erwartete URL https://alix-pro-hub.lovable.app; Bereitstellung und echte angemeldete Bedienbarkeit nicht bestätigt. Gate meldet 266 offene kritische Scannerbefunde; keine Findings geschlossen oder ignoriert.
- [x] Auftragsänderung nach Rechnungsversand: dauerhafter serverseitiger Schutz für Aufträge und Positionen; aktive Admin/Super Admin bleiben berechtigt, Notizerstellung unverändert. 171 vorhandene Aufträge aus bestätigten Versandbelegen geschützt; zurückgenommene authenticated-SQL-Tests für Entwurf/Fehlversuch, Anzahlungs-/sonstige Rechnung, beide Adminrollen, Fachrolle, Positionsänderung/-verschiebung und Notizen bestanden. Einzel-/Sammelversand mit Rechnungskennung ergänzt; Versanddienst protokolliert erfolgreiche Rechnungszustellung ohne Wiederholung.
- [ ] Auftragsänderungsschutz angemeldet in der App prüfen — externe Supabase stellt hier keine Nutzersitzung bereit; SQL-Rollenprüfungen ersetzen keinen echten angemeldeten Browserablauf.
- [ ] Altes gespeichertes Feld für überfällige Beträge entfernen — erst nach einem echten Mahnlauf mit Anmeldung und bestätigten Beträgen (Nutzerentscheid 10.12.2026).

- [x] Kundenverknüpfung bei 92 freigegebenen Rechnungen ohne Kunde einmalig nachgetragen (10.12.2026): Rechnungsschutz nur für diesen Vorgang ausgesetzt und wieder aktiv, je Rechnung vorher/nachher/wann/durch wen protokolliert; Betrag, Datum, Nummer unverändert. Keine dauerhafte Ausnahme.
- [ ] 26 Rechnungen Mersel Kosmetik (21) und S|P Beauty / Fabiano (5): Verknüpfung und „Abgegeben an Inkasso / Coface“ im selben Durchgang — wartet auf das Abgabedatum aus der Übergabeliste des Nutzers.
- [ ] 12 freigegebene Rechnungen tragen bereits eine Zoho-Kundennummer, zu der es keinen Kunden gibt (Beauty Corner/Parpala 4, Hosseini 4, Hena Fertoova 3, Dr. Janša 1): nicht überschrieben — wartet auf Entscheidung des Nutzers (fehlenden Zoho-Kunden übernehmen oder Nummer ersetzen).
- [ ] Aslan Altinisik (INV-3769) und Rim Joma (GEB-2026-0064, INV-12705): nicht zuordnen — Nutzer klärt Neuanlage oder Storno.
- [ ] Dublette EmiCosmetics / Emi Cosmetics (gleiche E-Mail, Telefon, Adresse; dazu ein leerer dritter Datensatz) — Zusammenführung wartet auf Auftrag des Nutzers.
## Auswahl und Export in Meine Leads (10.12.2026)
- [x] Links einzelne oder alle gefilterten Zeilen markieren; Auswahl drucken und als CSV/PDF herunterladen.
- [x] Drei Auswahl-/CSV-Regeltests sowie isolierte Browserprüfung für Einzelauswahl, Gesamtauswahl, CSV/PDF-Dateien, Druckaufruf und mobile Breite bestanden; PDF visuell ohne abgeschnittene Texte oder Überlappungen geprüft.
- [ ] Meine Leads mit echten Daten angemeldet prüfen — externe Supabase stellt hier keine Mitarbeiter-Sitzung bereit.

## Mandant Alix Austria sperren (11.12.2026)
- [x] Austria für neue Aufträge, Angebote, Rechnungen, wiederkehrende Rechnungen, Verträge und Gutschriften serverseitig gesperrt; sieben zurückgenommene Sperrtests, Bestand lesbar und abgleichbar. Keine Daten umgestellt, keine deutschen Firmendaten auf Austria übertragen.
- [x] Mandant wird im Rechnungsfenster, in der Sofort-Rechnung, im Angebotseditor und in der Anzahlungsrechnung sichtbar angezeigt und muss bestätigt werden; Vorbelegung 20 % entfernt. Isolierte Browserprüfung des Rechnungsfensters bestanden.
- [x] Auswertung Austria-Kunden und offene Aufträge als Excel erstellt (130 Kunden, 25 offene Aufträge, 163 offene Angebote).
- [ ] Übernahme der offenen Austria-Aufträge durch die Alix Lasers GmbH — wartet auf Auftrag des Nutzers; nichts automatisch umgestellt.
- [ ] Umgang mit den vier in AlixWork unter Austria erstellten Rechnungen (drei Anzahlungsrechnungen, RE-2026-04754-AT) — wartet auf Entscheidung des Nutzers.
- [ ] USt-IdNr., Steuernummer, Bankverbindung und Geschäftsführungsangabe in Altvorlagen — ungeprüfte Werte stehen weiterhin in bestehenden Vorlagen; Bereinigung wartet auf bestätigte Angaben.
- [ ] Mandantenbestätigung und Sperre angemeldet in der App abnehmen — externe Anmeldung steht hier nicht zur Verfügung.

## Download markierter Angebote (11.12.2026)
- [x] Markierte Angebote als CSV/PDF herunterladen: zusätzlich Telefon, E-Mail, Anzahl Positionen, NISV enthalten, Preis (brutto) und enthaltene MwSt.; vier Regeltests bestanden.
- [ ] Download in der Angebotsliste angemeldet prüfen — hier steht keine Mitarbeiter-Anmeldung zur Verfügung.

## ALIX Commerce – Freigabeprüfung im Produkt Hub (14.12.2026, nur Entwurf)
- [x] Lesende Ansicht `/product-hub/commerce` (nur Super Admin) mit Kennzahlen, Filtern, Seitenwechsel und Links zu Produkt, Preisen und Compliance; keine Freigabe- oder Schreibaktion, keine Datenänderung.
- [ ] Ansicht angemeldet mit echten Daten abnehmen — hier steht keine Mitarbeiter-Anmeldung zur Verfügung.
- [ ] Entwurf übernehmen/veröffentlichen — nur auf ausdrücklichen Auftrag.
- [x] Einzelentscheidung je Produkt im Entwurf: Prüfdialog „Freigabe prüfen“ und getrennte Aktion „Shop sperren“ mit Bestätigungsschalter, Prüfung des zweiten Faktors und frischem Nachladen; nur mit Beispieldaten getestet, kein echter Schreibaufruf.
- [ ] Erste echte Einzelfreigabe/-sperre angemeldet mit Authenticator abnehmen — derzeit ist kein Produkt freigabebereit, und hier steht keine Mitarbeiter-Anmeldung zur Verfügung.
- [x] Phase 1 Produktkatalog: interne Warengruppen-Vorschau (Haupt-/Untergruppe, Trefferzahlen, Vorschlagskennzeichen) und Prüffilter fehlende/doppelte Artikelnummer inkl. Varianten und Namensgleichheit; nur Anzeige, nichts gespeichert.
- [ ] Warengruppen-Vorschläge fachlich bestätigen (27 Vorschläge, davon 1 „Zu prüfen“); Speicherung der Shopgruppen erst nach Freigabe und nur im Hauptprojekt.

## Sonderpreis für Webseiten (14.12.2026)
- [x] Optionales Sonderpreisfeld je Land im Geräteeditor; interne UVP und VK-Regeln bleiben unverändert.
- [x] Acht Preisregressionen und isolierter Browserablauf (Eingabe, Entfernen, Ländertrennung) bestanden; product-hub-api bereitgestellt, UVP wird bei Sonderpreis nicht ausgeliefert.
- [ ] Tatsächliche Webseitenanzeige wartet auf Übernahme von display_price/price_label im externen Webseitenprojekt; angemeldete Speicherung hier mangels Mitarbeiter-Sitzung nicht geprüft. Keine echten Preise geändert.

## Kategorien aus dem Product Hub (14.12.2026)
- [x] 50 Kategorien aus Product-Hub-Kategorien und -Produktgruppen in der Artikel-Kategorienliste angelegt (Arbeitsvermerke und fremde Pfade mit „>“ ausgelassen); Artikel per gleicher Artikelnummer/gleichem Namen und Geräteartikel per Gerätename zugeordnet, Austria-Artikel unberührt.
- [ ] Product-Hub-Einträge ohne passenden Artikel (v. a. Farmona Beauty, Apis Professional, 15 veröffentlichte Geräte) — Zuordnung erst möglich, wenn es dafür Artikel gibt oder der Nutzer den passenden Artikel nennt.

## Veröffentlichen ist die Freigabe (16.12.2026)
- [x] Beide Editor-Veröffentlichungsaktionen setzen Masterstatus, gewählte Webseitenaktivierung und Kanal-Freigabe ohne zusätzliche redaktionelle Bestätigung; doppelte automatische Sendung ausgeschlossen. Einzelaktivierung in Geräte-/Webseitenliste ohne zweite Bestätigung, Sammelaktionen behalten Umfangsprüfung.
- [x] 33 Regressionen für Editor-, Rechte-, Einzel-, Sammel- und Domainwege bestanden; Ergebnis unterscheidet erteilte Freigabe von unbestätigtem Empfang. Commerce bleibt außerhalb jeder Webseitenfreigabe. Quellcode-Abgleich: docs/producthub-ein-klick-freigabe-2026-12-16.md.
- [ ] Beauty-Listen-/Detailfilter im separaten Projekt Alix Beauty New entfernen — dort nur lesbarer Zugriff; aktueller Snapshot filtert weiterhin Laser/Haarentfernung/Namen, obwohl die direkte prepareRelease-Gruppenprüfung entfernt ist. Keine Änderung an Produktgruppe oder externen Webseiten vorgenommen.
- [ ] Echter angemeldeter Cellnova-Veröffentlichungsablauf — keine Mitarbeiter-Sitzung für das externe Supabase verfügbar; laufende Vorschau zeigt Anmeldung. Keine Geräte für Tests freigegeben, App nicht veröffentlicht.

## ALIX Product Cloud (22.12.2026)
- [x] Plan freigegeben; Stufe 1 erledigt: Positivliste öffentlicher Felder mit 7 Prüfungen, Snapshot-Vertrag v1, Medieninventur (docs/product-cloud). Keine Datenbankänderung, keine Bereitstellung.
- [x] Entscheidungen 22.12.2026: eigene Medienadresse ja, Verkaufsgrenzen und Aktionsname nie öffentlich (laufende Schnittstelle korrigiert), Schwelle 20 % / 5 Geräte.
- [x] Medienspeicher: Cloudflare R2 `alix-product-cloud`, Adresse media.alix-lasers.com verbunden.
- [x] R2-Zugangsschlüssel (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) hinterlegt.
- [x] Shadow-Sync vorbereitet: Snapshot-Regeln und Speicherzugriff nur unter shadow/ (17 Prüfungen), nichts bereitgestellt oder geschrieben.
- [x] product-hub-api bereitgestellt (Verkaufsgrenzen/Aktionsname entfernt), Ausgabe für DE/COM/Dubai/Beauty geprüft.
- [ ] 10 tote Datenblatt-Verweise und 1 defektes Galeriebild (Alix Carbon Peeling) bereinigen — wartet auf Auftrag.
- [x] Stufe 2 freigegeben (22.12.2026); erster Shadow-Sync-Lauf: 25 Stände, 487 von 562 Bildern, nur unter shadow/ (docs/product-cloud/snapshot-vertrag-v1.md, Abschnitt 9).
- [x] product-cloud-shadow bereitgestellt; Serverlauf abgeschlossen (HTTP 200): 561 von 562 Bildern verfügbar, alle 74 privaten Bilder nachgeholt; 25 Stände mit Laufnummer 2 unabhängig über die Medienadresse auf Hash, Vollständigkeit und verbotene Felder geprüft.
- [x] Ein vollständiger Schattenabgleich alle fünf Minuten eingerichtet (288/Tag, inklusive Nacht; Job 185). Vorhandener Vault-Zugang, keine neuen Schlüssel; automatische Entfernung nach dem 30.12.2026, 01:30 UTC. Keine produktiven Geräte-/Kundenänderungen.
- [x] Beobachtung vom Nutzer verkürzt (22.12.2026); Slug-Vergleich gegen die Schnittstelle ohne Abweichung.
- [x] Redaktionsnotizen aus der Live-Schnittstelle entfernt (Nutzerentscheid).
- [ ] Cloudflare- und UptimeRobot-Verbindung sind vom Projekt gelöst (im Arbeitsbereich weiter vorhanden; Überwachung läuft unverändert bei UptimeRobot).

## Product Cloud: Folgeschritte (22.12.2026, Nutzerentscheid 01:42 UTC)
- [x] Redaktionsnotizen (`smart_ki.notes`) und Importherkunft (`source_hash`, `source_project`) werden in `product-hub-api` aus den freien Geräteangaben entfernt (`internal.ts`, 2 Tests).
- [x] Stufe 3: zehn Ausfalltests mit dem echten Ablauf gegen einen Speicher im Arbeitsspeicher mit eingespielten Störungen bestanden (`_shared/product-cloud/outage_test.ts`); echter Speicher, Webseiten und Gerätedaten unberührt.
- [x] Befund aus Test 10 behoben: Rückkehr auf eine Vorversion wurde vom nächsten Lauf wieder überschrieben; festgehaltene Zeiger (`pinned`) setzt der Lauf nicht mehr vor (`rollbackShadow`). Noch ohne Bedienung in der App.
- [x] Zeitplan: Lauf um 01:37 UTC fehlte, weil der Planer die ganze Minute für alle Aufgaben ausließ; 01:32 und 01:42 erfolgreich.
- [x] Product-Cloud-Warnung eingerichtet (22.12.2026): UptimeRobot-Monitor „AlixWork · Product Cloud Schattenabgleich“ prüft alle 60 Sekunden; E-Mail homebln@icloud.com und aktiver Pro-SMS-Kontakt +491711651000 gespeichert, keine Wiederholungsalarme. Regulärer Lauf am 22.12. um 02:07 UTC: Statusdienst 200, externer Monitor UP; Alarmempfänger erst danach zugeordnet. 44 Schattenabgleichtests bestanden; keine Buchung/Produktivumschaltung. Tatsächliche Zustellung ohne ausgelösten Alarm noch nicht nachgewiesen.
- [ ] Offen: rechtliche Sperrvermerke haben noch keine Datenquelle (Liste `blocked` bleibt leer); Regel selbst geprüft.
- [ ] Offen: DB-Ausfall nur am Ablauf geprüft (leerer/fehlgeschlagener Abruf bricht vor dem Schreiben ab), nicht durch echtes Abschalten der Datenbank.
- [x] Stufe 4 vom Nutzer am 22.12.2026 vorgezogen freigegeben (Beobachtung verkürzt).

## Product Cloud: Stufe 4 – Umschaltung (22.12.2026, Nutzerfreigabe 02:16 UTC)
- [x] Echtbereich befüllt (541 Bilder, 25 Stände, unabhängig geprüft, Gerätelisten DE/COM/Dubai/Beauty wie heutige Schnittstelle); Job 185 schreibt dauerhaft alle fünf Minuten dorthin (288/Tag, kein Enddatum).
- [x] Auftragstexte erstellt (/mnt/documents/Product-Cloud_Auftraege_Webseiten.md).
- [ ] Wartet auf Nutzer: Aufträge in den Webseitenprojekten ausführen (UAE zuerst); Umschaltung dort nicht aus AlixWork möglich.
- [ ] Eigene Signaturschlüssel für Dubai, Beauty, Commerce (heute vorläufig).
- [x] Bedeutung „Phase 2“ am 22.12.2026, 02:40 UTC geklärt: nach UAE die nächste Webseite (DE), danach COM, Beauty und Commerce umstellen.
- [ ] Webseitenumschaltung wartet auf Ausführung im Zielprojekt: erneuter UAE-Codeabruf am 22.12.2026 bestätigt weiterhin Live-Abruf aus AlixWork ohne Cache; aus diesem Chat nur lesbar. UAE-Abnahme vor DE erforderlich.
- [x] COM-Vergleich aus AlixWork (22.12.2026, 03:35 UTC, nur lesend): bisheriger Abruf gegen Echtbereich in en/de/es/ru/ar – je 16 Geräte, Adressen und alle Textfelder gleich, Signatur und Prüfsumme gültig, 88 von 89 Bildern bytegleich (offen: defektes Galeriebild Alix Carbon Peeling, schon heute nicht abrufbar). Bericht: Files „Product-Cloud_COM-Vergleich.md“.
- [ ] COM vollständig aktivieren – wartet auf die Bestätigung des Nutzers; Ausführung nur im Projekt „Alix Lasers Global“ (von hier nicht änderbar).
- [x] Product Cloud Beauty: laut Abschlussbericht des Projekts „Alix Beauty New“ seit 22.12.2026, 04:59 UTC aktiviert (35 Geräte im eigenen Stand, 34 sichtbar, 168 Bildkopien, 23/23 Ausfalltests, keine Preise; Rückfall bis 21.01.2027). Aus AlixWork nicht unabhängig geprüft. Offen dort: Aesthéra 13D ausgeblendet, 11 neue Geräte ohne logofreie Bilder und ohne Welt-/Kategoriezuordnung, erster nächtlicher Vollabgleich 03:10 UTC.
- [ ] Product Cloud Commerce: Vergleich 22.12.2026 (375/375 Geräte, Texte/Adressen gleich). Nach Nutzerentscheidung enthält der Commerce-Stand seit Version 2 (05:22 UTC) den festen Preis (Regel des bisherigen Katalogs; Alix O2 10.900 € netto) und die bisherige Gerätenummer `commerce_hub_id`; live geprüft: 375/375 Nummern und Preise wie bisher, keine Verkaufsgrenzen im Stand, andere Kanäle unverändert. Offen: gemeinsamer Prüfschlüssel; Ausfalltests und Umstellung nur im Projekt „ALIX Commerce“.
- [ ] Product Cloud Commerce-Prüfschlüssel: AlixWork-Seite vorbereitet (PRODUCT_CLOUD_SIGNING_KEY_COMMERCE, optional, 48 Tests); in AlixWork hinterlegt und Zeiger seit 06:12 UTC damit signiert (Stand 2 unverändert); derselbe Wert muss noch in ALIX Commerce hinterlegt werden. Umstellung selbst läuft im Projekt ALIX Commerce (Skript 0014, Zeitplan, Adminseite, Veröffentlichung).

## ALIX Voice Connect
- [x] VOICE_LOOKUP_SECRET und VOICE_CALLBACK_SECRET gespeichert (22.12.)
- [x] Secrets-Obergrenze gelöst (22.12.): 4 unbenutzte hier + 2 Altbestände in Supabase gelöscht; Voice-Funktionen bereitgestellt; Lookup/Callback weisen fehlenden und falschen Schlüssel mit 401 ab, Summary 503 (kein HMAC-Schlüssel), Admin 401.
- [ ] Voice Connect: gültiger Schlüssel + synthetischer Testlauf nur über Testkonsole (angemeldeter Super Admin) prüfbar; VOICE_SUMMARY_HMAC_SECRET erst bei Freigabe der Gesprächszusammenfassung. Nur noch ~3 freie Secret-Plätze.
- [ ] Agent-Kennung eintragen, Betriebsart Test, Testkonsole – durch Super Admin
- [x] Voice Connect: Feiertagserkennung des Hauptagenten (Brandenburg + 24./31.12.) mit `holiday_status` live bereitgestellt (23.12.), 87 Servertests. Keine Verwaltung für Betriebsferien vorhanden – Oberfläche nur nach Rücksprache.
- [ ] Voice Connect: `holiday_status` (Standard `unknown`) in ElevenLabs anlegen – durch Nutzer; echter Anruf mit gültigem Schlüssel ungeprüft.

## Mediapaket: Adresse unter alix-web.com (25.12.2026)
- [x] API-Realitätsprüfung: öffentliche Lovable-API (Publish, keine Domain-Endpunkte) und echter MCP-Zugang (nur `deploy_project` mit `name`, `project_id`; kein Domain-Werkzeug) – Verbinden bleibt manuell.
- [x] Automatische, stabile Reservierung je Mediapaket (Name + Ort, Umlaute, reservierte Namen, Kollision über eindeutigen Schlüssel), Ziel-Adresse getrennt von aktiver Adresse.
- [x] Lesende Statusprüfung (Lovable-Projektadressen + echte HTTPS-Anfrage) von Hand und im Stundenlauf; „live“ nur mit Nachweis.
- [x] Anzeige im Mediapaket (Kopieren, Projektlink, Schritte) und in der Website-Übersicht; Tests und Browserprüfung mit künstlichen Daten.
- [ ] Erste echte Verbindung: wartet auf einen Mitarbeiter, der ein Kundenprojekt in Lovable veröffentlicht und die Adresse dort verbindet.

## eAnamnese-Sandbox
- [x] Sandbox-Endpunkte, Signaturprüfung, isolierter Testspeicher, 27 Tests
- [x] Erneute Bereitstellung am 25.12.2026 nach Nutzerbereinigung erfolgreich; Pausenkorrektur bereitgestellt und Sandbox-Schlüssel wirksam
- [x] Signierter Live-Selbsttest: HTTP 200, configured/ok true, 23 von 23 Prüfungen bestanden; 27 isolierte Tests und Funktionstypprüfung erneut bestanden
- [x] Abschluss 26.12.2026: Selbsttest in zwei Läufe geteilt (Grundprüfungen 23/23, Vertragsverlauf mit Preisversion/Pause/Fortsetzung/Kündigung 7/7), 28 isolierte Tests; Kunden-, Vermerk-, Rechnungs- und Mailzähler vorher/nachher unverändert
- [x] Aufruf aus eAnamnese: vom Nutzer am 26.12.2026 bestätigt (Health, Sync, Wiederholung, Kündigung); hier nicht unabhängig geprüft

## Jahresrückblick 2026 (Instagram Stories)
- [x] Format gewählt: Instagram Stories 1080 × 1920
- [x] Sechs Highlights freigegeben (26.12.2026), Rekordtag 23.03. ausgeschlossen
- [x] Acht Stories fertig und unter Dateien abgelegt; nichts veröffentlicht, Posten nur nach Entscheidung des Nutzers

## eAnamnese: Produktion vorbereiten (26.12.2026, keine Aktivierung)
- [x] Eigener Produktionspfad, exakte Ext.-ID-Zuordnung, serverseitig geschützte getrennte Schalter + Kundenfreigabe, atomarer Kundenvermerk
- [x] Monatsrechnung mit bestehendem Nummernkreis, PDF und Versand, Einmal-Sperre; keine Termine aktiviert
- [x] 52 isolierte Tests, Sandbox live 23/23 + 7/7; Datenbank-Trockenlauf vollständig zurückgerollt
- [x] Eigener Produktionsschlüssel geschützt eingerichtet und wirksam: signierte Produktionssperren 12/12, Sandbox Regression 23/23 + 7/7
- [x] Rein lesende Verwaltungsanzeige (beide Schalter AUS, 0 Kunden, kein Zeitplan), isoliert im Browser geprüft; 56 Servertests, künstliches PDF geprüft; Prüfbericht und Beschreibung V7
- [ ] Aktivierung: bleibt ausdrücklich gesperrt, wartet auf Nutzerfreigabe für genau einen Kunden

## eAnamnese: Tarifartikel (26.12.2026)
- [x] Drei Artikel EA-TERM-PLUS, EA-ANAM-PLUS, EA-PRO in der Artikelliste angelegt (einmalig, ohne Dubletten)
- [x] Paketcode fest mit Artikel verknüpft; eine Position je Rechnung, PRO nie doppelt; Altverträge behalten ihren Preis; unbekanntes Paket gesperrt
- [x] 77 Tests, signierter Sandbox-Lauf 8/8, zurückgerollter Prüflauf der Rechnungserzeugung; Schalter, Kunden, Rechnungen, E-Mails unverändert

## Freie Ticketantworten und Kampagnen (26.12.2026, 10:34 UTC)
- [x] Nutzerfreigabe: nur Tickets und AlixConnect-Kampagnen frei, übrige Mails weiter fest.
- [x] Tickettext nur für zugängliches Ticket und dessen gespeicherte Kundenadresse; keine Freigabe über Rechnungs-/Auftrags-/Reparaturbezüge.
- [x] Kampagnen verwenden Originalinhalte und A/B-Varianten beider bestehenden Eingabeformate; HTML sicher als Text.
- [x] 22 isolierte Tests bestanden, beide Versandfunktionen typgeprüft; kein echter Versand für Tests.
- [x] Nur send-mail und ac-campaign-run erfolgreich bereitgestellt; beide weisen ungültige Anmeldung live mit 401 ab. Unabhängige Prüfung: 0 kritische/hohe Befunde. Kein App-Publish, keine tatsächliche Mail/Kampagne gestartet.
- Project monitoring liefert aktuell keine offenen Befund-IDs; kein formeller Abschluss der früher genannten Meldungen möglich.

## eAnamnese: Selfservice-Zahlung (26.12.2026, im gesperrten Entwurfsordner umgesetzt, nicht aktiv)
- [x] AlixWork-Seite vollständig umgesetzt unter drafts/eanamnese-selfservice-payment: Kundenprüfung mit Zuordnung/Neuanlage und Prüfliste, Zahlungsbuchung, Ausschluss aus Mahnung/COLLECT/SEPA, Kanaltrennung, Kartenrechnung als PDF, Zahlungslink, gehaltene unklare Zahlungen
- [x] Lokal gegen echte PostgreSQL getestet (23 Datenbanktests), 40 Tests ohne Datenbank, bestehende 83 Schnittstellentests unverändert; nichts bereitgestellt, keine Migration, keine Live-Daten verändert
- [x] 26.12.2026 (gemeinsame QA vorbereitet): gespeicherter Stand der Vorabprüfung per GET, Vormonatsregel, manuelle Einzugssperre, Rückstau als Prüffall, ein Zahlungslink je Zahlung, Feldname customer_action; Testbranch-Paket (Dateien 00–99, eigenständige Funktionsdatei, Runbook); 30 Datenbanktests, 45 Tests ohne Datenbank
- [ ] Wartet auf den Operator des Testbranchs uyxxbimnwujctqdjjneg: Bestandsaufnahme (Zeitpläne!), Dateien 02–05 einspielen, Funktion bereitstellen, gemeinsamer Systemtest mit eAnamnese (Stripe TEST) nach TESTBRANCH_RUNBOOK.md – aus diesem Projekt kein Zugriff auf den Testbranch
- [ ] Wartet auf den Nutzer: freigegebene AGB-/Mandatstexte; Live-Schalter bleibt bis bestandenem gemeinsamen Test und diesen Texten geschlossen
- [ ] Wartet auf Nutzerentscheidung: E1–E4, E6–E8 und die in der Übersicht genannten Risiken (u. a. Abgabesperre „karteneinzug“, Folgerechnung trotz offener Vorrate, Firmennachweis ohne USt-IdNr.)
- [ ] Wartet auf Freigabe: Migration, Übernahme in die Schnittstelle, Schalter, eigener Zeitplan in der echten Umgebung
- [x] Nachtrag 26.12.2026 (20:07 UTC): Befunde der unabhängigen Prüfung behoben; angenommene Fassungen (EA-B2B-/EA-KARTE-2026-12-26-V1.0) und selbst berechnete Vertragsdaten je Vertrag; Widerruf der Zahlungsermächtigung als Einzugssperre mit Prüffall – nur im Entwurf.
- [ ] Wartet auf eAnamnese/Betreiber: `documents` und Widerrufsmeldung senden, gemeinsamer Stripe-TEST- und Abrechnungstest im Testbranch, rechtliche Prüfung der Fassungen; erst danach `documents_required` und Live-Schalter.
- [x] 26.12.2026, 21:40 UTC: Kanal additiv an `eanamnese-api` angeschlossen und bereitgestellt (`…/v1/selfservice/*`), Dokumentpflicht EIN, Geschäftsführung Huong Tran in den Ausstellerangaben; Kanal- und Einzugsschalter AUS, kein Zeitplan.
- [ ] Wartet auf Betreiber/eAnamnese: Geheimnisse `EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET` und `EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET` auf beiden Seiten, bestätigte eAnamnese-Origin (P4), Bestätigung SCA/Stripe-Live-Webhook; danach P5.
- [ ] Wartet auf Freigabe: Prüflisten-Seite in die Anwendung übernehmen, Zeitplan des täglichen Laufs, PDF-Ablage im Belegarchiv, Kontierung/DATEV.

## Last Offer Management – Stand 27.12.2026
- [x] Alle drei Kanäle vom Eigentümer freigegeben, interne Zustelltests bestätigt; WhatsApp über das Konto des WhatsApp-Absenders
- [x] Öffnungssignal je einzelner Sonderangebots-Mail, nur bei dokumentierter Einwilligung inkl. Öffnungserfassung
- [x] Automatische Zuordnung von E-Mail-Antworten aus dem angebundenen Postfach (eigener stündlicher Lauf, abschaltbar); ohne Sonderangebotsnummer nur Warteschlange
- [x] Drei Befunde der unabhängigen Prüfung behoben: getrennte Zeitpläne und ausfallsicherer Postfach-Abgleich, keine falsche Zuordnung themenfremder Mail, kein Öffnungssignal nach Abmeldung
- [x] Alix Austria: Übernahmefall je Angebot als Entwurf, isoliert getestet
- [ ] Domainweite Öffnungserfassung bei Resend: nur nach ausdrücklicher Bestätigung (wartet auf Nutzer)
- [ ] Antwortfähige deutsche SMS-Nummer: im SMS-Konto prüfen (Bereitschaftsprüfung), sonst Nummer durch den Eigentümer bereitstellen (wartet auf Nutzer)
- [ ] Kontaktberechtigungen je Empfänger und Kanal dokumentieren – keine verwertbare interne Quelle vorhanden (wartet auf Nutzer)
- [ ] Alix Austria: Nachweise je Fall eintragen; Anlage des deutschen Angebots aus einem bestätigten Fall erst nach gesonderter Freigabe (wartet auf Nutzer)

## Mediapaket – Domainänderung
- [x] Bestätigte Änderung der Ziel-Domain mit unveränderter Projekt-/Abrechnungssituation und geschützter Speicherung
- [x] Validierung, Statusrücksetzung, Historie und Domainprüfung: 27 Frontend- und 43 isolierte Servertests erfolgreich; bereitgestellte Aktion verweigert anonyme Anfrage (401)
- [x] Unabhängige Sicherheitsprüfung: keine kritischen oder schweren Befunde

## Schlüsselgrenze bei Bereitstellungen (28.12.2026, 10:40 UTC)
- [x] Nicht benötigte, von Lovable verwaltete Google-Maps-Verbindung vom Projekt gelöst (Freigabe des Nutzers); Tourenplanung erhält unverändert denselben eigenen Kartenzugang (Vorher-Nachher-Prüfwert identisch). Projektliste: 98 → 95 Schlüssel. ElevenLabs blieb verbunden.
- [x] 28.12.2026, 10:52 UTC: Nutzer hat die drei Reste im Supabase-Projekt entfernt; dort 97 Schlüssel. Testbereitstellung (maps-browser-key) mit verbundenem ElevenLabs erfolgreich, Kartendienst liefert weiter den eigenen Kartenzugang.
- Ursache der früheren Ablehnungen: Supabase-Projekt stand an der Grenze von 100; der ElevenLabs-Schlüssel hatte dort keinen Platz mehr. Reserve jetzt klein (ca. 2–3 Plätze) – vor neuen Schlüsseln Platz prüfen.
- [ ] Wartet auf Nutzer: nur in Supabase vorhandene Einträge MFA_ENCRYPTION_KEY, CLOUDFLARE_API_KEY, UDC_UPTIMEROBOT_API_KEY ohne Fundstelle im Programm – Verwendung klären, nichts auf Verdacht löschen.

## Bankauszug BI-2026-01022 – Archiv und Sperre (28.12.2026, 14:10 UTC)
- [x] Geprüft: Originaldatei liegt nicht im Bankarchiv (kein Dateipfad am Import, letzte archivierte Datei vom 17.12.2026).
- [x] 96 Zeilen unverändert offen, 0 Zuordnungen, 0 Rücklastschrift-Fälle; zusätzliche Datenbanksperre für Zuordnungen und Rücklastschrift-Fälle, solange der Auszug in Prüfung ist – beide Proben abgewiesen, nichts gespeichert.
- [x] 14:30 UTC: „Original nachreichen“ in der Importhistorie gebaut – nimmt nur eine Datei an, deren Zeilen exakt den gespeicherten entsprechen; ändert keine Zeile, Buchung oder Mahnung. Nicht veröffentlicht, nicht angemeldet geprüft.
- [ ] Wartet auf Nutzer: nach Veröffentlichung Outbank_Export_20261228 (1).csv in Kontoauszüge → Importhistorie nachreichen.
- [ ] Wartet auf Nutzer: ausdrückliche Freigabe des Auszugs beendet die Sperre.

## Abschließende Finanz-Releaseprüfung (29.12.2026)
- [x] Offene Posten: vollständiger Fehlerstatus und Retry mit künstlichen Tests.
- [x] Mietkauf-Summen: gedrosselte scope-sichere Echtzeit-Aktualisierung in Kontenansicht und sichtbarer Listenkennzahl.
- [x] Mail-Mocks: Altfehler reproduziert; literal-ilike-/E-Mail-Mock und veraltete Kampagnen-Festtextannahme korrigiert, 15 Tests erfolgreich; Versanddienste unverändert.
- [x] Lokale Prüfungen: 1.122 App-Tests / 173 Dateien, 64 gezielte Ansichts-Tests, 1.041 gemeinsame Dienste-Tests, 15 Mail-Mocktests; aktueller Typ-/Buildbericht OK. Gegenprobe: 12 neue Tests schlagen am Ausgangscode fehl.
- [x] Vollständige Dienste-Inventur (189 Dateien): 1.608 bestanden, 9 fehlgeschlagen (6 gesperrte externe Schriftabrufe, 3 unveränderte fachfremde Assertions am Ausgangsstand bestätigt), 4 Dateien durch fehlenden lokalen Paketcache blockiert. Keine fremden Module geändert, keine Bereitstellung.

## Sicherheitsprüfung und Dienstetests (29.12.2026, 14:04 UTC)
- [x] Ablage last-offer-docs: Zugriffsmatrix aus dem Quellcode, keine Regel nötig; Scan-Befund war eine Fehlannahme (docs/security-ablage-mfa-pruefung-2026-12-29.md).
- [x] Nachkorrektur 14:22 UTC: Scan ohne Namensausnahme für Buckets, MFA nur aus den kanonischen Audit-Sichten, kein automatisches Schließen, Teilbestand/Schreibfehler nie als Erfolg, seitenweises Lesen; nicht bereitgestellt.
- [x] Dienstetests: Rückruf- und Bewertungs-Testmodell korrigiert, PDF-Tests mit lokaler Vorlage, linkedom/aws4fetch lokal geladen.
- [ ] Wartet auf Nutzer: Bereitstellung von security-auto-scan und danach „Jetzt scannen“.
- [ ] Wartet auf Nutzer: getrennte Datenbankkorrektur der MFA-Audit-Sichten (bestätigte Faktoren) und Entscheidung zur ausdrücklichen Server-only-Regel für last-offer-docs.

- [x] Helle Ansicht 29.12.2026 14:27 UTC: helle/weiße Schrift- und Symbolfarben werden auf hellen Flächen zentral in dunkle Töne derselben Farbe übersetzt; kräftig gefüllte Flächen behalten weiße Schrift. In der Vorschau nur mit Probeelementen gemessen, nicht jede Seite gesichtet.
