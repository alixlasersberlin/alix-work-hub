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

Ergebnis: Laut Quellcode sind direkte Browserzugriffe über Regeln nicht vorgesehen; alle Zugriffe laufen über die genannten Dienste.
Ob der Bucket in der Datenbank tatsächlich privat und wie er geregelt ist, wurde nicht gelesen.

Stand nach der Nachkorrektur (14:22 UTC): Der Scan kennt **keine Ausnahme anhand des Bucket-Namens**. Ein privater Bucket ohne
Regel bleibt ein prüfbedürftiger Befund; ein öffentlicher Bucket wird immer gemeldet. Der Befundtext behauptet weder, dass fehlende
Regeln jeden Nutzer freigeben, noch dass sie den Zugriff sicher verweigern, sondern verlangt die Prüfung.

Vorschlag (nicht ausgeführt, eigene Freigabe nötig): für `last-offer-docs` eine ausdrückliche restriktive Server-only-Regel, damit die
Absicht in der Datenbank steht und die Prüfsicht den Bucket als geregelt führt. Entwurf:

```sql
-- Nur Vorschlag. Schränkt ausschließlich ein; Dienste mit Dienstschlüssel und signierte Links bleiben unberührt.
CREATE POLICY "last_offer_docs_server_only" ON storage.objects
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id <> 'last-offer-docs')
  WITH CHECK (bucket_id <> 'last-offer-docs');
```

Vor einer Ausführung zu klären: Die Prüfsicht `security_scan_bucket_audit` erkennt Regeln nur am Muster `bucket_id = '…'`; ob sie
diese Schreibweise (`<>`) zählt, muss an der Sicht geprüft und die Sicht bei Bedarf in derselben freigegebenen Korrektur angepasst
werden. Bestehende Dateien bleiben unverändert.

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

Stand nach der Nachkorrektur (14:22 UTC, Code, nicht bereitgestellt):
- **Eine kanonische Quelle.** Scan und Security Center lesen dieselben Audit-Sichten `security_scan_privileged_no_mfa` und
  `security_scan_mfa_coverage` für bestätigte native ALIXWORK-Authenticator-Faktoren. Der Scan liest keine Konten, keinen
  Faktorstatus der Anmeldung, keine Alix-ID und keine SMS-Tabelle mehr und stuft daraus nichts ein.
- **Vertrag.** Jede Zeile der ersten Sicht ist ein privilegiertes Konto ohne bestätigten Faktor. Die Zählung je Rolle muss mit
  `without_mfa` der zweiten Sicht übereinstimmen; fehlt eine Rolle, ist eine Zeile nicht einordenbar oder weichen die Zahlen ab,
  gilt der Bereich als unvollständig geprüft. Erkannte Fälle werden trotzdem gemeldet.
- **Kein automatisches Schließen.** Der Scan ändert und schließt keinen gespeicherten Befund, auch keinen früher selbst erzeugten,
  weil Kategorie, Ziel und Titel keine sichere Herkunft belegen. Schließen erfolgt nur von Hand im bestehenden Auditablauf.
- **Keine Entwarnung bei Teilbestand.** Alle Sichten und die Befundliste werden seitenweise mit fester Sortierung gelesen
  (Obergrenze 50.000 Zeilen je Quelle, darüber unvollständig). Lesefehler, erreichte Obergrenze, fehlgeschlagenes Anlegen oder ein
  fehlender Laufvermerk ergeben `ok: false`, `complete: false`, die betroffenen Bereiche und den Status 503; der Laufvermerk trägt
  „(unvollständig)“. Neue Befunde anderer Quellen werden trotzdem angelegt. Ist die Befundliste nicht lesbar, wird nichts angelegt
  (sonst Dubletten) und die Anzahl als nicht gespeichert ausgewiesen.

Offen (Datenbank, getrennte Korrektur, nicht ausgeführt): Die Sichten prüfen bisher nur das Vorhandensein einer Zeile in
`user_mfa_secrets`, nicht deren Bestätigung. Bis zur Korrektur der Sichten zeigen Scan und Security Center übereinstimmend
denselben, möglicherweise ungenauen Stand. Bereits bestehende, tatsächlich behobene Befunde müssen von Hand geschlossen werden.
Wirkung im Security Center nach Bereitstellung: „Jetzt scannen“ zeigt bei unvollständigem Lauf eine Fehlermeldung statt „Scan ok“.
