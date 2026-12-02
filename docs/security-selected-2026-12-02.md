# Kritische Sicherheitskorrekturen – 02.12.2026

Ausgangslage: gespeicherter Bericht (unvollständig) mit 202 kritischen Befunden und 335 Warnungen. Keine neue Tiefenprüfung.

Behoben und als erledigt gemeldet: 69 Meldungen (21 kritisch, 48 Warnungen).
- create-user / update-user-roles: Super-Admin-Rolle nur durch Super Admin vergebbar, bestehende Super Admins nur durch Super Admin änderbar.
- ac-draft-reply: liest nur Gespräche mit Leserecht des Aufrufers; Ton/Sprache nur aus festen Optionen.
- finance-report-run: Bericht und Buchungen mit den Rechten des Aufrufers (Firma/Buchungskreis).
- delivery-notify: nur sichtbare Aufträge; Empfänger-E-Mail und SMS-Nummer nur aus hinterlegten Daten (Hintergrundjobs unverändert).
- pruefung-release: nur Rollen der Seite Raten-Prüfung.
- pdf-order-commit: nur Rollen der PDF-Import-Prüfseite.
- customer-portal-lookup: bereits seit d16ca6b2a mit E-Mail-Code abgesichert (Befund veraltet).

Nachweise: 4 Deno-Tests (Super-Admin-Regel), Typprüfung aller Funktionen, Live-Aufruf ohne Anmeldung → 401/403.
Nicht geändert: Rücklastschrift-Ablauf, Bankfunktionen, Zeitpläne, Schlüssel, Product-Hub-Sperren/Notstopp.
Offen: 181 kritische Befunde und 287 Warnungen; finance-ch-reconcile (CH-Buchungskreis ohne Firmenbindung) benötigt fachliche Entscheidung.
