# Automatische Abläufe, die gerade an einer Anmeldung scheitern

Geprüft: alle 83 Zeitpläne, alle Datenbank-Auslöser und alle Stellen, an denen ein Dienst einen anderen aufruft.
Die meisten automatischen Abläufe laufen schon richtig. **Diese 12 werden abgewiesen**, weil der Zieldienst eine Mitarbeiter-Anmeldung erwartet oder einen falschen Schlüssel bekommt:

## Zeitpläne (laufen von selbst, scheitern still)
| # | Ablauf | Was gerade nicht passiert |
|---|---|---|
| 1 | **Umsatz-Zuordnung**, nachts 03:30 | Die Auswertung, über welchen Kanal Umsatz kam, wird nicht berechnet |
| 2 | **SMS-/E-Mail-Erinnerungen ALIXSMART**, stündlich | Kunden bekommen keine automatischen Registrierungs-Erinnerungen |
| 3 | **Mediapaket-Erinnerungen**, täglich | Keine Erinnerungs-Mails an Kunden mit offenem Mediapaket |
| 4 | **Alix-Sign-Erinnerungen**, täglich | Keine Erinnerung an Kunden mit noch nicht unterschriebenem Angebot |
| 5 | **Zoho-Import Aufträge/Kontakte DE + AT** (3 Zeitpläne, derzeit ausgeschaltet) | Würden beim Einschalten sofort scheitern |
| 6 | **Zoho-Angebote AT** (derzeit ausgeschaltet) | Würde beim Einschalten sofort scheitern |

## Von der Datenbank ausgelöst (sofort bei einer Änderung)
| # | Ablauf | Was gerade nicht passiert |
|---|---|---|
| 7 | **Ticket-Benachrichtigung per E-Mail** an Mitarbeiter (zugewiesen, Erwähnung, SLA, Eskalation) | Mitarbeiter bekommen diese E-Mails nicht |
| 8 | **Kommunikations-Automationen** (neue Nachricht / neue Unterhaltung) | Automatische Regeln im Kommunikationsbereich laufen nicht |
| 9 | **ALIXSMART-Ereignisse** an die Kunden-App | Änderungen werden nicht an ALIXSMART gemeldet |
| 10 | **Rückgabe unterschriebener Dokumente an ALIX DOCS** | Unterschriebene Dokumente landen nicht automatisch wieder in der Akte |
| 11 | **Selbstlernende Dokument-Zuordnung** in ALIX DOCS | Regeln lernen nicht aus Korrekturen |

## Dienst ruft Dienst auf
| # | Ablauf | Was gerade nicht passiert |
|---|---|---|
| 12 | **Mediapaket-Kundenportal → Mail** und **Sammel-Unterschriftsanfragen** | Mails aus dem Kundenportal und Sammelanfragen für Alix Sign werden abgewiesen |

## So würde ich es umstellen
- Jeder dieser Abläufe meldet sich künftig mit dem **internen Serverschlüssel** an, den nur das System kennt (wie die übrigen Zeitpläne schon). Eine Mitarbeiter-Anmeldung ist dann nicht mehr nötig.
- Die Dienste werden dadurch **nicht öffentlich**: Wer von außen ohne diesen Schlüssel kommt, wird weiter abgewiesen. Mitarbeiter behalten ihre bisherigen Rechte, nicht mehr und nicht weniger.
- Zeitpläne, Uhrzeiten und ein-/ausgeschaltete Jobs bleiben, wie sie sind. Die ausgeschalteten Zoho-Importe schalte ich nicht ein.
- Hinweis: Nach der Umstellung laufen Erinnerungen (2, 3, 4) wieder und erreichen echte Kunden.


## Stand 30.11.2026
Alle 12 Abläufe umgestellt (Nutzerentscheidung „Alle 12 umstellen“). Zeitpläne und ein-/ausgeschaltete Jobs unverändert; die Zoho-Importe bleiben ausgeschaltet.
