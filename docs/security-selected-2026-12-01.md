# Ausgewählte Sicherheitskorrekturen – 01.12.2026

## Ergebnis
- 63 ausgewählte native Meldungen in elf Korrekturgruppen technisch korrigiert und über die Befundverwaltung als behoben gemeldet (35 kritische, 28 Warnungen).
- 537 andere Meldungen des gespeicherten Berichts bleiben unverändert aktiv (202 kritische, 335 Warnungen); Auftrag nicht vollständig abgeschlossen.
- Bericht bleibt incomplete; keine neue Tiefenprüfung, keine vollständige Sicherheitsabnahme und kein Penetrationstest.

## Nachweise
- 48 Deno-Tests: tatsächliche Handler mit isolierten Identitäten und Datenzugriffen, private Dienstzugänge, Firmen-/Buchungskreisgrenzen, Dokumentrechte und Empfängerzuordnung.
- 5 Vitest-Tests: sichere CSV-/Excel-Ausgabe und unveränderte numerische Finanzbeträge.
- Echte authentifizierte SQL-Prüfung: offen gespeicherter Antrag mit bestätigtem Antragsteller, abgewiesene Vorabgenehmigung und fremde Antragstellerkennung; privater Dienstweg bleibt möglich. Sämtliche Testanträge zurückgenommen, anschließend 0 Testzeilen bestätigt.
- Zehn Funktionen bereitgestellt; neun geschützte Eingänge mit ungültigem Token 401, öffentlicher Mietanfrage-Eingang mit ungültigem Inhalt 400; keine Kundenmails und keine echten Geschäftsaktionen für Tests.
- Die 280 vorbestehenden Datenbank-Linterhinweise bleiben unverändert; keine neue Warnung durch die Migration.
- Original-Geschäftsdaten, Zeitpläne, Product-Hub-Betriebsmodi, Notstopp und Schlüssel nicht geändert. Automatische private Dienstzugänge benötigen weiterhin keine Mitarbeiteranmeldung.
- Echte Mitarbeiter-/Provider-Erfolgsabläufe bleiben mangels verfügbarer externer Sitzung ungeprüft; isolierte Tests ersetzen diese Abnahme nicht.

## Nicht blind geändert
- Breite Datenbank- und Fachrollenberechtigungen benötigen genaue Geschäftsbereichs-/Mandantenabnahme; keine pauschalen Fachbereichssperren.
- Freie, berechtigte Kundenanschreiben, alternative bestätigte Telefonnummern und Administrator-Einladungen nicht pauschal abgeschaltet.
- Katalog-Importquellen benötigen bestätigte erlaubte Quellen, bevor bestehende Importmöglichkeiten begrenzt werden.
- Öffentliche Abmeldungen und sofortiger Dokumentwiderruf benötigen abgestimmte Token-/Empfängerverträge.
- Unverifiziertes Kunden-Matching in der Mietanfrage und überschreibende Leadimporte bleiben offen; keine stillschweigende Umstellung des bestehenden Kunden-/Importablaufs.

## Native Zuordnung
| Meldung | Korrekturgruppe | Ursprünglicher Titel |
|---|---|---|
| lov_finding_01dbd6e60b6f508a | Finanz-Anomalien | Regional finance roles trigger cross-tenant invoice scans |
| lov_finding_a486bc2dbe97a662 | Finanz-Anomalien | Regional finance users trigger scans of all accounting regions |
| lov_finding_0cbf4c4599c68941 | Inkasso-Fallbewertung | Any finance user can change another business's collection scores |
| lov_finding_0cbf4c4599c68941_325cc917 | Inkasso-Fallbewertung | Scoring handler bypasses finance case tenant scope |
| lov_finding_0cbf4c4599c68941_dd899fa3 | Inkasso-Fallbewertung | Any finance user can change another business's collection scores |
| lov_finding_5531f69cd7aaa315 | Inkasso-Fallbewertung | AI scoring updates collection cases across tenant scope |
| lov_finding_f3f64a7618c2be15 | Inkasso-Fallbewertung | AI scoring updates collection cases across tenant scope |
| lov_finding_038d42b91734eb45 | Sichere Tabellenexporte | Any workspace member can make document reports run formulas |
| lov_finding_0f32d69f370ebec9 | Sichere Tabellenexporte | Anyone with a link can inject formulas into staff CSV exports |
| lov_finding_1b1334b4eb5f676f | Sichere Tabellenexporte | Any workspace member can make bank exports run formulas |
| lov_finding_1b3c89346cd1b9a7 | Sichere Tabellenexporte | Customers can put formulas in staff spreadsheet exports |
| lov_finding_296ecccd06ebdc19 | Sichere Tabellenexporte | Any workspace member can embed formulas in cost exports |
| lov_finding_2dd3d018aad3a1dc | Sichere Tabellenexporte | Any workspace member can make catalog exports run formulas |
| lov_finding_3ac58bda196e1252 | Sichere Tabellenexporte | Anyone can place formulas in analytics exports |
| lov_finding_3e5649c0e2b4fdc1 | Sichere Tabellenexporte | Any workspace member can put formulas in role-request exports |
| lov_finding_47c516bf79325c89 | Sichere Tabellenexporte | Any workspace member can add formulas to audit reports |
| lov_finding_4dae28ce19ac1dfb | Sichere Tabellenexporte | Any workspace member can make customer exports run formulas |
| lov_finding_767438b1724519c5 | Sichere Tabellenexporte | Any workspace member can add formulas to shared reward-code exports |
| lov_finding_76945bb32b730aa5 | Sichere Tabellenexporte | Any workspace member can add formulas to audit reports |
| lov_finding_abecb1a7e574f1bd | Sichere Tabellenexporte | Any workspace member can embed formulas in cost exports |
| lov_finding_c7105f23a07baab8 | Sichere Tabellenexporte | Anyone can place formulas in device-detail exports |
| lov_finding_e5f916e32dc0134b | Sichere Tabellenexporte | Workspace members can place formulas in package exports |
| lov_finding_f777ac281c9f0ec5 | Sichere Tabellenexporte | Anyone with a link can inject formulas into staff CSV exports |
| lov_finding_06eae87937d60eef | Mietanfrage-Mailausgabe | Anyone can inject markup into rental-request emails |
| lov_finding_1cf985cadb57e6af | Mietanfrage-Mailausgabe | Anyone can place markup in rental inquiry emails |
| lov_finding_0385b4416e82b808 | Dokument-Signaturrechte | Signature requests bypass the send-role gate |
| lov_finding_4603653a4deab442 | Dokument-Signaturrechte | Signature requests bypass the send-role gate |
| lov_finding_98051a4a477129d7 | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_995e8492b22e117a_0917e69d | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_995e8492b22e117a_2c45f78d | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_995e8492b22e117a_56fbead6 | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_995e8492b22e117a_73e5c11f | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_995e8492b22e117a_da6407dd | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_afb3318d793ba926 | Dokument-Signaturrechte | Any signed-in user can request signatures on others' documents |
| lov_finding_0af61158ea806ec0 | Zugewiesene Dokumentfreigabe | A null approver lets any signed-in user approve a document |
| lov_finding_2d96488747bd90ab | Zugewiesene Dokumentfreigabe | Unassigned approval states can be decided by any signed-in user |
| lov_finding_255abc32abd2230b_0a6e7dc8 | Auftragsgebundene Bewertungseinladung | Any signed-in user can change another review invitation |
| lov_finding_255abc32abd2230b_21643350 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_258d62d4 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_385fa234 | Auftragsgebundene Bewertungseinladung | Any signed-in user can change another review invitation |
| lov_finding_255abc32abd2230b_3b789180 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_3b789180_3b789180 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_3b789180_3b789180_1 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_3b789180_3b789180_2 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_3b789180_3b789180_3 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_4a4953ad | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_255abc32abd2230b_50758fc1 | Auftragsgebundene Bewertungseinladung | Any signed-in user can change another review invitation |
| lov_finding_aca0bf1eb36bddcc | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_d51da742f6515a44 | Auftragsgebundene Bewertungseinladung | Any signed-in user can access another order’s review token |
| lov_finding_124b87a160256c01 | Finanz-Protokollexport | Any signed-in user can export finance audit logs |
| lov_finding_d827e70493abbc17 | Finanz-Protokollexport | Any signed-in user can export restricted audit logs |
| lov_finding_1db44b11440eae18 | Finanzfreigabe-Aktion | Any signed-in user can approve invoices |
| lov_finding_3a84ba389632eb77_e50601b0 | Finanzfreigabe-Aktion | Any signed-in user can approve invoices |
| lov_finding_de0606301f6fe61f | Finanzfreigabe-Aktion | Any signed-in user can approve invoices |
| lov_finding_1c359ed42fa063e4 | Zahlungs-Vorankündigung | Any signed-in user can send notices to other customers |
| lov_finding_6f0047eafdff148c | Zahlungs-Vorankündigung | Any signed-in user can trigger recurring-payment notices |
| lov_finding_74e13969233e5319 | Zahlungs-Vorankündigung | Any signed-in user can send payment reminders to customers |
| lov_finding_9f3124894231b035 | Zahlungs-Vorankündigung | Any signed-in user can send payment reminders to customers |
| lov_finding_c1f9a9f53f9c0792_3be70c29 | Zahlungs-Vorankündigung | Any signed-in user can trigger recurring-payment notices |
| lov_finding_c1f9a9f53f9c0792_59b7340e | Zahlungs-Vorankündigung | Any signed-in user can send payment notices to customers |
| lov_finding_c1f9a9f53f9c0792_5d531033 | Zahlungs-Vorankündigung | Any signed-in user can send payment reminders to customers |
| lov_finding_da722e431603e2f7 | Zahlungs-Vorankündigung | Any signed-in user can enumerate customer payment profiles |
| lov_finding_0349ba1a6eedfe83 | Offene Zahlungsantragserfassung | Any finance user can submit a pre-approved payment |

Historisches V7-Ledger: 23 zuordenbare native Einträge in progress.csv nachgeführt; 40 neuere Identitäten bleiben in dieser aktuellen Manifestliste erhalten, statt die historischen Scanquellen zu verfälschen.

Der unveränderte historische Ledgergenerator bricht vor der Ausgabe mit dem vorbestehenden Fehler `KeyError: 'Uni'` ab. Die Fortschrittsmarker sind gespeichert, die erzeugte historische Anzeige wurde deshalb nicht aktualisiert. Der nicht ausgewählte Generator wurde nicht umgebaut; keine aktuelle Gesamtabnahme aus dem historischen Ledger abgeleitet.
