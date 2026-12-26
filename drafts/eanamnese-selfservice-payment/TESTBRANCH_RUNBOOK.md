# Testumgebung – gemeinsamer Systemtest eAnamnese ↔ AlixWork (`ea-selfservice-v1`)

Gilt **nur** für eine isolierte Testumgebung (eigene Datenbank, eigene Funktionen, eigene Geheimnisse). Nichts davon wird in der echten
Umgebung ausgeführt. In der Testumgebung gibt es keine echten Kunden; Stripe läuft dort im Testmodus der eAnamnese-Seite.

## 0. Vor dem Start (jede Seite für sich, ohne Netz)

1. AlixWork: `tests/pg/run.sh` und die Tests ohne Datenbank (siehe `README.md`) – erwartet 23/23 und 40/40.
2. Beide Seiten: alle 10 Beispiele aus `reference/vectors.json` nachrechnen (neun Signaturzeilen → Signatur). AlixWork: `tests/reference_test.ts`.
3. Gegenseitig schriftlich bestätigen: AlixWork-Origin und eAnamnese-Origin der Testumgebung (Schema + Host, ohne Schrägstrich am Ende).

## 1. AlixWork-Testumgebung herrichten

| # | Schritt | Prüfung |
|---|---|---|
| 1 | Die Testdatenbank enthält das AlixWork-Schema (Tabellen `customers`, `zoho_invoices`, `finance_transactions`, `integration_logs`, `email_send_log`, `app_settings`, `number_ranges`, `invoice_number_ranges`, `zoho_items`, `tenants`, `finance_reminder_items`, `op_light_dunning_log`, `finance_sepa_run_items` und die bestehenden Funktionen). Die drei Tarifartikel EA-TERM-PLUS, EA-ANAM-PLUS, EA-PRO (Quelle `manual`, aktiv) und der Mandant `DE` müssen vorhanden sein. | `select sku from zoho_items where source_system = 'manual' and status = 'active' and sku like 'EA-%'` → 3 Zeilen |
| 2 | `sql/001_ea_selfservice.sql.txt` als eine Migration einspielen (Inhalt unverändert; wiederholbar). | 36 Funktionen `ea_ss_%`; `select public.ea_ss_settings()` als Dienstkonto → alle Schalter `false` |
| 3 | `src/*.ts` nach `supabase/functions/eanamnese-api/selfservice/` übernehmen; die Importe `../../../supabase/functions/eanamnese-api/…` werden zu `../…`, `../../../supabase/functions/_shared/…` zu `../../_shared/…`. | `deno check` |
| 4 | In `supabase/functions/eanamnese-api/index.ts` **vor** der bestehenden Verteilung ergänzen: `if (path.includes('/eanamnese-api/v1/selfservice/')) return selfservice(req);` mit `const selfservice = serveSelfservice();` (aus `./selfservice/edge.ts`). Bestehende Routen bleiben unverändert. | bestehende 83 Tests weiterhin grün |
| 5 | Geheimnisse der Testumgebung setzen (nie im Chat, nie im Code): `EANAMNESE_SS_IN_SANDBOX_HMAC_SECRET`, `EANAMNESE_SS_IN_PRODUCTION_HMAC_SECRET`, `EANAMNESE_SS_OUT_SANDBOX_HMAC_SECRET`, `EANAMNESE_SS_OUT_PRODUCTION_HMAC_SECRET` (je mind. 32 Zeichen, alle verschieden), `EANAMNESE_SS_OWN_ORIGIN`, `EANAMNESE_SS_EA_ORIGIN`, `CRON_SECRET`. Für Mails der Testumgebung **keinen** echten Mailschlüssel setzen (`RESEND_API_KEY` fehlt → Versand `failed`, nichts verlässt das System) oder einen Auffang-Posteingang verwenden. | Anfrage ohne Signatur → `400`/`401`; mit Signatur → `403 ENVIRONMENT_DISABLED` |
| 6 | Schalter der Testumgebung: `insert into app_settings (key, value) values ('eanamnese_selfservice', '{"enabled": true, "collection_enabled": true}')`. | Vorabprüfung antwortet `200` |
| 7 | Testbenutzer mit Rollen Super Admin, Admin und einer Rolle ohne Adminrechte anlegen; `ui/SelfserviceReview.tsx` nach `src/pages/` übernehmen und als geschützte Route anschließen (nur Testumgebung). | Prüfliste lädt für Admin, Entscheidung nur für Super Admin |

Kein Zeitplan: der Lauf wird im Test von Hand ausgelöst (`POST …/v1/selfservice/internal/run`, `Authorization: Bearer <CRON_SECRET>`, Rumpf `{"dry_run": false}`).
Der Lauf rechnet mit dem heutigen Berliner Datum. Folgemonate und der erste Zahltag lassen sich deshalb so testen:
- **Gratisstart mit Vertragsbeginn heute − 3 Monate** (`accepted_at` an diesem Tag): der erste Zahltag ist heute, der Lauf erstellt die Rechnung und sendet die Zahlungsanforderung.
- **Direktstart:** Vertragsbeginn heute; der Folgemonat wird am echten Stichtag geprüft oder in der Testumgebung über die Datenbankfunktion
  `ea_ss_issue(order_id, period_start, p_today, expected_gross_minor, false)` mit vorgegebenem `p_today` ausgelöst. Ein Direktstart mit Vertragsbeginn
  vor mehr als einem Vertragsmonat wird bewusst nicht nachberechnet (`BACKLOG_REVIEW`).

## 2. Gemeinsame Testfälle (eAnamnese sendet, AlixWork prüft)

Alle Kennungen und Firmen sind künstlich. Vor und nach jedem Block Zähler festhalten: Kunden, Rechnungen, Buchungen, Mailprotokoll, Nummernkreise, Prüffälle.

| # | Fall | Erwartung AlixWork |
|---|---|---|
| T1 | Vorabprüfung Neukunde mit vollständigen Nachweisen | `allowed`, `customer_created: true`, Kundennummer; 1 neuer Kunde |
| T2 | T1 fünfmal wiederholt und parallel | immer dieselbe Nummer, weiterhin 1 Kunde |
| T3 | Vorabprüfung ohne `verification` / mit fremder E-Mail / 40 Tage altem Nachweis / `company_verified: false` | `blocked` mit `EMAIL_NOT_VERIFIED` bzw. `COMPANY_NOT_VERIFIED`; Prüffall; kein Kunde |
| T4 | Zweites Studio mit derselben Firma, ähnlichem Namen, gleicher Adresse | `blocked` (`CUSTOMER_LINKED_TO_OTHER_STUDIO` / `DUPLICATE_SUSPECTED`); kein zweiter Kunde |
| T5 | Prüffall aus T4: Super Admin „neuen Kunden anlegen“ bzw. „zuordnen“; danach erneute Vorabprüfung | `allowed` mit der entschiedenen Nummer; Protokolleintrag |
| T6 | Direktstart je Tarif: Zahlung der 1. Rate (Stripe-Test), `contract.accepted` mit bestätigter Nummer | `201`, Rechnung `RE-…` bezahlt, 1 Buchung, 1 Mail mit PDF „BEZAHLT per Karte“ |
| T7 | T6 wiederholt (gleiche `event_id`) und mit geändertem Rumpf | `200 replayed` bzw. `409 IDEMPOTENCY_CONFLICT`; nichts doppelt |
| T8 | `contract.accepted` ohne vorherige Vorabprüfung | `201`, `customer_match.review_required / CUSTOMER_NOT_CONFIRMED`, keine Rechnung, Zahlung gehalten, Prüffall |
| T9 | Gratisstart je Tarif | keine Rechnung, keine Anforderung bis `first_paid_day` |
| T10 | Folgemonat: Rechnung, dann `POST /payment-collections` an eAnamnese | eAnamnese prüft Signatur und Vertrag, antwortet `accepted`; genau eine Anforderung je `collection_id` |
| T11 | `payment.result succeeded` (einmal, wiederholt, parallel, zweite `event_id` zur selben Zahlung) | 1 Buchung; `booked` / `replayed` / `already` |
| T12 | `succeeded` mit falschem Betrag, fremder `collection_id`, fremder `invoice_id`, wiederverwendeter Zahlungskennung | `review`, keine Buchung, Prüffall |
| T13 | `requires_action` mit `action` (gültig; fremde Origin; abgelaufen; über 168 h) | gültig: 1 Mail an die Rechnungs-E-Mail, `action.delivery: sent`; sonst `400`; danach `succeeded` → `booked` |
| T14 | `uncertain`, später `succeeded` | `recorded/hold` + Prüffall; keine neue Anforderung; danach `booked` |
| T15 | eAnamnese beantwortet eine Anforderung nicht und meldet beim Abgleich `404` | Anforderung `hold` + Prüffall; nach „erneut senden“ dieselbe `collection_id` |
| T16 | `failed`, `failed + not_created`, `refunded`, `disputed` → `dispute_won` | nur Zustände/Prüffälle; keine Mahnung, keine zweite Anforderung, Rechnung und Buchung unverändert |
| T17 | Sandbox-Schlüssel: T1, T6, T10, T11 | Nummern `SBX-…`; Zähler für Kunden, Rechnungen, Buchungen, Mailprotokoll, Nummernkreise unverändert |
| T18 | Kündigung zur Laufzeitgrenze; außerhalb der Frist | `200` bzw. `422 CHANGE_REQUIRES_REVIEW` |
| T19 | Offene Kartenrechnung nach `failed`: Mahnwesen, Offene Posten, ALIX COLLECT, SEPA-Lauf der Testumgebung ansehen | Rechnung erscheint nirgends als mahnbar; nach Freigabe (Super Admin) erscheint sie |
| T20 | Studio aus dem bestehenden Kalendermonatslauf meldet sich im Selfservice an und umgekehrt | `LEGACY_CONTRACT_EXISTS` bzw. Bestand lehnt die Bindung ab |

## 3. Rückbau der Testumgebung

Schalter entfernen (`delete from app_settings where key = 'eanamnese_selfservice'`), Route aus `index.ts` nehmen, Geheimnisse löschen.
Die Funktionen `ea_ss_%`, die drei Auslöser, die zwei Richtlinien und die zwei Indizes können bleiben (ohne Schalter wirkungslos) oder werden entfernt;
die Prüfbedingung `zoho_invoices_handover_kind_chk` erst zurückstellen, wenn keine Rechnung mehr `karteneinzug` trägt.

## 4. Nicht Teil dieses Tests

Echte Umgebung, echter Mailversand an Kunden, Stripe-Livemodus, Zeitplan, Tarifwechsel/Pause, Gutschriften. Dafür gilt `RUNBOOK.md` mit eigenen Freigaben.
