# Product Hub: zehn historische Freigabeblocker

## Regel und Umfang

Produktimporte und externe Produktschreibzugriffe benötigen einen aktiven, exakt zugewiesenen Super Admin mit Firmenzugang. Sicherheitsberichte sind ausschließlich für aktive exakte Super Admins zugänglich; Korrekturfreigaben dürfen nicht außerhalb der geschützten Verwaltung geändert werden. Nur nachgewiesene Einzelkorrekturen werden geschlossen. Keine neuen Scans, keine Produktänderungen, keine Aktivierung.

Der angezeigte Bericht stammte vom 28.11.; sieben historische Scannerkennungen sind im derzeit gespeicherten Scannerbestand nicht mehr vorhanden. Sie wurden nicht erneut als Scannerbefunde gelöscht oder ignoriert. Ihr tatsächlicher Quellcode wurde gezielt nachgeprüft und die vorhandenen Korrekturen erneut bereitgestellt. Die übrigen drei Einträge sind ein alter Rollenbefund und zwei manuelle Auditbefunde.

## Zehn Einträge und Nachweise

| Kennung | Ergebnis |
| --- | --- |
| lov_finding_209ac9df0e293f49 | Übersetzungs-Schreibprobe durch exakte aktive Aufruferprüfung und ausdrückliche Probe-Sperre abgesichert. |
| lov_finding_cd621b68583af549 | COM-Übersetzungsversand authentifiziert, produktbezogen autorisiert; Legacy-Sperre unverändert. |
| lov_finding_dee2f25deaa8bfd7 | Registry-Aufrufer authentifiziert, festes COM-Ziel, erlaubte Pfade und keine Weiterleitungen; Legacy-Sperre unverändert. |
| lov_finding_6bdc45abf053d23e | Kein öffentlicher Produktimport; exakte aktive Super-Admin-Prüfung vor Datenzugriff. |
| lov_finding_a75e27ec4d54559d | Schreibender Import bleibt auch für Super Admin mit force serverseitig gesperrt (423). |
| lov_finding_7596267ca3ddaaea | Unberechtigte Aufrufer erreichen keine Katalogdaten oder Schreiboperationen. |
| lov_finding_9fcacb28cc4c5d46 | Quellschlüssel nur an den fest erlaubten bestehenden Exportpfad; redirect:error. Fremde Ziele werden vor Abruf abgewiesen. |
| db:authenticated:public.has_role(check_role text) | Bereits korrigierte tatsächliche Definition exakt, inklusive aktiver Kontoprüfung; authenticated-Test: Admin ist nicht Super Admin. Keine erneute globale Rollenänderung. |
| SCC-FINAL-001 | Neue nicht privilegierte Trigger-Sperre auf SCC-Korrekturfreigaben; browserseitiges Anlegen/Ändern/Löschen ausgeschlossen, geschützter Serverweg erhalten. |
| SCC-FINAL-002 | Sicherheitsbefunde und Regelansicht nur aktive exakte Super Admins; normale Admins und unbekannte Konten lesen keine Daten. |

## Geprüfte Zugriffswege

- `product-hub-import`: Handler und Quellrichtlinie gelesen; neun gezielte Tests bestanden (öffentlicher/falscher Zugang, Admin, inaktiv, ohne Firmenzugang, gesperrter force-Import, fremde Quelle, genaue Exportadresse). Live ungültiger Token: 401.
- `ph-com-lang-push`: Handler und bestehende Tests gelesen; fünf gezielte COM-Tests bestanden, darunter autorisierter Legacy-Stop und blockierte freie Schreibprobe. Live ungültiger Token: 401.
- `ph-com-registry-push`: Handler gelesen; fünf gezielte COM-Tests bestanden, darunter erlaubte Pfade und autorisierter Legacy-Stop. Live ungültiger Token: 401.
- `has_role`: aktuelle Datenbankdefinition gelesen; tatsächliche authenticated-Admin-/Super-Admin-/unbekannte-Konto-Prüfung bestanden. Product-Hub-Release-Fassade bleibt unverändert; keine DELETE-Aktion an Produkten getestet oder ausgeführt.
- `security_audit_findings`, `security_policy_details`, `security_findings_overview`: aktuelle Definitionen/Policies gelesen; echte Rollenmatrix mit leeren Admin-/unbekannten Ergebnissen und vollständigem Super-Admin-Lesen bestanden. Synthetischer serverseitiger SCC-Eintrag mit Readback, anschließend direkte Änderungs-/Löschversuche; vollständige Testrücknahme.
- Bestehender `security-remediate`-Freigabeweg: gelesen und isolierter autorisierter Anlegen-/Readback-Test bestanden, einschließlich der aktualisierten Befundstatus; kein Ausführen und keine Produktfreigabe.
- Sicherheitsansichten `Findings`, `Policies`, `Compliance`/PDF und `useSecurityControl`: Code gelesen. Bestehende Tabellen-/Invoker- und geschützte Berichtszugriffe unterliegen den korrigierten serverseitigen Regeln; keine neue Datenquelle.
- `SecurityStatusLamp`: gelesen und korrigiert; Zahlen ausschließlich nach serverseitigem Super-Admin-Nachweis, fehlender Nachweis ist kein grüner Erfolg. Neun Tests der gemeinsamen Sicherheitsregeln bestanden.
- Bestehende Hintergrundwege `security-auto-scan`, `security-alert-notify`, `system-health-scan`: betroffene Lese-/Schreibzweige und Zugangsgates gelesen; vorhandene serverseitige Zugriffe bleiben erhalten. Keine Jobs, Benachrichtigungen oder Scans ausgeführt, keine Zeitpläne verändert.
- Freigabeanzeige in `ReleaseDashboard` und geschützter Bericht: bestehende Filter-/Blockerlogik gelesen; nur die zehn Einträge aktualisiert. Unvollständiger Gesamtnachweis blockiert weiterhin.

## Bereitstellungen

- Import: source SHA-256 `2d9f7d83627db33f36fb38a56ad5afdbd1366918da72ae3f6b39fbd401887cbd`.
- COM-Übersetzungen: `10ff8737c6c412cd992f8f029cc0c29f7132ac41f7f4a9abc13b01d69256e923`.
- COM-Registry: `f65b4b1c0742dc11a021ce486c47ca33729806836870333e0455f5ce4754efef`.
- Sicherheitsmetadaten: Migrationen `20261129122011` und `20261129122114`; keine gespeicherten Geschäftsdaten geändert.
- Aktualisierter geschützter Bericht `security-remediate`: source SHA-256 `5e89cabe505537e7ceb870c60c7f4fd70864ecc620f510cf0312165f83f8e309`, bereitgestellt; ungültiger Token live mit 401 abgewiesen. 18 Berichts-/Freigabe-/Client-Nachweissperrtests bestanden.
- Bestehender Control-Bericht erhält eine neue Revisionskennung, behält alle Originalkennungen und historischen Ursachen. Alte Freigaben bleiben unverändert gespeichert und gelten nicht automatisch für eine neue Berichtsrevision.

## Was nicht als bestanden gilt

Kein vollständiger aktueller Sicherheitsnachweis: der gespeicherte Tiefenscan bleibt unvollständig, der Dublettenabgleich unvollständig und die angemeldete echte Webseiten-/Geräteabnahme nicht verfügbar. Keine erfolgreiche Sicherheits-Release-Prüfung erzeugt, kein Notstopp aufgehoben. Die zehn Einzelkorrekturen sind keine Livefreigabe. 277 Datenbankhinweise bestanden schon vor diesen Migrationen und bleiben außerhalb des Auftrags.

Alle SQL-Tests sind im Projekt als `scripts/security/producthub-control-access-regression.sql` enthalten; synthetische Testeinträge werden vollständig zurückgenommen. Bereits abgeschlossene Befunde, versandte Nachrichten und historische Genehmigungsdaten bleiben unverändert.

Abschließender Vergleich gegen den Stand vor diesem Auftrag: genau zehn Befundobjekte geändert, keine Kennung entfernt oder ersetzt, alle anderen Befundobjekte byteinhaltlich unverändert. Aktueller Datenbankstand: `enabled=false`, `emergency_stopped=true`, DE/COM jeweils `blocked`, kein Pilotgerät ausgewählt. Automatisierte angemeldete Browserabnahme nicht möglich; der autorisierte Bericht wurde isoliert gelesen und seine Status geprüft, nicht als echte Benutzerabnahme ausgegeben.