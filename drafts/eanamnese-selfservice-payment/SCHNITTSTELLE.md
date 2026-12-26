# Schnittstellenvertrag `ea-selfservice-v1` – ENTWURF (26.12.2026)

Gegenstück: eAnamnese-Agent (ebenfalls als Entwurf). **Dieses Dokument und `src/wire.ts` sind kanonisch**; eAnamnese passt Rumpf, Kopfzeilen
und Signatur daran an. Regeln: `src/core.ts`. Kein Endpunkt dieses Vertrags existiert bisher live.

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
- `min_term_end` ist **exklusiv** (erster Tag nach der Erstlaufzeit). `cancel_by` ist **inklusiv**: letzter Tag, an dem die Kündigung zugehen kann
  = Tag vor (`min_term_end` − 3 Monate, gerechnet vom ursprünglichen `contract_start`).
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
  "tariff_code": "booking-anamnesis", "checkout_mode": "direct", "billing_party": { … wie in 3.1 … } }
```
Antwort `200 { "ok": true, "payment_release": "allowed" | "blocked", "reason": null | "CUSTOMER_NONE" | "CUSTOMER_AMBIGUOUS" | "CUSTOMER_TENANT_BLOCKED" | "NO_RECIPIENT" | "TAX_REVIEW_REQUIRED" | "COMPANY_NOT_VERIFIED" }`.

- Rein lesend: speichert nichts, legt keinen Kunden an, erzeugt keine Rechnung.
- **Harte Sperre:** eAnamnese gibt weder Zahlung noch Vertragsabschluss frei, solange die Antwort nicht `allowed` lautet. Jede andere Antwort
  (auch Fehler, Zeitüberschreitung, `403`) gilt als `blocked`.
- `company_verified` des Absenders ist notwendig, aber nie hinreichend: AlixWork entscheidet anhand der eigenen Kundendaten
  (exakte Kundennummer, passende Postleitzahl, Inland, Rechnungsempfänger vorhanden).
- Ohne `alixwork_customer_number` ist das Ergebnis immer `blocked`. **B3 ist fachlich entschieden (26.12.2026, 18:41 UTC), aber nicht implementiert:** Nach erfolgreicher Firmen-/E-Mail-Prüfung eindeutige Bestandskunden wiederverwenden bzw. eindeutig verifizierte Neukunden automatisch in AlixWork anlegen; mögliche Dubletten/unklare Daten manuell vor Zahlung klären. Die atomare/idempotente Anlage und bestätigte Nummernrückgabe sind ein gesonderter, noch zu autorisierender Umsetzungsschritt **vor** der rein lesenden Vorabprüfung, kein neuer Wire-v1-Endpunkt. Identity-/Verifizierungsnachweise dürfen nicht allein auf einem Client-Flag beruhen.
- `contract.accepted` (3.1) wiederholt dieselbe Prüfung serverseitig; eine Meldung ohne bestandene Prüfung führt nie zu einer Rechnung.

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
4. `requires_action` (SCA/3DS): Kunde erhält einen sicheren Link auf die eAnamnese-Zahlungsseite; AlixWork versendet keine Zahlungslinks. Verbindlicher Anforderungsnachtrag: befristeter, authentifizierter bzw. unerratbarer Zugriff, serverseitig an berechtigten Kunden und bestehenden PaymentIntent gebunden. Umsetzung und Co-Test stehen aus; kein neues Zahlungsobjekt durch Linkaufruf.
5. Unklarer Zahlungsausgang: manuell prüfen, keine erneute automatische Abbuchung und keine automatische Kontosperre. Der lesende Statusabgleich bleibt erlaubt; ein unbekannter Collection-Status allein beweist nicht, dass bei Stripe kein Einzug entstanden ist. Die vorhandenen Wire-v1-Regeln bleiben unverändert, insbesondere `not_created` nur bei nachweislich nicht entstandenem PaymentIntent. Buchungsabgleich muss genau eine Zahlung auf genau eine AlixWork-Rechnung bestätigen.

### 4.2 `GET /payment-collections/{collection_id}` – Abgleich
`collection_id` steht prozentkodiert im Pfad (`col%3A<order_id>%3A<period_start>`); signiert wird der Pfad genau in dieser Form, mit leerer `event_id`-Zeile.
`200 { "status": "accepted" }` oder `404` (nachweislich unbekannt). AlixWork fragt nur lesend ab, wenn eine Anforderung unklar blieb
(Zeitüberschreitung, 5xx). Erst nach `404` wird dieselbe `collection_id` erneut gesendet; nie eine neue Kennung für denselben Vertragsmonat.

## 5. Zusicherungen AlixWork

- Genau eine Rechnung je `order_id` + `period_start`, eine Rechnungsnummer aus dem bestehenden Nummernkreis, eine Position.
- Zahlungseingang nur aus `payment.result`; kein zweiter Einzug per Überweisung oder SEPA; keine Mahnung ohne Freigabe.
- Rechnungsversand nur durch AlixWork; eAnamnese versendet keine Rechnungen und erstellt keine Stripe-Rechnungen.
- Schalter fehlen oder AUS → jede Anfrage `403 ENVIRONMENT_DISABLED`, ohne Speicherung.
