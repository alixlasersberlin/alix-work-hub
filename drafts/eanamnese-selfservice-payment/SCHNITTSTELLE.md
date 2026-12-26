# Schnittstellenvertrag `ea-selfservice-v1` (26.12.2026, mit den Nachträgen 2 bis 5)

> **Nachtrag 5 (Abschnitt 9) ist für neue Vorgänge verbindlich:** `customer.preflight` und `contract.accepted` verlangen `issuer_code: "MM"`;
> `contract.accepted` zusätzlich die Fassungen der Medi Metropole GmbH. Die Beispiele in den Abschnitten 3 und 8 ohne diese Felder beschreiben den Bestand.

Gegenstück: eAnamnese-Agent (ebenfalls als Entwurf). **Dieses Dokument und `src/wire.ts` sind kanonisch**; eAnamnese passt Rumpf, Kopfzeilen
und Signatur daran an. Regeln: `src/core.ts`, Datenbank: `sql/001_ea_selfservice.sql.txt`. Kein Endpunkt dieses Vertrags existiert bisher live.
**Abschnitt 6 (Nachtrag 2) ist additiv:** kein v1-Feld entfällt oder ändert seine Bedeutung; neue Felder sind optional. Wo Abschnitt 6 einem älteren Satz widerspricht, gilt Abschnitt 6.

**Gemeinsame Referenz für Integrationstests:** `reference/vectors.json` – feste Kennungen, Zeitstempel, Rümpfe, die neun Signaturzeilen und
die erwartete Signatur je Beispiel, ausschließlich mit künstlichen Schlüsseln und `example.invalid`. `tests/reference_test.ts` rechnet sie nach.

## 1. Transport und Signatur

- Nur HTTPS, JSON, höchstens 16 KB. Alle Geldbeträge in Cent (`*_minor`), Währung `EUR`.
- Daten: Kalendertage `YYYY-MM-DD` nach **Europe/Berlin**; `period_start` inklusiv, `period_end` **exklusiv**. Zeitpunkte `…Z` (UTC).
- Kopfzeilen jeder Anfrage:

| Kopfzeile | Inhalt |
|---|---|
| `X-EA-SS-Version` | `ea-selfservice-v1` |
| `X-EA-SS-Key-Id` | siehe Schlüssel |
| `X-EA-SS-Timestamp` | Unix-Sekunden, Fenster ±300 s |
| `X-EA-SS-Nonce` | UUID (klein), je Schlüssel nur einmal verwendbar |
| `Idempotency-Key` | gleich `event_id` im Rumpf (bei GET leer) |
| `X-EA-SS-Signature` | `v1=` + HMAC-SHA256 (hex) |

Signiert werden **genau neun Zeilen**, mit `\n` verbunden (kein Zeilenumbruch am Ende):

```
1 ea-selfservice-v1
2 Key-Id
3 METHODE (Großbuchstaben)
4 Ziel-Origin (Schema + Host, ohne Schrägstrich am Ende)
5 Pfad samt Abfrageteil, genau wie gesendet
6 Timestamp
7 Nonce
8 event_id (bei GET leere Zeile)
9 SHA-256 des Rumpfs als Hex (bei GET der Hash des leeren Rumpfs)
```

Der Rumpf wird **byteweise so signiert, wie er gesendet wird** – keine Umsortierung der Felder nötig. Beide Richtungen verwenden dasselbe Verfahren.

Die **Ziel-Origin ist fest konfiguriert** (nie aus dem Host der Anfrage): AlixWork-Projekt-Origin für eingehende,
die eAnamnese-Origin für ausgehende Aufrufe. Beide Werte werden vor Aktivierung gegenseitig schriftlich bestätigt.

Schlüssel (vier getrennte Geheimnisse, mindestens 32 Zeichen; keiner darf einem anderen oder den bestehenden `sandbox-v1`/`production-v1` gleichen):

| Key-Id | Richtung | Umgebung |
|---|---|---|
| `ss-in-sandbox-v1` | eAnamnese → AlixWork | Sandbox (nur Simulation, nie echte Kunden/Rechnungen) |
| `ss-in-production-v1` | eAnamnese → AlixWork | Produktion |
| `ss-out-sandbox-v1` | AlixWork → eAnamnese | Sandbox |
| `ss-out-production-v1` | AlixWork → eAnamnese | Produktion |

## 2. Nutzdaten – Grundregeln

- Ausschließlich Geschäfts-, Rechnungs- und Vertragsdaten. Unbekannte Felder → `400 INVALID_INPUT`;
  Feldnamen mit Patienten-/Gesundheitsbezug → `400 FORBIDDEN_DATA`. Feldnamen werden nicht zurückgegeben oder protokolliert.
- `event_id` ist stabil je Geschäftsvorfall. Gleiche `event_id` + gleicher Inhalt → gespeicherte Antwort mit `replayed: true`;
  gleiche `event_id` + anderer Inhalt → `409 IDEMPOTENCY_CONFLICT`.
- AlixWork **rechnet jede Angabe selbst nach** (Laufzeiten, Stichtage, Beträge) und lehnt Abweichungen mit `422 CONTRACT_TERMS_MISMATCH` und Feldliste ab.

## 3. eAnamnese → AlixWork

Basis: `{AlixWork-Origin}/functions/v1/eanamnese-api/v1/selfservice`

### 3.1 `POST /contracts` – `contract.accepted` (einmalig je Bestellung)

```json
{
  "version": "ea-selfservice-v1", "event_type": "contract.accepted", "event_id": "evt-…",
  "order_id": "…", "studio_id": "…", "service_channel": "selfservice",
  "tariff_code": "booking | anamnesis | booking-anamnesis",
  "checkout_mode": "direct | free_start", "status": "active",
  "contract_start": "2027-01-15", "first_paid_day": "2027-01-15",
  "min_term_end": "2028-01-15", "cancel_by": "2027-10-14",
  "discounted_paid_periods": 12,
  "currency": "EUR", "list_net_minor": 1995,
  "regular": { "net_minor": 1995, "tax_minor": 379, "gross_minor": 2374 },
  "first_paid_period": { "period_start": "2027-01-15", "period_end": "2027-02-15", "net_minor": 1895, "tax_minor": 360, "gross_minor": 2255 },
  "payment": { "payment_intent_id": "pi_…", "status": "succeeded", "amount_minor": 2255, "paid_at": "2027-01-15T10:03:11Z" },
  "billing_party": { "company_name": "…", "street": "…", "postal_code": "…", "city": "…", "country": "DE", "vat_id": null,
                     "invoice_email": "…", "alixwork_customer_number": null, "company_verified": true },
  "accepted_at": "2027-01-15T10:03:12Z"
}
```

Regeln:
- `contract_start` = Berliner Kalendertag von `accepted_at`; nicht in der Zukunft.
- `direct`: `payment` Pflicht, `amount_minor` = Brutto der ersten Rate, bezahlt am Tag des Vertragsbeginns; `first_paid_day = contract_start`;
  `min_term_end = contract_start + 12 Monate`; `discounted_paid_periods = 12`.
- `free_start`: `payment` muss `null` sein; `first_paid_day = contract_start + 3 Monate`; `min_term_end = contract_start + 15 Monate`;
  `discounted_paid_periods = 0`; **keine Rechnung vor `first_paid_day`**.
- Monatsrechnung: Tag des Vertragsbeginns, begrenzt auf das Monatsende, immer vom Vertragsbeginn gerechnet (31.01. → 28.02. → 31.03.).
- `min_term_end` ist **exklusiv** (erster Tag nach der Erstlaufzeit). `cancel_by` ist **inklusiv**: letzter Tag, an dem die Kündigung zugehen kann.
  Regel (Betreiberentscheidung 26.12.2026, Abschnitt 7.4a): der **spätere** der beiden Tage „Tag vor (`contract_start` + n − 3 Monate)“ und
  „letzter Vertragstag − 3 Monate“; n = 12 bzw. 15 Vertragsmonate, bei Verlängerung je + 12.
- Alle Stichtage werden vom **ursprünglichen `contract_start`** gerechnet, auch wenn `first_paid_day` begrenzt wurde:
  Gratisstart 30.11.2026 → `first_paid_day` 28.02.2027 → nächster Stichtag 30.03.2027 (nicht 28.03.). Die Gratiszeit sind 3 Vertragsmonate ab Beginn.
- Direktstart: erst Einzug der ersten Rate bei eAnamnese, dann meldet eAnamnese den Vertrag, AlixWork erstellt die Rechnung als bezahlt.
  Folgemonate: AlixWork erstellt zuerst die Rechnung, danach genau eine Zahlungsanforderung (4.1) und damit genau ein Stripe-Einzug.
- `order_id` höchstens 64 Zeichen, je Bestellung genau ein Vertrag; je Studio höchstens ein laufender Selfservice-Vertrag;
  ein Studio aus dem bestehenden Kalendermonatslauf wird abgewiesen (`409 LEGACY_CONTRACT_EXISTS`).
- Dieselbe `payment_intent_id` darf nie zu zwei Vertragsmonaten gehören.

Antwort `201` (bzw. `200` bei Wiederholung):
```json
{ "ok": true, "version": "ea-selfservice-v1", "event_id": "…", "replayed": false, "order_id": "…", "service_channel": "selfservice",
  "customer_match": { "status": "matched" },
  "contract": { "status": "active", "checkout_mode": "direct", "contract_start": "…", "first_paid_day": "…", "min_term_end": "…", "cancel_by": "…" },
  "invoice": { "status": "issued", "number": "RE-…", "period_start": "…", "payment": "paid", "delivery": "sent" } }
```
`invoice.status`: `issued` | `pending` (Vertrag und Zahlung gespeichert, Rechnung folgt im nächsten Lauf) | `blocked`
(Kundenzuordnung in Prüfung, `customer_match.reason`: `CUSTOMER_NONE`, `CUSTOMER_AMBIGUOUS`, `CUSTOMER_TENANT_BLOCKED`, `NO_RECIPIENT`,
`TAX_REVIEW_REQUIRED`, `COMPANY_NOT_VERIFIED`) | `not_due` (Gratisstart).

**Wichtig:** Auch bei `blocked` ist die bezahlte erste Rate dauerhaft gespeichert. eAnamnese sendet nichts erneut außer derselben `event_id`.

### 3.0 `POST /preflights` – `customer.preflight` (vor jeder Zahlungsfreigabe)

```json
{ "version": "ea-selfservice-v1", "event_type": "customer.preflight", "event_id": "<uuid>", "studio_id": "…",
  "tariff_code": "booking-anamnesis", "checkout_mode": "direct", "billing_party": { … wie in 3.1 … },
  "verification": { "email":   { "method": "otp | magic_link", "address": "<= invoice_email>", "verified_at": "…Z" },
                    "company": { "method": "vies | commercial_register | trade_license | manual", "reference": "…", "verified_at": "…Z" } } }
```
Antwort immer `200` (außer Signatur-/Eingabefehler, `403 ENVIRONMENT_DISABLED`):
```json
{ "ok": true, "version": "ea-selfservice-v1", "event_id": "…", "studio_id": "…",
  "payment_release": "allowed | blocked", "reason": null,
  "customer_id": "<uuid> | null", "alixwork_customer_number": "<bestätigte Nummer> | null", "customer_created": false, "review_id": "cust:<studio_id> | null" }
```

- **Harte Sperre:** eAnamnese gibt weder Zahlung noch Vertragsabschluss frei, solange die Antwort nicht `allowed` lautet. Jede andere Antwort
  (auch Fehler, Zeitüberschreitung, `403`) gilt als `blocked`.
- **`allowed`** heißt: Nachweise bestanden UND genau ein AlixWork-Kunde zugeordnet. `alixwork_customer_number` ist die **bestätigte Kundennummer**;
  eAnamnese speichert sie und sendet sie in `contract.accepted` (`billing_party.alixwork_customer_number`). Weicht sie dort ab oder fehlt die
  Vorabprüfung, entsteht keine Rechnung (`customer_match.status = review_required`).
- **Nicht rein lesend:** Bei eindeutig verifiziertem Neukunden legt AlixWork den Kunden an (`customer_created: true`). Idempotent über `studio_id`:
  jede Wiederholung – auch mit neuer `event_id` oder parallel – liefert dieselbe Nummer und legt nichts doppelt an.
- **Nachweise (`verification`, additiv):** fehlt das Feld, ist die Antwort `blocked` / `EMAIL_NOT_VERIFIED`. AlixWork verlangt: `email.address` =
  `invoice_email`, `email.verified_at` höchstens 30 Tage alt; `company.verified_at` höchstens 365 Tage alt, `reference` mindestens 4 Zeichen,
  `company_verified: true`; Methode `vies` nur mit `vat_id`. Eine angegebene `vat_id` prüft AlixWork zusätzlich selbst (VIES); ungültig oder
  nicht prüfbar → `COMPANY_NOT_VERIFIED`. Die Nachweise müssen vom eAnamnese-Server stammen, nie aus Angaben des Browsers.
- **Zuordnung:** mit `alixwork_customer_number` genau dieser Kunde, wenn E-Mail, Firmenname (ohne Rechtsform) und Postleitzahl übereinstimmen;
  ohne Nummer nur, wenn E-Mail UND Firmenname genau einen Kunden treffen; kein einziger Treffer → Neuanlage. Jeder weitere oder unscharfe Treffer
  (gleiche E-Mail, gleiche USt-IdNr., gleicher/enthaltener Firmenname, gleiche Postleitzahl + Straße) blockiert.
- **`reason` bei `blocked`:** `EMAIL_NOT_VERIFIED`, `COMPANY_NOT_VERIFIED`, `TAX_REVIEW_REQUIRED` (nicht DE), `LEGACY_CONTRACT_EXISTS`, `CUSTOMER_NONE`,
  `CUSTOMER_AMBIGUOUS`, `DUPLICATE_SUSPECTED`, `EMAIL_CONFLICT`, `VAT_CONFLICT`, `CUSTOMER_DATA_CONFLICT`, `CUSTOMER_LINKED_TO_OTHER_STUDIO`,
  `CUSTOMER_TENANT_BLOCKED`, `NO_RECIPIENT`, `NUMBER_RANGE_CONFLICT`, `REVIEW_REJECTED`. Jeder Fall steht in der AlixWork-Prüfliste (`review_id`);
  nach einer Entscheidung liefert eine erneute Vorabprüfung `allowed` bzw. `REVIEW_REJECTED`. eAnamnese darf beliebig oft erneut fragen.
- Geänderte Firmendaten eines bereits zugeordneten Studios → `CUSTOMER_DATA_CONFLICT` (Prüfliste); nichts wird überschrieben.

### 3.2 `POST /payments` – `payment.result` (aus dem verifizierten Stripe-Ereignis)

```json
{ "version": "ea-selfservice-v1", "event_type": "payment.result", "event_id": "evt-<stripe event id>",
  "order_id": "…", "period_start": "2027-02-15", "period_end": "2027-03-15",
  "collection_id": "col:<order_id>:2027-02-15", "invoice_id": "…", "payment_intent_id": "pi_…",
  "result": "succeeded | failed | requires_action | refunded | disputed | dispute_won | dispute_lost",
  "amount_minor": 2255, "currency": "EUR", "occurred_at": "…Z", "failure_code": null }
```

`payment_intent_id` ist Pflicht (auch bei `succeeded`, `requires_action`, Erstattung und Rückbelastung). **Einzige Ausnahme:**
`"result": "failed"` zusammen mit `"failure_code": "not_created"` und `"payment_intent_id": null` – wenn bei Stripe **nachweislich** kein PaymentIntent entstanden ist.
Ein unklarer Ausgang (Zeitüberschreitung, verlorene Antwort) darf **nie** so gemeldet werden; er bleibt bei eAnamnese offen, bis der Stand bei Stripe bestätigt ist.
Jede andere Kombination wird mit `400 INVALID_INPUT` abgelehnt (`payment_intent_id` bzw. `failure_code`); Beispiele in `reference/vectors.json` → `invalid_payment_results`.

Antwortfeld `outcome`:

| `result` | Lage bei AlixWork | `outcome` | Wirkung |
|---|---|---|---|
| succeeded | Rechnung offen | `booked` | genau ein Zahlungseingang auf genau diese Rechnung |
| succeeded | Rechnung fehlt noch | `parked` (HTTP 202) | Zahlung dauerhaft gehalten, wird mit der Rechnung gebucht |
| succeeded | dieselbe Zahlung schon gebucht | `already` | nichts |
| succeeded | andere Zahlung schon gebucht | `review` / `DUPLICATE_PAYMENT` | keine Buchung; Erstattung durch eAnamnese klären |
| succeeded | Betrag ≠ Rechnungsbetrag | `review` / `AMOUNT_MISMATCH` | keine Buchung |
| beliebig | Zahlung gehört zu anderem Vertragsmonat | `review` / `PAYMENT_INTENT_REUSED` | keine Buchung |
| failed, requires_action | Rechnung offen | `recorded` | nur Zustand; kein zweiter Einzug, keine Mahnung |
| failed + `not_created` | Rechnung offen | `recorded` | wie `failed`; es wird keine Zahlungskennung gespeichert, keine automatische neue Anforderung |
| failed, requires_action | älter als letzter Stand oder schon bezahlt | `ignored` / `STALE` | nichts |
| refunded, disputed, dispute_lost | zur gebuchten Zahlung | `recorded` | nur Prüfvermerk; Rechnung, Saldo und Forderung unverändert |
| dispute_won | nach `disputed` | `recorded` / `paid` | Prüfzustand aufgehoben |

Fehler: `404 CONTRACT_NOT_FOUND` (eAnamnese wiederholt später mit derselben `event_id`), `422 PERIOD_INVALID`.

### 3.3 `POST /cancellations` – `contract.cancelled`
`{ version, event_type, event_id, order_id, end_date, received_on }`. `end_date` muss eine Laufzeitgrenze sein (Ende der Erstlaufzeit oder einer
12-Monats-Verlängerung), `received_on` spätestens der zugehörige Kündigungstermin; sonst `422 CHANGE_REQUIRES_REVIEW`.

### 3.4 `GET /contracts/{order_id}` – Stand
Vertragsstatus, Kundenzuordnung und je Vertragsmonat: Zeitraum, Rate, Rechnungsnummer, Beträge, `payment`, `collection`, `delivery`, Prüfvermerke.

## 4. AlixWork → eAnamnese

Basis: `{eAnamnese-Origin}/functions/v1/selfservice-alixwork-collect` (Schlüssel `ss-out-*`, dieselben Kopfzeilen und neun Signaturzeilen wie in Abschnitt 1)

### 4.1 `POST /payment-collections` – `payment.collection_requested`
Je Folgemonat genau einmal, **nachdem** AlixWork die Rechnung erstellt hat. Nie für die beim Abschluss bezahlte erste Rate.

```json
{ "version": "ea-selfservice-v1", "event_type": "payment.collection_requested",
  "event_id": "col:<order_id>:<period_start>", "collection_id": "col:<order_id>:<period_start>",
  "order_id": "…", "studio_id": "…", "invoice_id": "…", "invoice_number": "RE-…", "installment_no": 2,
  "period_start": "2027-02-15", "period_end": "2027-03-15",
  "net_minor": 1895, "tax_minor": 360, "gross_minor": 2255, "currency": "EUR" }
```

Pflichten eAnamnese:
1. Anforderung gegen den **eigenen unveränderlichen Vertrag** prüfen (Bestellung, Vertragsmonat, Rate, Betrag); bei Abweichung `rejected` – kein Einzug.
2. `collection_id` als Stripe-Idempotenzschlüssel des PaymentIntent verwenden: dieselbe `collection_id` erzeugt nie einen zweiten Einzug.
3. Antwort `200 { "status": "accepted" }` bzw. `422 { "status": "rejected", "reason": "…" }`. Das Zahlungsergebnis kommt **ausschließlich** über 3.2.
4. `requires_action` (SCA/3DS): eAnamnese erzeugt einen sicheren, befristeten Link auf die eigene Zahlungsseite zum **bestehenden** PaymentIntent und meldet ihn in `payment.result` (`action`, Abschnitt 6.2). AlixWork sendet ihn genau einmal an den bestätigten Kunden. Der Linkaufruf erzeugt kein neues Zahlungsobjekt; eAnamnese bindet ihn serverseitig an Kunde und PaymentIntent.
5. Unklarer Zahlungsausgang: manuell prüfen, keine erneute automatische Abbuchung und keine automatische Kontosperre. Der lesende Statusabgleich bleibt erlaubt; ein unbekannter Collection-Status allein beweist nicht, dass bei Stripe kein Einzug entstanden ist. Die vorhandenen Wire-v1-Regeln bleiben unverändert, insbesondere `not_created` nur bei nachweislich nicht entstandenem PaymentIntent. Buchungsabgleich muss genau eine Zahlung auf genau eine AlixWork-Rechnung bestätigen.

### 4.2 `GET /payment-collections/{collection_id}` – Abgleich
`collection_id` steht prozentkodiert im Pfad (`col%3A<order_id>%3A<period_start>`); signiert wird der Pfad genau in dieser Form, mit leerer `event_id`-Zeile.
`200 { "status": "accepted" }` oder `404` (eAnamnese kennt die Anforderung nicht). AlixWork fragt nur lesend ab, wenn eine Anforderung unklar blieb
(Zeitüberschreitung, 5xx). Nach `404` wird der Vertragsmonat **gehalten** (Prüffall `COLLECTION_OUTCOME_UNCERTAIN`); erst nach ausdrücklicher Entscheidung in AlixWork
wird dieselbe `collection_id` erneut gesendet – nie automatisch und nie mit neuer Kennung.

## 5. Zusicherungen AlixWork

- Genau eine Rechnung je `order_id` + `period_start`, eine Rechnungsnummer aus dem bestehenden Nummernkreis, eine Position.
- Zahlungseingang nur aus `payment.result`; kein zweiter Einzug per Überweisung oder SEPA; keine Mahnung ohne Freigabe.
- Rechnungsversand nur durch AlixWork; eAnamnese versendet keine Rechnungen und erstellt keine Stripe-Rechnungen.
- Schalter fehlen oder AUS → jede Anfrage `403 ENVIRONMENT_DISABLED`, ohne Speicherung.

## 6. Nachtrag 2 (26.12.2026) – additive Ergänzungen zu v1

Version, Kopfzeilen, Signatur, Pfade und alle bisherigen Felder bleiben unverändert. Neue Felder sind optional; ein Absender ohne sie erhält
gültige, aber konservative Antworten (Vorabprüfung `blocked`). Vollständige Beispiele samt Signatur: `reference/vectors.json`
(`preflight_with_verification`, `payment_requires_action_with_link`, `payment_uncertain`, `preflight_blocked_example`, `invalid_actions`).

### 6.1 Vorabprüfung
Feld `verification` in der Anfrage und die Antwortfelder `customer_id`, `alixwork_customer_number`, `customer_created`, `review_id`, `studio_id` – siehe 3.0.

### 6.2 `payment.result`: Zahlungslink bei `requires_action`
```json
{ …, "result": "requires_action", "payment_intent_id": "pi_…",
  "action": { "url": "https://<eAnamnese-Origin>/…/<mindestens 32 Zeichen [A-Za-z0-9_-]>", "expires_at": "…Z" } }
```
- `action` ist nur bei `requires_action` zulässig (sonst `400 INVALID_INPUT [action]`) und darf fehlen (dann versendet AlixWork nichts).
- `url`: `https`, Origin genau die fest konfigurierte eAnamnese-Origin, ohne Zugangsdaten, höchstens 1024 Zeichen, mit unerratbarem Anteil;
  `expires_at` in der Zukunft und höchstens 168 Stunden entfernt. Jede Verletzung → `400 INVALID_INPUT [action]`, nichts gespeichert.
- AlixWork sendet je Link höchstens **eine** Mail an die Rechnungs-E-Mail des bestätigten Kunden und speichert nur den SHA-256 des Links.
  Antwortfeld `action.delivery`: `sent` | `failed` (endgültig abgelehnt; ein neues Ereignis mit demselben Link darf es erneut versuchen) |
  `uncertain` (nie erneut) | `already` | `not_sent` (mit `reason`, z. B. `NO_RECIPIENT`, `LINK_EXPIRED`).
- Ein neuer Link (anderer Wert) zu demselben Vertragsmonat ersetzt den alten und wird einmal versendet. Es entsteht nie eine neue Zahlungsanforderung.

### 6.3 `payment.result`: `result = "uncertain"`
Für Ausgänge, die eAnamnese selbst nicht bestimmen kann (Zeitüberschreitung, verlorene Antwort). `payment_intent_id` darf `null` sein.
AlixWork setzt den Vertragsmonat auf `payment = hold`, legt einen Prüffall an (`PAYMENT_OUTCOME_UNCERTAIN`) und antwortet `outcome: recorded, reason: hold`.
Es folgt keine neue Zahlungsanforderung, keine Mahnung, keine Kontosperre. Ein späteres `succeeded` / `failed` / `requires_action` löst den Halt auf.

### 6.4 Weitere Antwortwerte
- `payment.result`, `outcome = review`: zusätzlich `CURRENCY_MISMATCH`, `COLLECTION_MISMATCH` (`collection_id` gehört nicht zu Bestellung und Vertragsmonat),
  `INVOICE_MISMATCH` (`invoice_id` ist nicht die Rechnung des Vertragsmonats), `INVOICE_BALANCE_MISMATCH` (Rechnung wurde inzwischen anders ausgeglichen),
  `PAYMENT_INTENT_MISSING`, `UNKNOWN_PAYMENT`, `UNEXPECTED_DISPUTE_RESULT`. Nie eine Buchung.
- `contract.accepted`: `customer_match` enthält bei `matched` zusätzlich `alixwork_customer_number`; `reason` zusätzlich `CUSTOMER_NOT_CONFIRMED`
  (keine bestandene Vorabprüfung für dieses Studio) und `CUSTOMER_NUMBER_MISMATCH`.
- `GET /contracts/{order_id}`: `contract.alixwork_customer_number`; Zustände je Vertragsmonat: `payment` zusätzlich `hold`, `collection` zusätzlich `hold`.
- Antwort jeder `payment.result`-Meldung enthält `action` (`null` oder `{ "delivery": … }`).

### 6.5 Interner Lauf (kein Teil der Schnittstelle zu eAnamnese)
`POST {AlixWork-Origin}/functions/v1/eanamnese-api/v1/selfservice/internal/run`, `Authorization: Bearer <Zeitplan-Geheimnis>`, Rumpf `{ "dry_run": true }`.
Standard ist die Vorschau; nur `dry_run: false` erstellt Rechnungen. Rechnet ausschließlich die echte Umgebung ab.

### 6.6 Zusicherungen AlixWork (ergänzend zu 5)
- Keine Zahlung ohne bestätigte Kundennummer; ein Kennzeichen des Absenders ist nie ein Nachweis.
- Genau ein Buchungssatz je `payment_intent_id`; eine Rechnung wird nie zweimal ausgeglichen.
- Offene Kartenrechnungen werden ohne ausdrückliche Freigabe nicht gemahnt, nicht in ALIX COLLECT geführt und nicht per SEPA eingezogen.
- Mit Sandbox-Schlüssel entsteht nie ein echter Kunde, eine echte Rechnung, Buchung, Mail oder Nummer (Nummern `SBX-KD-…`, `SBX-RE-…`).

## 7. Nachtrag 3 (26.12.2026, gemeinsame QA) – additive Ergänzungen zu v1

Version, Kopfzeilen, Signatur, Pfade und alle bisherigen Felder bleiben unverändert. Beispiele samt Signatur: `reference/vectors.json`
(`preflight_with_verification`, `preflight_status`, `payment_requires_action_customer_action`, `verification_values`, `run_block_reasons`).

### 7.1 Antwort auf `POST /preflights` (zusätzliche Felder)

| Feld | Inhalt |
|---|---|
| `preflight_id` | stabil **gleich** `event_id` der Vorabprüfung. Eine Kennung gehört zu genau einem Studio; dieselbe Kennung für ein anderes Studio → `409 IDEMPOTENCY_CONFLICT`. |
| `verification` | Ergebnis der Auswertung **durch AlixWork**: `{ "email": "verified" \| "missing" \| "mismatch" \| "stale", "company": "verified" \| "missing" \| "stale" \| "unconfirmed" \| "invalid" \| "unavailable" }`. Nur `verified` in beiden Feldern erlaubt eine Freigabe. Nie eine Angabe des Absenders oder des Browsers. |

Unverändert: `payment_release` (`allowed` \| `blocked`), `reason`, `customer_id`, `alixwork_customer_number`, `customer_created`, `review_id`, `event_id`, `studio_id`.
Ein nicht belegter Firmenstatus (`company ≠ verified`) führt immer in die manuelle Prüfliste; nur die dort von Super Admin bestätigte Zuordnung
ersetzt ihn. Der E-Mail-Nachweis ist nie ersetzbar.

### 7.2 `GET /preflights/{preflight_id}` – gespeicherter Stand (neu)

Signiert wie jede Anfrage (`ss-in-*`), **ohne Rumpf**; die Idempotenz-Zeile der Signatur ist leer – die Kopfzeile `Idempotency-Key` darf leer sein
oder fehlen. `preflight_id` wird mit `encodeURIComponent` kodiert und genau so signiert.

- Antwort `200` mit denselben Feldern wie 7.1 plus `evaluated_at` (Zeitpunkt der letzten Auswertung).
- **Rein lesend:** legt nie einen Kunden, eine Zuordnung oder einen Prüffall an und ändert nichts.
- `allowed` nur, solange (a) beide Nachweise bestanden waren bzw. der Firmennachweis durch die Prüfliste ersetzt wurde, (b) die bestätigte
  Zuordnung des Studios zu **genau den geprüften Firmendaten** besteht, (c) der Kunde weiterhin verwendbar ist (Inland, Empfänger, Mandant, kein
  Bestandsvertrag) und (d) die Auswertung höchstens **24 Stunden** alt ist. Sonst `blocked` mit `reason`
  (zusätzlich möglich: `PREFLIGHT_EXPIRED`, `CUSTOMER_NOT_CONFIRMED`). Bei `blocked` gibt eAnamnese keine Zahlung frei.
- Nach einer Entscheidung der Prüfliste zeigt der GET den neuen Stand (`allowed` mit der entschiedenen Kundennummer bzw. `blocked / REVIEW_REJECTED`).
- Unbekannte Kennung → `404 PREFLIGHT_NOT_FOUND`. Kennungen der Sandbox und der echten Umgebung sind getrennt.

### 7.3 `payment.result`: Feldname `customer_action`

`customer_action { url, expires_at }` wird **gleichbedeutend** mit `action` angenommen (dieselben Regeln aus 6.2). Beide Felder zugleich nur mit
identischem Inhalt, sonst `400 INVALID_INPUT [action]`. Die Antwort trägt `action` **und** `customer_action` mit gleichem Inhalt
(`{ "delivery": "sent" \| "failed" \| "uncertain" \| "already" \| "not_sent", "reason"? }` bzw. `null`). Kanonisch bleibt `action`.

**Ein Zahlungslink je Zahlung:** zu derselben `payment_intent_id` versendet AlixWork höchstens eine Mail. Ein weiterer, anderer Link zur selben
Zahlung wird angenommen (`outcome: recorded`, `reason: ACTION_LINK_REPEATED`, `action.delivery: already`), aber nicht versendet; es entsteht ein
Prüffall. Nur wenn der erste Versand endgültig abgelehnt wurde (`failed`), ersetzt ein neuer Link den alten.

### 7.4 Stichtage – Bestätigung der Referenz (unverändert)

Gerechnet wird immer vom ursprünglichen `contract_start`. Gratisstart 30.11.2026: `first_paid_day` 28.02.2027, Vertragsmonate 28.02. / 30.03. /
30.04., `min_term_end` (exklusiv) **29.02.2028**, `cancel_by` (letzter Zugangstag) **29.11.2027** = Tag vor (`contract_start` + 12 Monate) –
**nicht** `min_term_end` − 3 Monate − 1 Tag (das wäre der 28.11.2027). Direktstart 31.01.2027: `min_term_end` 31.01.2028, `cancel_by` 30.10.2027.

### 7.4a Kündigungsfrist an Monatsenden – verbindliche Regel (Betreiberentscheidung 26.12.2026)

Die gemeinsame Prüfung aller Starttage 2026–2030 ergab Unterschiede ausschließlich bei `cancel_by` an Monatsenden. Entschieden ist: Es gilt immer die
**kundenfreundlichere, spätere** Frist. Eine Regel für Erstlaufzeit und jede Verlängerung, immer vom ursprünglichen `contract_start`:

```text
n  = Vertragsmonate bis zur Laufzeitgrenze (direct 12, free_start 15, je Verlängerung + 12)
E  = addMonths(contract_start, n)          exklusive Endgrenze (= min_term_end bzw. end_date)
L  = E − 1 Tag                             letzter Vertragstag (inklusiv)
cancel_by = max( addDays(addMonths(contract_start, n − 3), −1),  addMonths(L, −3) )      ISO-Datum, inklusiv
```

`addMonths` begrenzt auf das Monatsende. Beispiele: Direktstart 31.12.2026 → **30.09.2027** (nicht 29.09.); Gratisstart 31.01.2026 → **30.01.2027**
(nicht 29.01.); Direktstart 26.12.2026 → 25.09.2027 (unverändert); Direktstart 29.02.2028 → 28.11.2028; Verlängerung Direktstart 31.12.2026 zum
31.12.2028 → 30.09.2028. Die Beispiele aus 7.4 (29.11.2027, 30.10.2027) bleiben gültig. Startdatum, Preise, Laufzeiten und Stichtage der Raten sind
unverändert. AlixWork vergleicht `cancel_by` der Vertragsmeldung mit dieser Regel (`CONTRACT_TERMS_MISMATCH` bei Abweichung, wie bisher) und prüft `received_on` einer
Kündigung gegen dieselbe Regel. In `reference/vectors.json`: `schedule` (6 Beispiele) und `cancel_by_rule`. Die Datenbankfunktionen rechnen keine
Kündigungsfrist; ein SQL-Nachtrag für den Testbranch ist nicht nötig.

### 7.5 Kein Folgeeinzug bei ungeklärtem Vormonat, Rückstau, manuelle Sperre

- AlixWork stellt für einen Vertrag **keine** neue Rechnung aus und sendet **keine** neue Zahlungsanforderung, solange ein früherer Vertragsmonat
  nicht eindeutig bezahlt ist (`open`, `failed`, `requires_action`, `hold`, `refund_review`, `dispute_open`, `dispute_lost`) oder der Vertrag manuell
  gesperrt ist. Lauf-Ergebnis `blocked` mit `PREDECESSOR_UNRESOLVED` bzw. `CONTRACT_HOLD`; Prüffall `ctr:<order_id>`.
- Fehlen zwei oder mehr Vertragsmonate, wird nichts nachberechnet: `BACKLOG_REVIEW`, Prüffall.
- Eine bereits bezahlte, gemeldete Zahlung wird trotzdem ihrer Rechnung zugeordnet (kein neuer Einzug).
- `GET /contracts/{order_id}` trägt zusätzlich `contract.collection_hold` (boolean).
- Erstattung, Rückbelastung und Kündigungsklärung lösen bei AlixWork nie automatisch eine Erstattung, Gutschrift, Mahnung oder Kontosperre aus.

### 7.6 Nur Testbranch (kein Teil des Vertrags)

`GET …/testbranch/health`, `POST …/internal/run` mit `today`, `POST …/internal/pdf` – siehe `TESTBRANCH_RUNBOOK.md`.


## 8. Nachtrag 4 (26.12.2026, Betreiberfreigabe der Fassungen) – additive Ergänzungen zu v1

Version, Kopfzeilen, Signatur, Pfade und alle bisherigen Felder bleiben unverändert. Beispiele samt Signatur: `reference/vectors.json`
(`contract_direct_with_documents`, `payment_authorization_revoked`).

### 8.1 `contract.accepted`: angenommene Fassungen (`documents`, optional)

```json
"documents": { "terms_version": "EA-B2B-2026-12-26-V1.0", "payment_authorization_version": "EA-KARTE-2026-12-26-V1.0", "accepted_at": "2027-01-15T08:00:00Z" }
```

- Angenommen werden **nur** diese beiden vom Betreiber am 26.12.2026 freigegebenen Kennungen (Betreiberfreigabe, nicht rechtlich geprüft);
  jede andere Kennung oder ein `accepted_at` nach dem `accepted_at` des Vertrags → `422 CONTRACT_TERMS_MISMATCH [documents]`.
- Übertragen werden nur Kennungen und Zeitpunkt – keine Texte und **keine Kartendaten** (unbekannte Felder werden wie bisher mit `400` abgelehnt).
- Schalter `documents_required` (Standard aus): eingeschaltet wird ein Vertrag **ohne** `documents` mit `422 CONTRACT_TERMS_MISMATCH [documents]`
  abgelehnt. **Vor dem Live-Betrieb muss dieser Schalter eingeschaltet sein.**
- AlixWork legt am Vertrag unveränderlich ab: `documents` (wie gemeldet oder `null`) und `terms` – die von AlixWork **selbst berechneten**
  Vertragsdaten: Vertragspartner und Rechnungsaussteller `Alix Lasers GmbH`, Listen-/regulärer Nettopreis (19,95 € bzw. 29,95 €), regulärer
  Bruttopreis, rabattierter Netto-/Bruttopreis (Direktstart 18,95 € bzw. 28,45 € netto) samt Anzahl rabattierter Raten (12 bzw. 0), Gratismonate
  (0 bzw. 3), Ende der Erstlaufzeit, Verlängerung 12 Monate, Kündigungsfrist 3 Monate, `card_data_stored: false`.
- `GET /contracts/{order_id}` trägt zusätzlich `contract.documents`, `contract.terms` und `contract.payment_authorization` (`active` | `revoked`).

### 8.2 `POST /payment-authorizations` – `payment_authorization.revoked` (neu)

`{ version, event_type, event_id, order_id, revoked_at }` – Antwort `200 { ok, event_id, replayed, order_id, payment_authorization: "revoked",
collection_hold: true, review_id: "ctr:<order_id>" }`. Fehler: `404 CONTRACT_NOT_FOUND`, `409 IDEMPOTENCY_CONFLICT`.

- AlixWork sendet für diesen Vertrag **keine** Zahlungsanforderung mehr – auch dann nicht, wenn ein Super Admin die Sperre später löst.
- Solange die Sperre besteht, entsteht auch keine neue Rechnung (Lauf-Ergebnis `blocked` / `CONTRACT_HOLD`); die vertragliche Zahlung bleibt
  geschuldet und wird über den Prüffall `ctr:<order_id>` (`AUTHORIZATION_REVOKED`) manuell geklärt.
- Der Vertrag bleibt `active`; bestehende Rechnungen, Buchungen und der Kunde werden nicht verändert. Keine Erstattung, Gutschrift, Mahnung oder
  Kontosperre. Eine bereits angestoßene Zahlung wird bei Eingang weiterhin genau einmal ihrer Rechnung zugeordnet.
- Wiederholung derselben Meldung ändert nichts. Eine **erneute** Ermächtigung ist in v1 nicht abgebildet (manuelle Klärung).


## 9. Nachtrag 5 (26.12.2026, 20:46 UTC) – Aussteller je Vertrag: Medi Metropole GmbH für neue Verträge

Betreiberentscheidung: Für ausschließlich NEUE Selfservice-Verträge ist die Medi Metropole GmbH alleinige Vertragspartnerin und
Rechnungsausstellerin. Bestandsverträge bleiben bei der Alix Lasers GmbH und werden unverändert verarbeitet. Signatur, Pfade, Schlüssel,
Preise, Stichtage und Kündigungsfrist ändern sich nicht. Die Schnittstelle überträgt nur die Kennung des Ausstellers – keine Firmendaten.

### 9.1 `customer.preflight`: Pflichtfeld `issuer_code`

```json
{ "version": "ea-selfservice-v1", "event_type": "customer.preflight", "event_id": "…", "studio_id": "…", "tariff_code": "booking",
  "checkout_mode": "direct", "issuer_code": "MM", "billing_party": { … }, "verification": { … } }
```

- `issuer_code` muss `"MM"` sein. Fehlt das Feld oder trägt es einen anderen Wert: `422 ISSUER_MISMATCH`, `fields: ["issuer_code"]`. Es wird
  nichts geprüft, zugeordnet oder angelegt.
- Die Kundenprüfung läuft ausschließlich im Kundenbestand der Medi Metropole GmbH. `alixwork_customer_number` in Anfrage und Antwort ist die
  Kundennummer in diesem Bestand (im Test `MMTEST-KD-JJJJ-NNNNN`). Eine Kundennummer der Alix Lasers GmbH ist dort unbekannt (`CUSTOMER_NONE`).
- Antwort (POST und GET) zusätzlich: `issuer_code`. `review_id` hat für neue Vorgänge die Form `cust:MM|<studio_id>`.
- Ist der Aussteller in der Umgebung nicht eingerichtet: `403 ISSUER_NOT_CONFIGURED`.
- Neuer Sperrgrund `STUDIO_CONTRACT_EXISTS`: das Studio hat bereits einen laufenden Selfservice-Vertrag (auch einen Bestandsvertrag der Alix
  Lasers GmbH; ein gekündigter Vertrag gilt bis zu seinem Enddatum als laufend). Keine Zahlungsfreigabe, kein Kunde wird angelegt.
- `GET /preflights/{preflight_id}` zu einer Vorabprüfung des Bestands (vor diesem Nachtrag, ohne `issuer_code`) liefert `payment_release:
  "blocked"`, `reason: "ISSUER_MISMATCH"`, `issuer_code: "ALIX"`. Eine solche Vorabprüfung gibt keine Zahlung mehr frei; eAnamnese stellt eine
  neue Vorabprüfung mit `issuer_code: "MM"`.

### 9.2 `contract.accepted`: Pflichtfelder `issuer_code` und `documents`

```json
{ …, "issuer_code": "MM",
  "documents": { "terms_version": "EA-MM-B2B-2026-12-26-V1.0", "payment_authorization_version": "EA-MM-KARTE-2026-12-26-V1.0", "accepted_at": "…Z" } }
```

| Meldung | Antwort |
|---|---|
| `issuer_code` fehlt oder ≠ `"MM"` | `422 ISSUER_MISMATCH`, `fields: ["issuer_code"]` |
| `documents` fehlt oder nennt andere Kennungen (auch `EA-B2B-…` / `EA-KARTE-…` der Alix Lasers GmbH) | `422 ISSUER_MISMATCH`, `fields: ["documents"]` |
| beides falsch | `422 ISSUER_MISMATCH`, `fields: ["issuer_code", "documents"]` |
| `documents.accepted_at` nach `accepted_at` | `422 CONTRACT_TERMS_MISMATCH`, `fields: ["documents"]` (wie bisher) |
| Aussteller in der Umgebung nicht eingerichtet | `403 ISSUER_NOT_CONFIGURED` |

- Die Prüfung des Ausstellers steht vor allen anderen Vertragsprüfungen. eAnamnese nimmt eine Zahlung erst an, wenn die Vorabprüfung mit
  `issuer_code: "MM"` `allowed` geliefert hat; dann kann die Vertragsmeldung an dieser Stelle nicht mehr scheitern.
- Antwort zusätzlich: `issuer_code: "MM"`. `GET /contracts/{order_id}` trägt `issuer_code` (`"MM"` bzw. `"ALIX"` für Bestand) und unter
  `contract.terms` Vertragspartnerin und Rechnungsausstellerin.
- AlixWork schreibt Aussteller, Mandant und Fassungen beim Abschluss am Vertrag fest; sie sind danach unveränderlich.
- Rechnungsnummern neuer Verträge stammen aus dem eigenen Kreis der Medi Metropole GmbH (im Test `RE-MMTEST-JJJJ-MM-9NNNNN`). `invoice_number` in
  `payment.collection_requested` trägt diese Nummer; das Format der Zahlungsanforderung ist unverändert.

### 9.3 Bestandsverträge (unverändert)

Zu einem vor diesem Nachtrag gespeicherten Vertrag nimmt AlixWork `payment.result`, `contract.cancelled` und `payment_authorization.revoked`
unverändert an und sendet Zahlungsanforderungen wie bisher. Es wird keine neue Fassung unterstellt; Aussteller, Mandant, Nummernkreis und
gespeicherte Fassungen bleiben. Ein Studio mit laufendem Bestandsvertrag kann keinen zweiten Vertrag schließen (`409 STUDIO_CONTRACT_CONFLICT`).

### 9.4 Weitere Werte

- Gründe des Laufs (`internal/run`, `reason`): zusätzlich `ISSUER_NOT_CONFIGURED`, `ISSUER_TENANT_CHANGED`, `NUMBER_RANGE_NOT_RELEASED`, `CUSTOMER_TENANT_MISMATCH`.
- Referenz: `reference/vectors.json` enthält `contract_direct_mm`, `contract_free_start_mm`, das angepasste `preflight_with_verification` und den
  Block `issuer_rule`. Die Beispiele `preflight`, `contract_direct_month_end`, `contract_free_start_clamped` und `contract_direct_with_documents`
  sind als Bestand gekennzeichnet (`expect.legacy_rejected_with`). `schedule` und `cancel_by_rule` sind unverändert.
- **Reihenfolge der Umstellung:** AlixWork lehnt unbekannte Felder ab. eAnamnese sendet `issuer_code` erst, nachdem der neue Stand im Testbranch
  eingespielt ist; umgekehrt lehnt der neue Stand Meldungen ohne `issuer_code` ab.
