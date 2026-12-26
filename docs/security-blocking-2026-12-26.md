# 59 blockierende Sicherheitsbefunde – Abschluss 26.12.2026

## Ergebnis
Alle 59 ausgewählten blockierenden Meldungen wurden mit Nachweis als behoben gemeldet; keine wurde ignoriert. 19 waren durch die Korrekturen A1–A5 vom 24.12. bereits behoben und wurden am aktuellen Code nachgeprüft; 40 wurden in diesem Auftrag korrigiert. Grundlage ist der gespeicherte Tiefenscan vom 23.12., nicht ein neuer Gesamtscan. 175 Warnungen bleiben separat aktiv. Die Datenbankprüfung meldet unverändert 299 vorbestehende Hinweise; die neuen Migrationen haben keinen zusätzlichen Hinweis hinterlassen.

## Sicherheitskorrekturen
- Dokument-, Datei-, Finanz- und Echtzeit-Zugriffe bleiben auf zugeordnete Firmen/Regionsrechte begrenzt; ausschließlich explizit erlaubte Super-Admin-/Maschinenwege bleiben übergreifend.
- Signatur-PDFs und Mailablage verlangen Zugriff auf den benannten Vorgang. Der KI-Mailassistent verlangt ein aktives angemeldetes Konto. Mitarbeiter-Leadimport überschreibt auch bei gleichzeitigen Inserts keine bestehende Anfrage.
- Teamkanal-Mitgliedschaften können weder umgeschrieben noch zur Umgehung einer privaten Kanalgrenze neu angelegt werden. Ersteller sind serverseitig festgehalten.
- PLM-/Product-Hub-Anforderungen sind nicht selbst freigebbar; QM-Freigabe nur QM. Übersetzungsänderungen verlieren ihre Freigabe. Die eigentliche Master-Veröffentlichung bleibt beim bestehenden einzelnen Klick.
- Eigene Provisionen, Abrechnungen und Auszahlungen kann nur der Super Admin freigeben/abrechnen. Die bestehenden Fälligkeitsregeln bleiben zusätzlich aktiv.
- Inkasso-Einstellungen ändern nur Admin/Super Admin. Abrechnungs-Rohdaten sind aus normalen Spaltenabrufen ausgeschlossen und nur über eine aktive Admin-/Firmen-/Regionsprüfung erhältlich. Vier Vertragsansichten sowie der Ratenplan-Abgleich wurden angepasst.
- Signaturanfragen nur Admin/Super Admin; Alix-ID-Adminzugänge nur Super Admin.
- Gerätefreigabe verlangt serverseitig einen signierten, höchstens fünf Minuten alten TOTP-Nachweis. Browser-Zwischenspeicher und selbst eingetragene Bestätigungen genügen nicht.
- Freie Versandtexte wurden gemäß Freigabe durch feste Standardvorlagen bzw. gespeicherte feste Vorlagen ersetzt. Das gilt für Mail-Center, Auftrags-Sammelversand, Rechnungen, Erinnerungen, Inkasso-SMS, Test-SMS, Kampagnen und Frachtpapier-Mails. Bestehende Versandwege ohne Vorlagenkennung nutzen serverseitige Standardvorlagen statt pauschaler Ablehnung. Rechnungs-PDF-Pflicht und Archiv bleiben erhalten.
- Empfänger sind zugängliche Kunden/aktive zugeordnete Mitarbeiter oder die geprüfte Adresse des konkreten Kundenfalls; freie Kopien/Erinnerungsüberschreibungen werden nicht übernommen. Berichtsempfänger sind aktive Mitarbeiter. Alternative OP-SMS-Nummern bleiben zusätzlich berechtigungs-/bestätigungs-/grundgebunden und müssen jetzt zu bekannten Kunden/Mitarbeitern gehören.
- Neue Werbe-Abmeldelinks enthalten eine empfängergebundene HMAC-Signatur. Eine E-Mail-Adresse allein kann keine Abmeldung oder Statusabfrage mehr auslösen.
- Sprachsync-Schlüssel dürfen nur zur eigenen COM-Webseite reisen, keine Umleitung. Schreibziel und Geheimnisname sind serverseitig zugeordnet. Journey-Webhooks verlangen ein separat im Server freigegebenes exaktes Ziel; kein konfiguriertes Ziel bedeutet keinen Webhook-Versand. Der freie Registry-Rohzugang wurde entfernt. Sprachübertragung prüft die remote bestätigte Hub-/Produkt-ID statt einer lokal umschreibbaren Zuordnung.
- Mobile Bildschirmsperre rendert geschützte Inhalte nicht hinter der Sperre. Frontendkorrekturen wirken in der veröffentlichten App erst nach Veröffentlichung; es wurde kein Gesamt-Publish ausgeführt.

## Nachweise und Grenzen
- 120 gezielte Deno-Tests bestanden, darunter 61 eAnamnese-Tests; alle künstlichen Provideraufrufe wurden abgefangen. 5 Ansichtstests bestanden.
- Zwei vollständig zurückgerollte Datenbank-Prüfläufe mit echten Rollen und künstlichen Datensätzen: Finanzrolle ändert Inkasso-Einstellung 0 Zeilen, Admin 1; Kanalwechsel und unberechtigter privater Beitritt gesperrt, normale Mitgliedschaftspräferenz erlaubt; Rohdatenspalte/Privilegabruf für Nichtadmins gesperrt; Gerätefreigabe ohne/mit altem Zweitfaktor gesperrt, mit frischem Nachweis erlaubt; eigene/gefälschte Änderungsfreigabe und eigene Provisionsabrechnung/-auszahlung gesperrt. Keine Datenbliebenstände.
- 14 zuletzt bereitgestellte Serverwege mit absichtlich ungültiger Anmeldung live 401; unsignierte Abmeldung und Produktions-Health ebenfalls 401. Zuvor acht weitere Live-Abweisungen.
- Typecheck der geänderten Versandfunktionen und App-Prüfung erfolgreich. Browsercheck der Abmeldeseite ohne Versand (Antworten künstlich abgefangen): ohne Signatur kein Abmeldeknopf, Adresse nicht änderbar; signierter Link fordert ausdrückliche Bestätigung.
- Unabhängige Codeprüfung fand eine zu pauschale Nichtvorlagen-Sperre; sie wurde durch feste Standardvorlagen für die bestehenden Aufrufer korrigiert. Zwei Regressionstests zeigten eine bei der Status-/Textumstellung verlorene Rechnungs-PDF-Pflicht; sie wurde wiederhergestellt. Kein neuer unabhängiger Gesamtscan und keine vollständige Mitarbeiter-Ende-zu-Ende-Abnahme.

## Was bewusst gesperrt oder nicht geprüft ist
- Bereits versandte unsignierte Werbe-Abmeldelinks werden nicht unsicher weiter akzeptiert. Betroffene können auf die ursprüngliche E-Mail mit ihrem Abmeldewunsch antworten. Neue Werbe-E-Mails bekommen signierte Links; kein neuer Werbeversand wurde getestet oder ausgelöst.
- Für Journey-Webhooks ist kein freigegebenes Ziel hinterlegt: diese Aktionen bleiben gesperrt, bis eine konkrete erlaubte Adresse geschützt konfiguriert wird.
- Die reale COM-Antwortstruktur des zusätzlichen Mapping-Abrufs wurde nicht mit Zugangsschlüssel geprüft. Ohne eindeutige Identitätsantwort bleibt die Sprachübertragung gesperrt und meldet REMOTE_IDENTITY_NOT_CONFIRMED; eine erfolgreiche echte Übertragung wird nicht behauptet.
- Kein echter E-Mail-/SMS-/WhatsApp-Versand und kein echter Mitarbeiterbrowserzugang für Tests. Vorlagenansichten/Geätesperre sind noch nicht allgemein veröffentlicht.

## Keine Aktivierung / keine Geschäftswirkungen
Die eAnamnese-Einstellung fehlt weiterhin und bedeutet beide Schalter AUS; es gibt keine Einzelkundenfreigabe. Kunden 3266, Kundenvermerke 3 und Rechnungen 8414 unverändert. eAnamnese-Rechnungen 0, eAnamnese-Versandlogs 0. Unsere echten Kundenänderungen, Rechnungen und E-Mails: jeweils 0. Es wurden nur Sicherheitsregeln, Funktionscode und technische Sandbox-Prüfstände gespeichert.
