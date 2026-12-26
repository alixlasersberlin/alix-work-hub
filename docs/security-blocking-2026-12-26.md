# 59 blockierende Sicherheitsbefunde – Stand 26.12.2026

Grundlage: gespeicherter Tiefenscan vom 23.12.2026 (vor den Korrekturen A1–A5 vom 24.12.). Kein neuer Scan gestartet.

## Geschlossen: 38
- 19 bereits durch A1–A5 behoben, heute im aktuellen Code nachgeprüft (Dokument-, Finanz-, Echtzeit- und Importfunktionen prüfen Firmenzuordnung bzw. exakten Super Admin).
- 19 heute korrigiert:
  - KI-Mailassistent nur für aktive angemeldete Konten; signierte PDFs nur für zugängliche Vorgänge; E-Mail-Ablage nur an zugänglichen Kunden/Aufträgen/Tickets/Reparaturen.
  - Lead-Import überschreibt als Mitarbeiter keine bestehende Anfrage; Rücklastschrift-Mahnung nur an hinterlegte Kundenadresse.
  - Journey-Webhooks nur an öffentliche https-Ziele; Product-Hub-Sprachsync sendet den Schreibschlüssel nur an alix-lasers.com; freier „raw“-Sendeweg der Registrierung entfernt.
  - Mobile Bildschirmsperre rendert keine Inhalte hinter der Sperre (wirkt nach nächster Veröffentlichung).
  - Freigegebene Rechteänderungen: Teamkanal-Mitgliedschaft nicht umschreibbar; PLM-Änderungen nicht selbst freigebbar, QM-Freigabe nur QM; Product-Hub-Warteschlange/Übersetzungen nur Admin/Super Admin, nie eigene Anforderung; eigene Provisionen/Abrechnungen/Auszahlungen nur Super Admin; Inkasso-Einstellungen nur Admin/Super Admin; Signaturanfragen nur Admin/Super Admin; Alix-ID-Adminzugang nur durch Super Admin.

## Nachweise
- Zurückgerollter Datenbank-Prüflauf mit echten Rollen: Finanzrolle ändert Inkasso-Einstellung 0 Zeilen, Admin 1; eigene Auszahlung, eigene Product-Hub-Freigabe und eigene PLM-Freigabe abgewiesen; harmlose Änderungen weiter möglich. Kanalwechsel mangels vorhandener Mitgliedschaften nicht ausführbar geprüft.
- 18 Servertests (u. a. Schreibziel-Liste, Vorgangsbindung) und 2 Ansichtstests bestanden; 12 Funktionen bereitgestellt; 8 Funktionen live ohne/mit öffentlichem Schlüssel 401.
- Nicht mit echter Mitarbeiteranmeldung geprüft.

## Offen: 21
- 14 zur Entscheidung vorgelegt (gewollte Funktionen: freie Texte an gebundene Kundenadressen, Test-SMS, Berichtsversand, Kampagnen, alternative SMS-Nummer, Abmeldelink).
- 7 weiterhin aktiv: Abrechnungs-Rohdaten für Finanzrollen (freigegeben, braucht Umbau dreier Ansichten), erneute Geräteanmeldung nur im Browser geprüft, öffentliche Dokumentlinks durch Ersteller, Terminbestätigung an freie Adresse (jetzt nur interne Mitarbeiter), CMR-Versand an freie Empfänger (2), Sprach-Zuordnung im Product Hub.

eAnamnese: beide Schalter AUS, keine Kunden-, Rechnungs- oder E-Mail-Änderung.
