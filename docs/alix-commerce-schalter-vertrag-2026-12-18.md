# Schnittstellenvertrag: Schalter „ALIX Commerce“ je Gerät (Stand 18.12.2026)

AlixWork bleibt die führende Quelle. Es gibt genau einen Schalter und genau einen Schreibweg; die Schalter in AlixWork
und die Commerce-Geräteliste verwenden dieselbe Funktion und dieselbe Speicherung.

## Aufruf

- Adresse: `https://xmrmkgfgpoundfwhnxfs.supabase.co/rest/v1/rpc/alix_commerce_set_enabled_v1`
- Methode: `POST`, `Content-Type: application/json`
- Authentifizierung (beide Kopfzeilen erforderlich):
  - `apikey: <öffentlicher AlixWork-Schlüssel>` – derselbe, den ALIX Commerce bereits für die AlixWork-Anmeldung nutzt
  - `Authorization: Bearer <Zugriffstoken der AlixWork-Sitzung>` – die bestehende Live-Sitzung (Super Admin, zweiter Faktor bestätigt, `aal2`)
- Der Aufruf gehört in den Server von ALIX Commerce (bestehende Live-Sitzung); kein zusätzlicher Schlüssel im Browser.

## Anfrage

```json
{ "p_product_id": "<Geräte-ID aus AlixWork, UUID – Feld id der Übergabe>", "p_enabled": true }
```

`true` = Aktiv (im Shop sichtbar), `false` = Inaktiv (zurückgezogen).

## Erfolgsantwort (HTTP 200)

```json
{ "product_id": "<UUID>", "channel": "commerce", "enabled": true, "previous_enabled": false, "changed": true, "at": "2026-12-18T02:30:00Z" }
```

- `enabled` ist der nach dem Speichern erneut gelesene, tatsächlich gespeicherte Zustand. Nur diesen Wert anzeigen.
- `changed: false` (ohne `at`): Zustand stand bereits so; nichts geschrieben, kein Protokolleintrag. Wiederholungen sind damit gefahrlos.

## Fehler (Antwort `{ "code": "...", "message": "..." }`) – nie als Erfolg anzeigen, keinen lokalen Ersatzzustand setzen

| HTTP | code | message | Bedeutung |
|---|---|---|---|
| 401 | – | – | Token fehlt, ist abgelaufen oder widerrufen |
| 403 | 42501 | `verified_super_admin_required` | kein aktiver Super Admin oder zweiter Faktor nicht bestätigt |
| 401 | 42501 | `permission denied for function …` | Aufruf ohne Anmeldung |
| 400 | 22023 | `confirmation_required` | Geräte-ID oder Zustand fehlt |
| 400 | 22023 | `product_not_found` | Gerät existiert nicht |
| 400 | 22023 | `other_channel_activation_requires_review` | Webseiten-Aktivierung im Product Hub ist nicht ausgeschaltet; es wird nichts geändert |
| 4xx/5xx | 40000 | `state_not_stored` | gespeicherter Zustand weicht ab; die Änderung wurde vollständig verworfen |
| Netzfehler/Zeitüberschreitung | – | – | Ergebnis unbekannt: Zustand über die Übergabe neu lesen, nicht blind wiederholen und nichts annehmen |

## Wirkung auf den Katalog

Die Übergabe `alix_commerce_hub_feed_v1` liest den Schalter bei jedem Abruf direkt aus der Speicherung (kein Zwischenspeicher in AlixWork):

- Aktiv: `channel_status = "published"`, `publish_state = "published"`, `hold = false`, dazu `status = "published"` und `compliance_approved = true`.
- Inaktiv: `channel_status = "not_published"`, `publish_state = "draft"`, `hold = true`.

Der Katalogdienst darf ein Gerät nur ausliefern, wenn alle drei Kanalwerte „Aktiv“ zeigen. Nach erfolgreichem Umschalten sollte ALIX Commerce
seine Synchronisation (`alix-commerce-hub-sync`, Aktion `sync`) sofort auslösen, sonst wirkt die Änderung erst mit dem nächsten 5-Minuten-Lauf.

## Protokoll

Jede tatsächliche Änderung schreibt Benutzer, Gerät, bisherigen und neuen Zustand und Zeitpunkt in das Product-Hub-Protokoll
(`ph_sync_log`, Vorgang `commerce_switch`) und in die Feldhistorie (`ph_field_history`, Feld „ALIX Commerce“).

## Nicht betroffen

Preise und Preisfreigaben, Zahlungen, Checkout (`checkout_enabled` bleibt `false`), Bestellungen, Webseiten-Kanäle, Compliance-Stand, Aufgaben, Holds anderer Kanäle.
Der Product Hub ist mandantenübergreifend (Geräte tragen keinen Mandanten); der Zugriff ist auf Super Admins des AlixWork-Kontos beschränkt.
