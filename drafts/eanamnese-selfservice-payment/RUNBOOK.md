# Runbook – eAnamnese Selfservice-Zahlung (ENTWURF, 26.12.2026)

Dieses Runbook beschreibt die **spätere** Aktivierung in der echten Umgebung. Heute ist nichts davon ausgeführt. Jeder Schritt mit ⛔ braucht eine eigene ausdrückliche Freigabe.

**Stand 26.12.2026 abends:** Die AlixWork-Seite ist im Entwurfsordner vollständig umgesetzt und lokal gegen PostgreSQL getestet (B1, B2, B3, B5, B6, Kartenbestätigung, unklarer Ausgang; siehe `README.md`).
Die gemeinsame Erprobung läuft zuerst in der isolierten Testumgebung nach `TESTBRANCH_RUNBOOK.md`. Wo dieses Runbook noch von fehlenden Rümpfen oder einer rein lesenden Vorabprüfung spricht, gilt `README.md`.

## 0. Voraussetzungen (alle offen)

Verbindliche Betreiberkorrektur 26.12.2026, 19:29 UTC: Selfservice-Webseitenbetreiber/Aussteller/Absender aus `src/issuer.ts` verwenden:
Alix Lasers GmbH, Zeppelinstraße 3, 12529 Schönefeld-Waltersdorf, Deutschland; Tel. +49 30 577 127 45, Fax +49 30 577 127 46,
help@alix-operation.de (auch Antwortadresse); Amtsgericht Berlin-Charlottenburg, HRB 245388, USt-IdNr. DE321691012.
Bisherige Vertretungsangabe unverändert lassen bis die aktuelle natürliche Person genannt wird; keine weitere Steuernummer erfinden.
Nur neuer Checkout-/Rechnungs-/Support-Draft, keine historischen Belege/Verträge, keine erneute Änderung der separat aktualisierten Live-Content-Zeile.
Vor Aktivierung Absenderfreigabe prüfen. Bis dahin ausschließlich lokale MUSTER/TEST-PDFs
und Fake-Mailadapter; keine tatsächlichen Mails an diese Adresse oder Kunden. Bestehende technische Sperren bleiben unverändert.

1. Go-Live-Blocker B1–B6 und Entscheidungen E1–E8 aus `README.md` schriftlich entschieden.
   - Fassungen `EA-B2B-2026-12-26-V1.0` und `EA-KARTE-2026-12-26-V1.0`: vom Betreiber am 26.12.2026 freigegeben, **nicht rechtlich geprüft**. Vor dem Live-Betrieb `documents_required = true` setzen (ohne angenommene Fassungen kein Vertrag); eAnamnese muss `documents` senden und `payment_authorization.revoked` melden (SCHNITTSTELLE.md, Abschnitt 8).
2. Gegenstück bei eAnamnese nach `SCHNITTSTELLE.md` umgesetzt; beide festen Origins gegenseitig bestätigt.
3. Vier neue Schlüssel erzeugt und auf beiden Seiten als Geheimnis hinterlegt (nie im Chat, nie im Code). Die Werte in `reference/vectors.json` sind künstlich und dürfen nie als echte Schlüssel verwendet werden.
4. Beide Seiten rechnen alle Beispiele aus `reference/vectors.json` lokal nach (AlixWork: `tests/reference_test.ts`) – ohne Netz, vor jedem Sandbox-Schritt.
5. B3 ist am 26.12.2026 um 18:41 UTC fachlich entschieden: nach Firmen-/E-Mail-Prüfung eindeutige Bestandskunden wiederverwenden bzw. eindeutig verifizierte Neukunden automatisch anlegen; Dubletten/unklare Daten manuell vor Zahlung klären. Umsetzung und gemeinsame Abnahme fehlen; ohne bestätigte Kundennummer bleibt die unveränderte Vorabprüfung `blocked`.

### Dokumentarischer Nachtrag: Umsetzung und gemeinsamer Co-Test separat

Kein Schritt wird durch diesen Nachtrag aktiviert. AlixWork (Alix Lasers GmbH) stellt allein Rechnungen aus; Stripe zieht ausschließlich Zahlungen ein. Wire-v1, HMAC, Header, Referenzbeispiele und vorhandene Sperren bleiben unverändert. Vor jeder späteren Aktivierung sind folgende **noch nicht ausgeführte** gemeinsame Tests erforderlich:

| Fall | Abnahmekriterium |
|---|---|
| Verifizierter Bestandskunde | Firmen-/E-Mail- und Identity-Nachweise serverseitig prüfen; genau den eindeutigen vorhandenen Kunden wiederverwenden, keine Neuanlage |
| Verifizierter Neukunde, Wiederholung/Race | Atomare/idempotente Anlage: parallele Anfragen, Wiederholungen und Abbruch erzeugen höchstens einen Kunden; dieselbe bestätigte Kundennummer zurückgeben |
| Dublette/unklare oder ungeprüfte Identität/E-Mail/Firma | Manuelle Prüfung vor Zahlung; kein blindes Anlegen, kein Einzug, kein Umgehen durch Client-Flag; ohne bestätigte Nummer `blocked` |
| SCA-Link | Befristet, authentifiziert bzw. unerratbar; an berechtigten Kunden und bestehenden PaymentIntent gebunden. Abgelaufene/manipulierte/fremde Links abweisen; Bestätigung erzeugt keinen zweiten Einzug |
| Unklarer Zahlungsausgang/Timeout | Manuelle Prüfung, nur lesender Abgleich; keine erneute automatische Abbuchung, kein falsches `not_created`, keine automatische Kontosperre |
| Zahlung/Buchung, Duplicate/Race/Abbruch | Genau ein Zahlungseingang auf genau eine passende Rechnung; bezahlt vor Rechnung dauerhaft halten; keine zweite Forderung, Nummer oder Abbuchung; Abgleich mit eAnamnese/Stripe |

Kundenanlage (B3), SQL-Zahlungsbuchung (B6), durchgängige Doppel-Einzug-/Mahn-Sperre (B2) und Karten-PDF (B1) bleiben technische Go-Live-Blocker. SCA-Linkverfahren und manuelle Prüfzuständigkeiten/Fristen müssen vor Aktivierung umgesetzt bzw. festgelegt werden. Keine Migration, Bereitstellung oder Zahlung in diesem Dokumentationsauftrag.

### Nachtrag 26.12.2026, 20:46 UTC: Aussteller neuer Verträge ist die Medi Metropole GmbH

Die Firmenangaben oben gelten nur noch für **Bestandsverträge**. Neue Verträge entstehen ausschließlich mit der Medi Metropole GmbH
(Lilienthalstraße 4, 12529 Schönefeld-Waltersdorf; USt-IdNr. DE353962891; Amtsgericht Charlottenburg HRB 239565 B; support@medi-metropole.de;
+49 30 577 127 42). Zusätzliche Voraussetzungen vor jeder Aktivierung – **alle offen**, keine davon wird durch diesen Entwurf erfüllt:

- Mandant `MM` (Quelle `mm_internal`) im Mandantenregister, vom Betreiber freigegeben; Benutzerfreigaben für diesen Mandanten.
- Freigegebene Nummernkreise: Kunden (`number_ranges.code = 'mm_customer'`, Präfix `<Präfix>-KD`) und Rechnungen je Monat
  (`invoice_number_ranges.period = '<Präfix>-JJJJ-MM'`, vorab angelegt). Das Präfix beginnt mit `MM`.
- Freigabe `issuers.MM = {"released": true, "number_prefix": "<Präfix>"}` im Schalter-Eintrag des Kanals. Ohne sie bleibt der Aussteller geschlossen.
- Buchhaltungskonfiguration, Pflichtangaben (Geschäftsführung), Mailabsender, Briefbogen, Mahnweg – siehe README, Abschnitt „Blocker“.

Ohne diese Voraussetzungen antworten Vorabprüfung und Vertragsannahme mit `403 ISSUER_NOT_CONFIGURED`; es gibt keinen Rückfall auf Alix Deutschland.
Bestandsverträge sind davon nicht betroffen.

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
| Vorabprüfung `blocked` | Nachweise fehlen, Kunde nicht eindeutig, mögliche Dublette, Konflikt | eAnamnese gibt keine Zahlung frei; Prüffall in der Prüfliste | Super Admin entscheidet mit Begründung: zuordnen, neu anlegen oder ablehnen; danach fragt eAnamnese erneut |
| Zahlung `failed` mit `not_created` | bei Stripe ist nachweislich kein Einzug entstanden | nichts: keine neue Anforderung | wie `failed`; nie für unklare Ausgänge verwenden |
| Vertrag `review_required` | Vertrag ohne bestandene Vorabprüfung, abweichende Kundennummer, kein Empfänger, Mandant gesperrt | nichts; bezahlte erste Rate bleibt gehalten, Prüffall | Kunden in der Prüfliste zuordnen (Super Admin, protokolliert); der nächste Lauf erstellt die bezahlte Rechnung |
| `invoice pending` | Rechnung nach Abbruch noch nicht erstellt | nächster Lauf erstellt sie und bucht die gehaltene Zahlung | – |
| Zahlung `open`, Anforderung `accepted` | Einzug läuft | wartet auf `payment.result` | nach 3 Tagen ohne Ergebnis bei eAnamnese nachfragen |
| Anforderung `uncertain` / `requested` | Antwort unklar | nur lesender Abgleich; keine erneute automatische Abbuchung, keine automatische Kontosperre | manuell mit eAnamnese/Stripe klären; „Collection unbekannt“ allein ist kein Nachweis, dass kein Einzug entstand |
| Anforderung `rejected` | eAnamnese-Vertrag weicht ab | nichts | Vertrag beider Seiten vergleichen; kein Einzug bis geklärt |
| Zahlung `failed` | Karte abgelehnt | nichts: kein zweiter Einzug, **keine Mahnung** | Entscheidung nach E6 |
| Zahlung `requires_action` | 3DS/SCA offen | genau eine Mail mit dem befristeten Link an den bestätigten Kunden; kein zweiter Einzug | bei Versand `uncertain`/`failed` Kunden von Hand informieren; neuen Link liefert eAnamnese |
| Zahlung `hold` | eAnamnese meldet unklaren Ausgang | gehalten, Prüffall; keine Anforderung, keine Mahnung, keine Sperre | mit eAnamnese/Stripe lesend abstimmen, Fall schließen; das spätere Zahlungsergebnis bucht |
| Anforderung `hold` | eAnamnese kennt die Anforderung nicht | gehalten, Prüffall | erst nach Abstimmung „Anforderung erneut senden“ (Super Admin) – dieselbe Kennung |
| Prüfvermerk `DUPLICATE_PAYMENT` | zweite Zahlung zur bezahlten Rechnung | keine Buchung | eAnamnese erstattet die zweite Zahlung |
| Prüfvermerk `AMOUNT_MISMATCH` / `PAYMENT_INTENT_REUSED` | Zahlung passt nicht | keine Buchung | mit eAnamnese klären |
| `refund_review` / `dispute_open` / `dispute_lost` | Geld zurück oder strittig | Rechnung unverändert | Buchhaltung: Gutschrift/Storno nach E6 |
| Lauf `blocked / PREDECESSOR_UNRESOLVED` | ein früherer Vertragsmonat ist nicht bezahlt | keine neue Rechnung, keine neue Anforderung; Prüffall `ctr:<Bestellung>` | Vormonat klären; nach dessen Zahlung läuft der Vertrag von selbst weiter |
| Lauf `blocked / BACKLOG_REVIEW` | zwei oder mehr Vertragsmonate fehlen | nichts wird nachberechnet; Prüffall | mit eAnamnese klären; keine Nachberechnung ohne Entscheidung |
| Lauf `blocked / CONTRACT_HOLD` | Vertrag manuell gesperrt | keine neue Rechnung, keine neue Anforderung | Super Admin löst die Sperre mit Begründung (`ea_ss_hold … 'release'`) |
| Prüfvermerk `ACTION_LINK_REPEATED` | weiterer Zahlungslink zur selben Zahlung | keine zweite Mail | Kunden bei Bedarf von Hand informieren |
| Erstattung, Rückbelastung, Streitfall, Kündigungsklärung | weitere Einzüge sollen sicher unterbleiben | Vormonatsregel greift bei `refund_review`/`dispute_*` von selbst | Super Admin setzt zusätzlich die Einzugssperre (`ea_ss_hold … 'set'`, protokolliert); keine automatische Erstattung |
| Versand `uncertain` | Mailanbieter-Antwort unklar | **nie** erneut | Postausgang prüfen, ggf. von Hand senden |
| Versand `failed` | endgültig abgelehnt | nächster Lauf versucht es erneut | Adresse prüfen |
| `INVOICE_WITHOUT_MARKER` | Rechnung ohne Vertragsmonat | gesperrt | technische Prüfung, nichts von Hand anlegen |
| Rechnung mit Kartensperre soll gemahnt werden | Kartenzahlung endgültig gescheitert | nichts | Freigabe ins Mahnwesen nur Super Admin mit Begründung (`ea_ss_release_hold`) |

## 4. Abgleich (monatlich empfohlen)

Rein lesend: Summe der gebuchten Zahlungseingänge je Vertragsmonat gegen die Stripe-Auszahlungsliste von eAnamnese;
jede `payment_intent_id` genau einmal; offene Rechnungen des Kanals mit Zustand ≠ `paid` einzeln ansehen.

## 5. Notfall

1. `eanamnese_selfservice.enabled = false` → alle Endpunkte `403`, Lauf übersprungen, keine neue Rechnung. Bereits erstellte Rechnungen bleiben.
2. Eigenen Zeitplan anhalten. Den bestehenden Monatslauf nicht anfassen.
3. eAnamnese informieren: Zahlungsergebnisse im Postausgang behalten und nach Wiedereinschalten mit denselben `event_id` senden – nichts geht verloren, nichts wird doppelt gebucht.

## 6. Was dieses Runbook nicht abdeckt

Tarifwechsel, Pause und Preisänderung in Selfservice-Verträgen (E8); Zugangssperre bei Zahlungsverzug; Gutschriftenlauf.
