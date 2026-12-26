# Runbook – eAnamnese Selfservice-Zahlung (ENTWURF, 26.12.2026)

Dieses Runbook beschreibt die **spätere** Aktivierung. Heute ist nichts davon ausgeführt. Jeder Schritt mit ⛔ braucht eine eigene ausdrückliche Freigabe.

## 0. Voraussetzungen (alle offen)

1. Go-Live-Blocker B1–B6 und Entscheidungen E1–E8 aus `README.md` schriftlich entschieden.
2. Gegenstück bei eAnamnese nach `SCHNITTSTELLE.md` umgesetzt; beide festen Origins gegenseitig bestätigt.
3. Vier neue Schlüssel erzeugt und auf beiden Seiten als Geheimnis hinterlegt (nie im Chat, nie im Code). Die Werte in `reference/vectors.json` sind künstlich und dürfen nie als echte Schlüssel verwendet werden.
4. Beide Seiten rechnen alle Beispiele aus `reference/vectors.json` lokal nach (AlixWork: `tests/reference_test.ts`) – ohne Netz, vor jedem Sandbox-Schritt.
5. Entscheidung zur Kundenneuanlage (B3) liegt vor; bis dahin antwortet die Vorabprüfung für Studios ohne Kundennummer immer `blocked`.

## 1. Reihenfolge der Aktivierung

| # | Schritt | Wirkung | Rücknahme |
|---|---|---|---|
| 1 | SQL-Entwurf gegen den Live-Stand prüfen, fehlende Rümpfe ergänzen, als Migration einreichen ⛔ | nur neue Funktionen + ein Teilindex; Schalter fehlt = AUS | Funktionen löschen |
| 2 | Zurückgerollter Prüflauf in der Datenbank (wie beim Tarifartikel-Test): 3 Tarife × 2 Modi, Wiederholung, Sperrfälle | nichts bleibt gespeichert | – |
| 3 | `src/` in `supabase/functions/eanamnese-api/selfservice/` übernehmen, Routen anschließen, Tests mitnehmen ⛔ | Endpunkte antworten `403 ENVIRONMENT_DISABLED` | Routen entfernen |
| 4 | PDF-Variante (B1) und Mahn-/Collect-/SEPA-Sperre (B2) umsetzen und testen ⛔ | – | – |
| 5 | Nur `eanamnese-api` bereitstellen; unsigniert 401, signiert 403 prüfen ⛔ | Bestand unverändert | vorige Version |
| 6 | Sandbox-Schlüssel aktiv: signierte Sandbox-Suite beider Seiten (nur Simulation) | keine Rechnung, keine Mail | – |
| 7 | Vorher-Zähler (Kunden, Rechnungen, Mails, Nummernkreise) festhalten | – | – |
| 8 | `eanamnese_selfservice.enabled = true`, `collection_enabled = false`, `earliest_contract_start` setzen ⛔ | Verträge werden angenommen; Direktstart-Rechnungen entstehen | Schalter aus |
| 9 | Ein echter Pilotvertrag je Modus mit ausdrücklich benanntem Studio ⛔ | erste echte Rechnung | Storno über Buchhaltung |
| 10 | `collection_enabled = true` und eigener täglicher Zeitplan `selfservice-run` ⛔ | Folgemonate werden abgerechnet und eingezogen | Zeitplan anhalten, Schalter aus |

Der bestehende Zeitplan `eanamnese-monthly-billing` und die Einstellung `eanamnese` werden in keinem Schritt verändert.

## 2. Täglicher Betrieb (nach Aktivierung)

- Ein Lauf je Tag (Berliner Datum). Mehrfaches oder paralleles Starten ist unschädlich.
- Je Vertrag höchstens **eine** neue Rechnung pro Lauf; fehlen mehrere Vertragsmonate → `BACKLOG_REVIEW`, keine automatische Nachberechnung.
- Vorschau: Lauf mit `dry_run` zeigt `would_create`, schreibt nichts.

## 3. Zustände und was zu tun ist

| Zustand | Bedeutung | Automatisch | Mensch |
|---|---|---|---|
| Vorabprüfung `blocked` | Firmendaten oder Kundennummer unklar | eAnamnese gibt keine Zahlung frei; nichts gespeichert | Kunden klären; keine Freigabe von Hand am System vorbei |
| Zahlung `failed` mit `not_created` | bei Stripe ist nachweislich kein Einzug entstanden | nichts: keine neue Anforderung | wie `failed`; nie für unklare Ausgänge verwenden |
| Vertrag `review_required` | Kunde nicht eindeutig, kein Empfänger, Ausland, Mandant gesperrt, Firma nicht verifiziert | nichts; Zahlung bleibt gehalten | Kunden prüfen/anlegen, dann verknüpfen (Super Admin, protokolliert) |
| `invoice pending` | Rechnung nach Abbruch noch nicht erstellt | nächster Lauf erstellt sie und bucht die gehaltene Zahlung | – |
| Zahlung `open`, Anforderung `accepted` | Einzug läuft | wartet auf `payment.result` | nach 3 Tagen ohne Ergebnis bei eAnamnese nachfragen |
| Anforderung `uncertain` / `requested` | Antwort unklar | nur lesender Abgleich; erneutes Senden erst nach „unbekannt“ | bei Dauerzustand eAnamnese kontaktieren |
| Anforderung `rejected` | eAnamnese-Vertrag weicht ab | nichts | Vertrag beider Seiten vergleichen; kein Einzug bis geklärt |
| Zahlung `failed` | Karte abgelehnt | nichts: kein zweiter Einzug, **keine Mahnung** | Entscheidung nach E6 |
| Zahlung `requires_action` | 3DS/SCA offen | wartet | Kunde bestätigt auf der eAnamnese-Seite |
| Prüfvermerk `DUPLICATE_PAYMENT` | zweite Zahlung zur bezahlten Rechnung | keine Buchung | eAnamnese erstattet die zweite Zahlung |
| Prüfvermerk `AMOUNT_MISMATCH` / `PAYMENT_INTENT_REUSED` | Zahlung passt nicht | keine Buchung | mit eAnamnese klären |
| `refund_review` / `dispute_open` / `dispute_lost` | Geld zurück oder strittig | Rechnung unverändert | Buchhaltung: Gutschrift/Storno nach E6 |
| Versand `uncertain` | Mailanbieter-Antwort unklar | **nie** erneut | Postausgang prüfen, ggf. von Hand senden |
| Versand `failed` | endgültig abgelehnt | nächster Lauf versucht es erneut | Adresse prüfen |
| `MARKER_WITHOUT_INVOICE` | Protokoll ohne Rechnung | gesperrt | technische Prüfung, nichts von Hand anlegen |

## 4. Abgleich (monatlich empfohlen)

Rein lesend: Summe der gebuchten Zahlungseingänge je Vertragsmonat gegen die Stripe-Auszahlungsliste von eAnamnese;
jede `payment_intent_id` genau einmal; offene Rechnungen des Kanals mit Zustand ≠ `paid` einzeln ansehen.

## 5. Notfall

1. `eanamnese_selfservice.enabled = false` → alle Endpunkte `403`, Lauf übersprungen, keine neue Rechnung. Bereits erstellte Rechnungen bleiben.
2. Eigenen Zeitplan anhalten. Den bestehenden Monatslauf nicht anfassen.
3. eAnamnese informieren: Zahlungsergebnisse im Postausgang behalten und nach Wiedereinschalten mit denselben `event_id` senden – nichts geht verloren, nichts wird doppelt gebucht.

## 6. Was dieses Runbook nicht abdeckt

Tarifwechsel, Pause und Preisänderung in Selfservice-Verträgen (E8); Zugangssperre bei Zahlungsverzug; Gutschriftenlauf.
