# Schnittstellenvertrag `ea-selfservice-v1` – ENTWURF (26.12.2026)

Gegenstück: eAnamnese-Agent (ebenfalls als Entwurf). Verbindliche Quelle der Feldprüfung ist `src/wire.ts`, der Regeln `src/core.ts`.
Kein Endpunkt dieses Vertrags existiert bisher live.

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

Signiert wird, mit Zeilenumbruch verbunden:
`Version, Key-Id, METHODE, Ziel-Origin, Pfad samt Abfrageteil, Timestamp, Nonce, event_id, SHA-256(Rumpf)`.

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
- `cancel_by` = Tag vor (`min_term_end` − 3 Monate).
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

### 3.2 `POST /payments` – `payment.result` (aus dem verifizierten Stripe-Ereignis)

```json
{ "version": "ea-selfservice-v1", "event_type": "payment.result", "event_id": "evt-<stripe event id>",
  "order_id": "…", "period_start": "2027-02-15", "period_end": "2027-03-15",
  "collection_id": "col:<order_id>:2027-02-15", "invoice_id": "…", "payment_intent_id": "pi_…",
  "result": "succeeded | failed | requires_action | refunded | disputed | dispute_won | dispute_lost",
  "amount_minor": 2255, "currency": "EUR", "occurred_at": "…Z", "failure_code": null }
```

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

Basis: `{eAnamnese-Origin}/v1/selfservice` (Schlüssel `ss-out-*`)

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
4. `requires_action` (SCA/3DS): Kunde wird auf die sichere eAnamnese-Zahlungsseite geführt (erneute Anmeldung); AlixWork versendet keine Zahlungslinks.

### 4.2 `GET /payment-collections/{collection_id}` – Abgleich
`200 { "status": "accepted" }` oder `404` (nachweislich unbekannt). AlixWork fragt nur lesend ab, wenn eine Anforderung unklar blieb
(Zeitüberschreitung, 5xx). Erst nach `404` wird dieselbe `collection_id` erneut gesendet; nie eine neue Kennung für denselben Vertragsmonat.

## 5. Zusicherungen AlixWork

- Genau eine Rechnung je `order_id` + `period_start`, eine Rechnungsnummer aus dem bestehenden Nummernkreis, eine Position.
- Zahlungseingang nur aus `payment.result`; kein zweiter Einzug per Überweisung oder SEPA; keine Mahnung ohne Freigabe.
- Rechnungsversand nur durch AlixWork; eAnamnese versendet keine Rechnungen und erstellt keine Stripe-Rechnungen.
- Schalter fehlen oder AUS → jede Anfrage `403 ENVIRONMENT_DISABLED`, ohne Speicherung.
