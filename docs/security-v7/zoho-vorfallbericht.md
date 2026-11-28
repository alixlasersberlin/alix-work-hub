# Zoho-Vorfall 28.11.2026 – Zusammenfassung

Vollständiger Bericht mit allen Rechnungsnummern: in den Dateien des Inhabers (`Zoho_Vorfallbericht_2026-11-28.md`).

- Lauf `7012f728…`, 13:54:32 UTC, manuell, ohne erfassten Benutzer, Status weiterhin „running“, keine Mail laut Lauf.
- 21 neue Rechnungen (Alix Deutschland, Rechnungsdaten Jan–Jul 2025), 257.446,94 € gesamt, 255.425,04 € offen.
- Erneute lesende Prüfung 28.11.2026 17:50 UTC: keine Dubletten (Nummer in keinem Mandanten vorher vorhanden), keine späteren Änderungen, kein weiterer Lauf seitdem.
- Nicht bestätigt: Abgleich mit Zoho-Audit-Log; frühere Aufrufe vor 14:15 UTC; Versand.
- Absicherung seit V6: nur Maschinenzugang oder berechtigte aktive Admins, Firmenprüfung, Dry-Run ohne Mail; unberechtigte Aufrufe 401.
- Keine Rechnungen verändert. Entscheidung über Behandlung liegt beim Inhaber.

## Nachtrag 28.11.2026 19:45 UTC – Mahnrisiko
- Keine Mahnungen/Erinnerungen versendet: finance_reminder_items, op_light_dunning_log, rz_reminders/rz_reminder_log, op_light_escalations = 0; collect_events ohne email/sms/letter; keine aktiven collect_blocks.
- 14 Rechnungen stehen in 14 ALIX-COLLECT-Fällen (10 bestanden bereits seit Aug/Sep 2026, 4 neu vom 28.11.).
- Kritisches Risiko: collect-engine (täglich 06:15 UTC) hätte Mahnvorschläge, Gebühren/Zinsen und je Stufe automatische Sperren erzeugt.
- Schutzmaßnahme mit Nutzerfreigabe: paused_until=2026-12-28 für alle 14 Fälle (nur Pausendatum; Rechnungen/Zahlungen unverändert).
- Offen: Abgleich gegen echte Zoho-Daten (Zahlungsstatus/offener Betrag in Zoho) – nicht live geprüft.
