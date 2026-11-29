# Ausgewählte Sicherheitskorrekturen – 29.11.2026

## Umfang und Stand

Es wurden ausschließlich die nachstehenden sechs ausdrücklich ausgewählten Scanner-IDs geschlossen. Fünf Funktionen erhielten konkrete Quellcodekorrekturen; der bereits geschützte Sprachnotizpfad wurde mit neuen Handlerregressionen geprüft und erneut bereitgestellt. Keine weiteren Befunde wurden geschlossen oder ignoriert. Die Sicherheitsverwaltung meldet **357 weitere ausgewählte Befunde**; dieser Auftrag ist insgesamt **nicht abgeschlossen**.

Keine neuen Tiefenscans, keine tatsächlichen Kundensendungen, Produktimporte oder Dokumentanlagen zu Testzwecken. Produktdaten, Schlüssel, Zeitpläne, Product-Hub-Sperren, Notstopp und Inkassosperren wurden nicht verändert. Es gab keine Datenbankmigration.

## Korrekturen und Nachweise

| Ausgewählte ID | Funktion | Ergebnis | Isolierte Tests |
| --- | --- | --- | --- |
| lov_finding_040f79f8da123789 | import-alix-lasers-de | Aktive exakt zugewiesene Super-Admin-Rolle und aktive Firmenzuordnung vor Quellabruf und Import; öffentliche Schlüssel, Maschinenzugang und unberechtigte Mitarbeiter abgewiesen | 8 |
| lov_finding_103646c272dc49fb | delivery-tracking | Ablaufzeit wird vor Termin-, Ereignis- und Tourzugriff geprüft; abgelaufene, widerrufene, fehlende und ungültige Ablaufzeiten abgewiesen | 7 |
| lov_finding_0c7d62735779d248 | social-report-generate | Kundennamen, Datumsangaben und Kennzahlen werden vor Einsetzen in HTML entschärft | 1 |
| lov_finding_03c63da47731a381 | alixdocs-autofile | Bestehende AlixDocs-Dateitypen und 50-MiB-Grenze auch automatisch durchgesetzt; ungültige oder übergroße Base64-Payloads vor Decodierung und Schreiben abgewiesen | 7 |
| lov_finding_051a4bc234829b51 | alixdocs-copilot | Aktive Mitarbeiterkonten und caller-scoped Dokumentzugriff über öffentlichen SDK-Schlüssel; keine privaten Dokumente bei fehlendem Zugriff an KI übertragen | 3 |
| lov_finding_214081f60b07281d | mobile-voice-transcribe | Bereits vorhandene Kontoprüfung, Ticket-RLS und caller-scoped Notizspeicherung bestätigt; Read Only darf weiterhin an zugänglichen Tickets Notizen erstellen | 3 |

**29 Handler-/Policytests bestanden**, zusätzlich **sechs bestehende Ledgerregressionen bestanden**. Testdaten und Auth-/Providerantworten sind vollständig synthetisch; diese Tests sind kein tatsächlicher Mitarbeiter-Ende-zu-Ende-Nachweis. Die Testpfade verwenden keinen realen Mail-, SMS- oder KI-Versand.

Live-Abweisungen mit dem tatsächlichen öffentlichen Supabase-Schlüssel: import-alix-lasers-de, social-report-generate, alixdocs-copilot und alixdocs-autofile jeweils HTTP 401.

## Bereitgestellte Quellstände

| Funktion | Bestätigter Deployment-Quellhash |
| --- | --- |
| import-alix-lasers-de | e3e4a74a1eb526efbc946043e09df779358ccd0bc612f5d03b9efddd0c839372 |
| delivery-tracking | 6168b12b036cee5feee56db5211420864dfbd6796e229bdfdd3898f773906d17 |
| social-report-generate | 8e7fb2b2d8243d34c29e0a622681331ff7e795479e4209cd9ab197ef4060c817 |
| alixdocs-autofile | 401c705967763b964b683f58bb0067e2da0dae3912c791e2df1af3e4268fd91c |
| alixdocs-copilot | 86675f35ae4392fcd0ad425f3a141ffe27a7d1e03391ff10cfcac0815037dc22 |
| mobile-voice-transcribe | cc3e2fa00e1019809f81b3ba7e1bb2ab4c7dcfafa68dcdd658951a63e4a1122a |

Deployment ist kein Nachweis einer authentifizierten Prüfung mit echten Daten. Im bestehenden Fortsetzungsregister bleibt der Status **DEPLOYED**, nicht VERIFIED.

## Offene Punkte

- Weitere 357 ausgewählte Befunde sind nicht abschließend behoben oder geprüft; keinesfalls alle als externe Blockade behandeln.
- Tatsächliche Mitarbeiter-/Mandanten-Ende-zu-Ende-Abnahme bleibt wegen nicht verfügbarer automatisierter externer Supabase-Sitzung offen.
- Vorliegende Scanantwort vom 28.11.2026 19:32:56 UTC: Version 1.94, `incomplete`, `up_to_date=false`. Sie bestätigt den aktuellen Korrekturstand nicht.
- Der bestehende Ledger-Generator scheitert vor Ausgabe an einer nicht behandelten Linterrubrik (`KeyError: 'Uni'`). Keine außerhalb des Auftrags liegende Generatoränderung vorgenommen. Stattdessen wurden genau die sechs ausgewählten Einträge in den bestehenden JSON-/CSV-Registern aktualisiert; alle übrigen Einträge blieben unverändert, mit einer zusätzlichen Repräsentation der bereits vorhandenen ausgewählten Bericht-ID aus der Scanantwort.
- Keine vollständige Sicherheitsfreigabe und kein fortgeschrittener Penetrationstest. Ein späterer vollständiger aktueller Prüfnachweis ist separat erforderlich; in diesem Auftrag wurde kein neuer Tiefenscan ausgelöst.