# Sicherheitsprüfung Ablage „last-offer-docs“ und MFA-Erkennung (29.12.2026)

Nur Quellcodeprüfung mit künstlichen Testdaten. Keine Datenbankabfrage, keine Migration, keine Bereitstellung.
Der tatsächliche Zustand des Buckets in der Datenbank (privat, keine Regel) wurde nicht gelesen und ist gesondert zu bestätigen.

## A1 Ablage „last-offer-docs“ – Zugriffsmatrix laut Quellcode

| Weg | Wer | Prüfung im Dienst | Zugriff |
|---|---|---|---|
| `last-offer` → `create` | aktiver Super Admin | `requireCallerAccess(['Super Admin'])` + Rollenprüfung | einmaliger signierter Upload-Token für genau `test|live/<id>/<Nummer>.pdf` |
| Browser `uploadToSignedUrl` | Inhaber dieses Tokens | Token der Ablage, kein Regelzugriff | genau eine Datei schreiben |
| `last-offer` → `pdf_done` | aktiver Super Admin | wie oben; `%PDF-`-Kopf und SHA-256 müssen stimmen | Dienst liest, speichert Pfad nur einmal |
| `last-offer` → `pdf_url` | aktiver Super Admin | wie oben; Ereignis `pdf_viewed` | signierter Link, 120 s |
| `last-offer` → Versand | aktiver Super Admin | wie oben, Versandsperren | Dienst liest PDF als Anhang |
| `last-offer-public` | Kunde mit gültigem Angebotslink | Linkprüfung, Ablauf | signierter Link, 300 s |
| direkter Browserzugriff (lesen, auflisten, ändern, löschen) | niemand | – | nicht vorgesehen |

Ergebnis: Direkte Browserzugriffe über Regeln sind nicht nötig. Ein privater Bucket ohne Regel verweigert angemeldeten und
anonymen Nutzern jeden direkten Zugriff; jede zusätzliche Regel würde den Zugriff nur erweitern. **Es wird keine Regel vorgeschlagen.**
Der Befund „Bucket ohne Zugriffsregeln“ beruhte auf der falschen Annahme der Prüfung, ohne Regel könne jeder angemeldete Nutzer zugreifen.

Korrektur im Scan (`supabase/functions/security-auto-scan/scan.ts`): `last-offer-docs` ist als reiner Dienst-Bucket geführt;
wäre er öffentlich, wird er weiterhin gemeldet. Andere Buckets ohne Regel bleiben Befund, mit sachlich richtigem Text.

### Prüfplan nach einer späteren Bereitstellung (vom Eigentümer mit Testkonten auszuführen)
Negativ (muss scheitern): angemeldeter Nicht-Super-Admin und nicht angemeldeter Aufruf lesen, listen, laden hoch, überschreiben, löschen
in `last-offer-docs` direkt → jeweils abgelehnt bzw. leere Liste; `last-offer` mit `pdf_url` als Nicht-Super-Admin → 403;
abgelaufener signierter Link → abgelehnt; Upload-Token für einen anderen Pfad → abgelehnt; `pdf_done` mit falschem Prüfwert → 409.
Positiv: Super Admin legt ein **Test**-Sonderangebot an, lädt das PDF hoch, `pdf_done` → ok, `pdf_url` liefert das PDF;
Kundenlink eines Test-Angebots zeigt das PDF. Bestehende Dateien bleiben unverändert.

## A2 MFA-Erkennung privilegierter Rollen

Nachgewiesene Fehler im bisherigen Scan:
1. Er las `security_scan_privileged_no_mfa`. Diese Sicht prüft nur, ob eine Zeile in `user_mfa_secrets` existiert. Die Anmeldung
   verlangt aber einen bestätigten Authenticator-Faktor oder einen aktiven, bestätigten SMS-Faktor (`mfa_sms_factors`).
   Folge: Nutzer mit bestätigtem Faktor wurden als „MFA fehlt“ gemeldet; eine unbestätigte Zeile hätte als geschützt gegolten.
2. Befunde wurden nie geschlossen: nur der Laufvermerk wurde auf „resolved“ gesetzt. Behobene Befunde blieben dauerhaft offen.
3. Lesefehler der Prüfsichten wurden als „nichts gefunden“ behandelt.

Korrektur (Code, nicht bereitgestellt): Der Scan liest Rollen, bestätigte Faktoren und SMS-Faktor nur lesend, zählt ausschließlich
bestätigte Faktoren, schließt eigene Befunde, die nach vollständiger Prüfung nicht mehr zutreffen, und lässt bei Lesefehlern alles offen.
Von Hand angelegte Befunde werden nie geschlossen. Konten, Faktoren und Sitzungen werden nicht verändert.

Offen (Datenbank, nur Vorschlag, nicht ausgeführt): Die Seiten „MFA“ und „Compliance“ im Security Center lesen weiterhin die
Sichten `security_scan_privileged_no_mfa` und `security_scan_mfa_coverage` und zeigen deshalb dieselbe Fehlzählung. Abhilfe wäre eine
nur für Super Admin ausführbare Lesefunktion, die bestätigte Faktoren (`auth.mfa_factors.status = 'verified'`) und
`mfa_sms_factors (enabled, verified_at)` berücksichtigt. Das ist eine Schemaänderung und braucht eine eigene Freigabe.
