# eAnamnese Selfservice-Zahlung – ENTWURF (Stand 26.12.2026)

**Status: nicht aktiv, nicht bereitgestellt, an keine Route und keinen Zeitplan angeschlossen.**
Dieser Ordner liegt außerhalb von `supabase/functions` und `supabase/migrations`. Nichts hier wird automatisch gebaut,
bereitgestellt oder ausgeführt. Für den Entwurf wurden keine Live-Daten und keine Zugangsdaten gelesen und nichts geschrieben.

Rollen (vom Betreiber bestätigt): Vertragspartner und alleiniger Rechnungsaussteller ist die **Alix Lasers GmbH** über AlixWork.
eAnamnese liefert Verträge und führt die Kartenzahlung aus; **Stripe ist ausschließlich Zahlungseinzug** (PaymentIntent, keine Stripe-Rechnungen).

## Was der Entwurf ergänzt

Ein zweiter, getrennter Servicekanal `selfservice` neben dem bestehenden Kalendermonatslauf:

| | Bestand (unverändert) | Selfservice (Entwurf) |
|---|---|---|
| Quelle | `eanamnese:production` | `eanamnese:selfservice` |
| Abrechnung | Kalendermonat, ab 01.01.2027, Teilmonate | individueller Vertragsmonat ab Vertragsbeginn, keine Teilmonate |
| Rechnungsschlüssel | `ea-<Vertrag>-<JJJJ-MM>` | `ea-ss-<order_id>-<period_start>` |
| Zahlung | Überweisung, 14 Tage | Karte über eAnamnese/Stripe, Zahlungsergebnis signiert an AlixWork |
| Schlüssel | `sandbox-v1`, `production-v1` | vier eigene Schlüssel (je Umgebung und Richtung) |
| Schalter | `eanamnese` (EIN) | `eanamnese_selfservice` (fehlt = AUS) |

Preise (netto / USt 19 % / brutto, je Vertragsmonat):

| Tarif | Artikel | regulär | Direktstart, Rate 1–12 (5 % Rabatt) |
|---|---|---|---|
| booking | EA-TERM-PLUS | 19,95 / 3,79 / 23,74 | 18,95 / 3,60 / 22,55 |
| anamnesis | EA-ANAM-PLUS | 19,95 / 3,79 / 23,74 | 18,95 / 3,60 / 22,55 |
| booking-anamnesis | EA-PRO | 29,95 / 5,69 / 35,64 | 28,45 / 5,41 / 33,86 |

- **Direktstart:** erste Bruttorate beim Abschluss bezahlt; 12 rabattierte Raten, ab der 13. regulär; Erstlaufzeit 12 Monate.
- **Gratisstart:** 3 Vertragsmonate 0 € ohne Rechnung; ab `first_paid_day` 12 reguläre Raten; Erstlaufzeit 15 Monate.
- Verlängerung jeweils 12 Monate, Kündigungsfrist 3 Monate.

### Befund Artikelpreis und Rabatt
Die bestehende Rechnungsfunktion `ea_prod_issue_at` lässt für einen Tarifartikel **nur den regulären Preis** zu
(abweichender Betrag → `AMOUNT_INVALID`); ein rabattierter Vertrag würde dort als „individueller Vertrag“ ohne Artikel laufen.
Der Entwurf ändert weder Katalog noch Artikel: die Rechnungsposition trägt den **Listenpreis als Einzelpreis** und den Rabatt als
**eigenen ausgewiesenen Betrag** (`discount_mode: 'eur'`, 1,00 € bzw. 1,50 €; Felder wie die vorhandene Positionsrabatt-Logik).

## Dateien

| Datei | Inhalt |
|---|---|
| `SCHNITTSTELLE.md` | Schnittstellenvertrag `ea-selfservice-v1` – **kanonisch** für beide Projekte |
| `reference/vectors.json` | feste Referenzbeispiele (Rümpfe, neun Signaturzeilen, Signaturen) mit künstlichen Schlüsseln und `example.invalid` |
| `RUNBOOK.md` | Aktivierungsschritte, Betrieb, Störfälle, Rückbau |
| `sql/ea_selfservice_ENTWURF.sql.txt` | Entwurf der Datenbankaufrufe – **keine Migration, nie ausgeführt** |
| `src/schedule.ts` | Vertragsstichtage, Laufzeiten, Berliner Kalendertag |
| `src/pricing.ts` | Preise und Rechnungsposition (liest den bestehenden Katalog `tariffs.ts` nur) |
| `src/wire.ts` | Signatur, Schlüsseltrennung, strenge Eingabeprüfung |
| `src/core.ts` | Vertragsübernahme, täglicher Selfservice-Lauf, Zahlungsergebnis, Kündigung |
| `src/handler.ts` | HTTP-Schicht (nicht angeschlossen) |
| `tests/*` | lokale Tests; `memory_store.ts` ist die Arbeitsspeicher-Attrappe |

## Tests ausführen (lokal, ohne Datenbank und ohne Zugangsdaten)

```
cd drafts/eanamnese-selfservice-payment
deno test --node-modules-dir=none --allow-read --allow-env=EA_SS_WRITE_SAMPLE --allow-net=alixwork.de tests/
```
`--allow-net=alixwork.de` braucht nur der Muster-PDF-Test: der bestehende Renderer lädt den öffentlichen Briefbogen (lesend).

Ergebnis 26.12.2026 (nach Kompatibilitätsnachtrag): **37 von 37 bestanden** (33 bisherige + 4 Referenztests). Bestehende Schnittstellentests unverändert **83 von 83 bestanden**.

### Was gemockt ist und was nicht

| Ebene | Stand |
|---|---|
| Stichtage, Preise, Signatur, Eingabeprüfung, Ablaufentscheidungen (`src/`) | echter Entwurfscode, direkt getestet |
| Datenbank (Transaktionen, Nummernkreis, Zahlungsbuchung) | **Attrappe** im Arbeitsspeicher, Nummern `RE-MOCK-…` |
| SQL-Entwurf | **nicht ausgeführt**, nicht getestet |
| Stripe, eAnamnese-Gegenstück, Mailversand | **Attrappen**; kein Netzaufruf |
| Rechnungs-PDF | bestehender Renderer im internen **Mustermodus** (`MUSTER-…`), kein echter Beleg |
| Bestehender Monatslauf | echte bestehende Tests, unverändert erneut ausgeführt |

Abgedeckt: 3 Tarife × 2 Modi; 12 rabattierte Raten und 13. regulär; 0 Rechnungen an jedem Tag der Gratiszeit; Zahlungsausfall und 3DS;
doppeltes Ereignis, doppelter und paralleler Lauf; Abbruch vor/nach dem Datenbankabschluss; bezahlt vor Rechnung; unklare Zahlungsanforderung;
Versandfehler; Kundenzuordnung; Erstattung/Rückbelastung; Schalter AUS; Monatsende, Schaltjahr, Berliner Tagesgrenze; Kündigung und Verlängerung;
Kanaltrennung zum Bestand.

## Kompatibilitätsnachtrag 26.12.2026 (Abgleich mit dem eAnamnese-Gegenstück)

- eAnamnese-Basis ist der reale Funktionspfad `/functions/v1/selfservice-alixwork-collect` (`POST /payment-collections`, `GET /payment-collections/{collection_id}`); AlixWork-Basis unverändert.
- Einheitlich neun Signaturzeilen und vier Key-Ids in beiden Richtungen.
- `payment.result`: `payment_intent_id` darf nur bei `failed` + `failure_code = not_created` `null` sein; sonst Pflicht.
- Neue rein lesende Vorabprüfung `POST /preflights`: harte Sperre vor jeder Zahlungsfreigabe bei unklaren Firmendaten oder fehlender/nicht eindeutiger Kundennummer.
- `reference/vectors.json` als gemeinsame, nachrechenbare Referenz. Integration beider Seiten: dieselbe Datei laden, Signatur aus `signing_lines` und dem künstlichen Schlüssel bilden, mit `X-EA-SS-Signature` vergleichen.

Weiterhin **nicht** gelöst und Blocker: Kundenneuanlage (B3, Entscheidung des Betreibers steht aus), SQL-Zahlungsbuchung (B6), Sperre gegen doppelten Einzug/Mahnung in den bestehenden Wegen (B2), Rechnungs-PDF (B1).

## GO-LIVE-BLOCKER (vor jeder Aktivierung zu lösen)

- **B1 Rechnungs-PDF:** Der bestehende Renderer kennt keine Rabattspalte und im Normalmodus nur „Bitte überweisen Sie …“ samt Bankverbindung.
  Für Selfservice-Rechnungen braucht es eine Variante „per Karte bezahlt am …“ bzw. „wird per Karte eingezogen“ ohne Überweisungsaufforderung.
- **B2 Mahnwesen, ALIX COLLECT, SEPA:** Jede Rechnung wird in Echtzeit in ALIX COLLECT übernommen und erscheint in überfälligen Posten.
  Eine offene Selfservice-Rechnung (Einzug läuft, fehlgeschlagen oder 3DS offen) darf dort ohne Freigabe weder gemahnt noch per SEPA eingezogen werden.
  Der Entwurf setzt nur die Kennzeichen `payment_channel` / `collection_hold`; dass alle bestehenden Wege sie beachten, ist **nicht geprüft**.
- **B3 Kundenzuordnung:** Zugeordnet wird nur über die exakte AlixWork-Kundennummer (nie über Namen, nie automatische Neuanlage).
  Neue Selbstbucher haben meist keine Nummer → Vertrag landet in der Prüfung, beim Direktstart ist dann **bezahlt, aber noch keine Rechnung**.
  Die Vorabprüfung (`POST /preflights`) sperrt deshalb die Zahlungsfreigabe, solange keine eindeutige Kundennummer vorliegt.
  Es fehlt der entschiedene Ablauf: wer legt den Kunden an, wie schnell, und meldet eAnamnese danach die Nummer. Der Entwurf erfindet dafür keine Freigabe.
- **B4 Stichtag-Konflikt:** „3 Kalendermonate gratis“ widerspricht „Laufzeit nach individuellen Vertragsmonaten“. Umgesetzt sind
  **3 Vertragsmonate ab Vertragsbeginn** (Beginn 30.11.2026 → erster Zahltag 28.02.2027 → nächster Stichtag 30.03.2027, immer vom ursprünglichen Vertragsbeginn). Bei echten Kalendermonaten wären Stichtag und Laufzeitende neu zu rechnen.
- **B5 Gegenrichtung der Kanaltrennung:** Der Entwurf weist Selfservice für ein Studio aus dem Bestand ab. Der bestehende Vertragseingang
  prüft umgekehrt nicht, ob ein Studio schon Selfservice hat – das erfordert eine kleine, eigens freizugebende Änderung am Bestand.
- **B6 Zahlungsbuchung und SQL:** Der Rumpf für das Zahlungsergebnis ist im SQL-Entwurf nur beschrieben; Buchungsstruktur
  (`finance_transactions`, Saldo) und Inlands-/Empfängerprüfung müssen gegen den Live-Stand bestätigt und zurückgerollt getestet werden.

## Offene Entscheidungen

- **E1 Rabattausweis:** 5 % auf den Nettopreis, gerundet auf 18,95 / 28,45 → ausgewiesener Rabatt 1,00 / 1,50 € (rechnerisch 5,01 %). Text „5 %“ so in Ordnung?
- **E2 Stichtag am Monatsende:** Anker ist der Vertragsbeginn (31.01. → 28.02. → 31.03.). Alternative: dauerhaft auf den 28. festlegen.
- **E3 Kündigungstermin `cancel_by`:** umgesetzt als letzter Zugangstag = Tag vor (Laufzeitende − 3 Monate). Rechtlich bestätigen.
- **E4 Rechnungsdatum und Fälligkeit:** Rechnung am Vertragsstichtag, sofort fällig (kein 14-Tage-Ziel).
- **E5 Reihenfolge Folgemonat:** erst Rechnung, dann Zahlungsanforderung (umgesetzt) – oder erst Einzug, dann Rechnung.
- **E6 Fehlgeschlagene Zahlung, Erstattung, Rückbelastung:** nur Prüfvermerk, keine automatische Mahnung, Gutschrift oder Zugangssperre. Wer entscheidet, nach wie vielen Tagen?
- **E7 Frühester Vertragsbeginn:** Einstellung `earliest_contract_start` (Bestand rechnet erst ab Januar 2027) – welches Datum?
- **E8 Tarifwechsel, Pause, Preisänderung** in Selfservice-Verträgen: nicht Teil von v1; jede solche Meldung wird abgelehnt.
