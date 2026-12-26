# eAnamnese – Sandbox-Monatsstatus, 26.12.2026

## Ursache
`simulateMonth` berechnet null berechenbare Tage korrekt, initialisiert seine Statusmetadaten aber mit `ready`. Für eine voll pausierte Monatsperiode setzt es den Status nur auf `paused`, wenn die jüngste Vertragsfassung ebenfalls `paused` ist. Nach einer Fortsetzung steht sie `active` – dadurch blieb `ready` trotz `billable=false`, 0 Tagen und `reason=PAUSED`. Vor Vertragsbeginn oder in Gratis-/Nullpreis-Monaten blieb ebenfalls der voreingestellte Status stehen.

## Korrektur (ausschließlich Sandbox)
Die Sandbox normalisiert die Statusmetadaten nach der vorhandenen Monatsberechnung. `ready` verlangt `billable=true` und mehr als 0 berechenbare Tage. Ein nicht berechenbarer Monat meldet `paused` bei PAUSED, `ended` bei ENDED, sonst `not_billable`; fehlende oder gesperrte Konfiguration bleibt separat. Der Status in `simulation` und `billing` stimmt überein. Keine Beträge oder Rechnungsdaten für nicht berechenbare Monate. Auch alte gespeicherte Event-Wiederholungen werden in der Antwort normalisiert, ohne neue Event-/Vertragsstände zu schreiben.

Die produktiven Implementierungen `prod.ts`, `rules.ts`, `handler.ts` und die Produktions-Datenbankfunktionen wurden für diesen Sandbox-Auftrag nicht geändert. Der bestehende echte Rechnungslauf verwendet dieselbe Monatsberechnung und prüft `billable` vor der Erstellung. Ein zusätzlicher isolierter Test beweist: die gesamte Februar-Pause wird nach März-Fortsetzung übersprungen, keine 0-EUR-Rechnung und keine Mail.

## Alle Sandbox-Werte von simulated_status
| Wert | Bedeutung |
|---|---|
| ready | Berechenbarer Monat mit mindestens einem berechenbaren Tag; nur simuliert, keine echte Rechnung. |
| paused | Monat vollständig durch Pause ausgeschlossen; reason=PAUSED. |
| ended | Monat nach wirksamem Vertragsende; reason=ENDED. |
| not_billable | Aus anderen Gründen nicht berechenbar: vor Vertragsbeginn/erster Abrechnung, Gratisphase, Nullpreis oder keine berechenbaren Tage. |
| pending_configuration | Pflichtbestätigungen fehlen; keine Rechnung. |
| blocked | Vertrag/Abrechnungsbedingungen oder Empfänger gesperrt/nicht unterstützt; keine Rechnung. |

## Signiert gegen die bereitgestellte Sandbox geprüft
Einmaliger geschützter Server-Prüflauf, HTTP 200 (request_id 28640), 8/8 Prüfungen bestanden. Ausschließlich TEST-ALIX-0001 und eindeutig künstliche selftest-Verträge; tatsächlicher eigener Testpreis 39 EUR netto. Schlüssel und Signaturen wurden nicht ausgegeben.

| Prüfung | Erwartet | Erhalten |
|---|---|---|
| Versionen 1 aktiv ab 01.01., 2 Pause ab 01.02., 3 Fortsetzung ab 01.03. | 201 je Version | 201 je Version |
| Februar nach Fortsetzung | false, 0 Tage, PAUSED, paused, keine Berechnung/Rechnung | false, 0 Tage, PAUSED, paused in beiden Feldern, netto=null, invoice=not_due |
| Voller Januar | 31 Tage, 39,00 netto, ready | 31 Tage, 3900 Cent, ready |
| Teilpause 10.–19. Februar | 18 Tage, 25,07 netto, ready | 18 Tage, 2507 Cent, ready |
| Vor Vertragsbeginn (Dezember) | not_billable, BEFORE_CONTRACT_START | genau erhalten |
| April nach Kündigung zum 31.03. | ended, ENDED, keine Rechnung | genau erhalten |
| Parallele Wiederholungen | je 200 und replayed=true | genau erhalten |
| Geschäftswirkungen | keine Kundenänderung, Rechnung oder E-Mail | effects jeweils 0/false |

61 isolierte eAnamnese-Tests bestanden (einschließlich bestehender Parallelitäts-/Idempotenztests und produktivem Rechnungs-Probelauf nur im Speicher). Unabhängige Prüfung: 0 kritische/hohe Fehler. Nur `eanamnese-api` für diesen Sandbox-Auftrag bereitgestellt; die Funktion enthält Sandbox und gesperrte Produktionspfade im selben Artefakt, keine separate Sandbox-Funktion existiert.

Produktionsschalter unverändert AUS; keine Einzelkundenfreigabe. Echte Kundenänderungen: 0. Echte Rechnungen: 0. Echte E-Mails: 0. Es wurden nur technische Sandbox-Vertragsstände und Prüfergebnisse gespeichert.
