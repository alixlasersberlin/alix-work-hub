# AlixWork ↔ eAnamnese – Tarifartikel „Termine & eAnamnese“ (Ergänzung v8 zur Schnittstellenbeschreibung v7)

Stand: 26.12.2026. Ergänzt die Abschnitte 4 (Meldungsformat) und 6 (Monatsrechnung) der Version 7. Alles Übrige gilt unverändert: Signatur, Schlüsselkennungen, Idempotenz, Schalter, Kundenzuordnung über die exakte Ext. Kunden-ID, Abrechnung frühestens Januar 2027, Fälligkeit 14 Tage, Gratisphase, Pause, Kündigung, Teilmonate, kein Empfang von Patienten- oder Gesundheitsdaten.

## 1. Verbindlicher Katalog (EUR, netto je Monat, zzgl. 19 % USt)

| package.code | modules (genau) | Artikelnummer | Artikel | netto | USt | brutto | Artikel-ID in AlixWork |
|---|---|---|---|---|---|---|---|
| `booking` | `["booking"]` | EA-TERM-PLUS | Online Terminplaner Studio Plus | 1995 | 379 | 2374 | 3b8a6f5f-51bb-4b93-9bb2-dd4c72946290 |
| `anamnesis` | `["anamnesis"]` | EA-ANAM-PLUS | eAnamnese Plus | 1995 | 379 | 2374 | 3646c742-a358-4daa-a135-561b4b252f6c |
| `booking-anamnesis` | `["booking","anamnesis"]` | EA-PRO | PRO Paket – Online Terminplaner Studio & eAnamnese Plus | 2995 | 569 | 3564 | 6c11447b-e0a7-4aab-a94e-bc902b9a55ea |

Beträge in Cent. PRO enthält beide Module (bis 5 Räume und 5 Mitarbeiter), wird als **eine** Position berechnet und ist 9,95 EUR netto günstiger als zwei Einzeltarife.

Die Artikel liegen in der bestehenden Artikelliste von AlixWork (lokal angelegt, Einheit „Monat“, Dienstleistung, 19 %). Die Zuordnung Paketcode → Artikel ist serverseitig fest hinterlegt (Funktion und Datenbank prüfen unabhängig); Bezeichnung und Preis der Rechnung stammen aus dieser festen Zuordnung, nicht aus dem in der Artikelliste bearbeitbaren Datensatz.

## 2. Was eAnamnese melden muss (unverändertes Format)

Für einen Standardtarif:

- `package.code` = einer der drei Codes, `modules` = genau die Module der Tabelle
- `monthly_price_minor` = 1995 bzw. 2995, `price_basis` = `"net"`, `currency` = `"EUR"`
- `billing.tax_treatment` = `"domestic_standard"`, `billing.vat_rate_basis_points` = 1900, übrige Abrechnungsangaben wie bisher

`package.name` bleibt Anzeigename und bestimmt nicht die Rechnungsposition. Es gibt keine neuen Felder in der Meldung.

## 3. Entscheidung je Leistungsmonat

Maßgeblich ist die im Leistungsmonat geltende Vertragsfassung (wie bisher: höchste Fassung, die am Monatsersten gilt).

| Fall | Ergebnis | `tariff.kind` |
|---|---|---|
| Code bekannt, Module passen, Preis = Tarif netto | eine Position mit Artikelnummer, Einheit Monat, Menge 1 bzw. Tage/Monatstage | `standard` |
| Code bekannt, Module passen, **anderer bestätigter Preis** oder Bruttobasis | Vertragspreis bleibt; bisherige Position „eAnamnese – <Paketname>“, kein Standardartikel, keine Umschreibung | `individual` |
| Code unbekannt | Vertrag und Vermerk werden übernommen, **Rechnung gesperrt** (`PACKAGE_UNKNOWN`) | `blocked` |
| Code bekannt, Module widersprechen | Vertrag und Vermerk werden übernommen, **Rechnung gesperrt** (`PACKAGE_MODULES_MISMATCH`) | `blocked` |

Teilmonate: Betrag = Tarif netto × berechenbare Tage / Monatstage, kaufmännisch gerundet (z. B. 12 von 31 Tagen bei 19,95 EUR = 7,72 EUR netto, Menge 0,3871).

## 4. Neue Antwortfelder (zusätzlich, sonst unverändert)

Antworten auf `contracts/sync` und `contracts/{id}/status` in Sandbox und Produktion enthalten zusätzlich:

```json
"tariff": { "kind": "standard", "package_code": "booking-anamnesis", "article_number": "EA-PRO",
            "article_name": "PRO Paket – Online Terminplaner Studio & eAnamnese Plus", "unit": "Monat",
            "net_minor": 2995, "tax_minor": 569, "gross_minor": 3564 }
```

bzw. `{ "kind": "individual", "package_code": "...", "reason": "CONFIRMED_CONTRACT_PRICE" }` oder `{ "kind": "blocked", "package_code": "...", "reason": "PACKAGE_UNKNOWN" | "PACKAGE_MODULES_MISMATCH" }`.

In der Produktion steht bei gesperrtem Paket zusätzlich `billing.status = "blocked"` mit demselben Grund. In der Sandbox ist `tariff` reine Auskunft; der simulierte Monatsstatus bleibt wie bisher.

## 5. Schutz vor Doppel- und Fehlabrechnung

- Weiterhin höchstens eine Rechnung je Vertrag und Leistungsmonat (eindeutiger Schlüssel), genau eine Position.
- PRO wird nie zusätzlich als Einzelmodul berechnet; ein PRO-Vertrag kann nicht mit einem Einzelartikel berechnet werden und umgekehrt (`ARTICLE_MISMATCH`).
- Die Datenbank prüft vor jeder Rechnung erneut: Artikelnummer bekannt, Paket/Module/Preis im gespeicherten Vertrag vorhanden, Betrag exakt = Tarif bzw. anteiliger Betrag, Artikel in der Artikelliste aktiv (`ARTICLE_UNKNOWN`, `ARTICLE_MISMATCH`, `AMOUNT_INVALID`, `PERIOD_INVALID`, `ARTICLE_MISSING`).
- Wird ein Tarifartikel in der Artikelliste deaktiviert, gelöscht oder umnummeriert, entsteht für diesen Tarif keine Rechnung, bis er wieder aktiv ist.

## 6. Nachweise vom 26.12.2026

- Automatische Tests der Schnittstelle: 77 von 77 bestanden (darunter alle drei Preise, Artikelzuordnung, PRO einmalig, Teilmonat, Wiederholung, Tarifwechsel, Altvertrag unverändert, unbekanntes Paket, Manipulationsversuche).
- Signierter Sandbox-Lauf (nur künstlicher Kunde TEST-ALIX-0001): 8 von 8 Prüfungen bestanden.
- Vollständig zurückgerollter Prüflauf der echten Rechnungserzeugung mit künstlichem Kunden: 19,95 + 3,79 = 23,74; 19,95 + 3,79 = 23,74; 29,95 + 5,69 = 35,64; Teilmonat 7,72 + 1,47 = 9,19; Altvertrag 49,00 + 9,31 = 58,31 ohne Artikel; Wiederholung jeweils ohne zweite Rechnung; sechs Manipulations- und Sperrfälle abgewiesen. Nichts davon blieb gespeichert.
- Bestand nach den Tests: 0 produktive eAnamnese-Verträge, 0 eAnamnese-Rechnungen, 0 eAnamnese-E-Mails, 0 eAnamnese-Kundenvermerke; Kunden 3266 und Rechnungen 8414 unverändert; Schalter unverändert.
