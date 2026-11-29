# Product Hub: zwei gezielte Einzelkorrekturen

## Umfang

Auftrag „OK weiter“ nach Sichtung bestehender Product-Hub-Befunde. Keine neue Sicherheitsprüfung, keine Aktivierung und keine weiteren Bereinigungen.

| Bestehender Befund | Korrektur | Nachweis |
| --- | --- | --- |
| `lov_finding_56d0c79c1318c3ea` | COM-Renderdiagnose akzeptiert ausschließlich HTTPS auf alix-lasers.com/www.alix-lasers.com und die exakten bestehenden Produktpfade des Canary-Geräts. Jede Weiterleitung wird vor dem Abruf erneut geprüft; maximal vier Abrufe, zehn Sekunden. Andere Geräte, fremde Ziele, interne Adressen, Zugangsdaten und Suchparameter werden abgewiesen. | Fünf Deno-Tests bestanden; Deno-Prüfung des vollständigen Handlers bestanden; Funktion bereitgestellt, source SHA-256 `b672328ee073c5daade9225a67f23117f2ea7a52a4fc17344a824972e051e542`. Live-Aufruf ohne Anmeldung: 401. Angemeldeter 400-/Erfolgsablauf nicht verfügbar. |
| `lov_finding_bb5f669412527726` | Direkte Browser-Einträge in ch_releases gesperrt, damit frei gewählte Freigabestatus/Autoren nicht als echte Freigaben eingetragen werden. Historie, WORM-Schutz und vorhandener serverseitiger Anlageweg bleiben unverändert. | Migration `20261129115832_d0f5b5dd-0b1e-49a3-b6c2-1662afbc8792.sql` erfolgreich. Tatsächlicher Einfügeversuch unter Rolle authenticated wurde abgewiesen; Test vollständig zurückgenommen. Leserecht, service_role-Anlage und aktiver WORM-Trigger durch SQL-Test bestätigt. |

Genau diese zwei vorhandenen Scanner-IDs wurden als behoben gemeldet; keine anderen Befunde geschlossen oder ignoriert. Die alte Originalkennung des URL-Befunds im Ledger verweist weiterhin auf dieselbe native Identität.

## Einordnung des Freigabebefunds

Der Befund betrifft **neue gefälschte Freigabeeinträge**, nicht die Änderung bestehender WORM-Snapshots. Die Betriebsmodi in ph_settings/ph2_activation besitzen bereits einen geschützten Trigger; daran wurde nichts geändert. Der bestehende serverseitige Content-Hub-Freigabeweg wurde nicht neu abgenommen oder geändert.

## Grenzen und unveränderte Sperren

- Kein vollständiger Sicherheitsnachweis: vorhandener Tiefenscan weiterhin unvollständig. Keine neue Prüfung gestartet und keinen erfolgreichen Freigabenachweis erzeugt.
- 355 weitere Scannerbefunde unverändert; 277 Datenbankhinweise bestanden schon vor dieser Migration, keine neuen durch die Migration.
- Vorher/nachher gelesen: `enabled=false`, `emergency_stopped=true`, DE/COM jeweils `mode=blocked`, kein ausgewähltes Pilotgerät.
- Keine Änderung von Produktdaten, gespeicherten Gerätekennungen, Preisen, Schlüsseln, Sicherungen oder Zeitplänen; kein Webseitenversand und keine Veröffentlichung.
- Keine nutzbare angemeldete Sitzung: das externe Supabase stellt über Lovable keine Sitzung aus. Angemeldete COM-Renderdiagnose bleibt deshalb offen, nicht als geprüft ausweisen.
- Vorhandene Regeln für den DE-Einzelgeräte-Pilot und den bewussten Restore-Verzicht bleiben unverändert. Diese zwei Korrekturen sind keine Livefreigabe.

Tests verbleiben im Projekt: `supabase/functions/product-hub-com-canary/render-url_test.ts` und `scripts/security/producthub-release-insert-regression.sql`.