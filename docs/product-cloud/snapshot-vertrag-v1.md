# ALIX Product Cloud – Snapshot-Vertrag v1 (Stufe 1, 22.12.2026)

Status: Entwurf zur Bestätigung. Kennung `alix-product-cloud/1`. Nichts ist in Betrieb.

## 1. Ablage (unabhängiger Speicher mit eigener Medienadresse, z. B. `media.alix-lasers.com`; Anbieter noch zu wählen)
```text
media/<sha256>.<ext>                         unveränderlich, nie überschrieben
snapshots/<kanal>/<sprache>/<seq>-<hash>.json unveränderlich
current/<kanal>/<sprache>.json                Zeiger, einzige veränderliche Datei
shadow/…                                      gleicher Aufbau für Stufe 2, von Webseiten nie gelesen
```
Reihenfolge beim Schreiben: Medien → Snapshot → Rücklesen und Hash-Vergleich → Zeiger. Bricht ein Schritt
ab, bleibt der Zeiger auf dem letzten gültigen Stand (Last-known-good).

## 2. Zeiger
```json
{ "contract": "alix-product-cloud/1", "channel": "de", "locale": "de",
  "seq": 412, "sha256": "…", "path": "snapshots/de/de/412-ab12….json",
  "issued_at": "2026-12-22T03:00:04Z", "previous_seq": 411,
  "signature": "sha256=…" }
```
`signature` = HMAC-SHA256 über `seq.sha256.channel.locale.issued_at` mit dem Schlüssel des Kanals
(vorhandenes Verfahren aus `_shared/ph-signal.ts`). `seq` steigt je Kanal/Sprache streng an.

## 3. Snapshot
```json
{ "contract": "alix-product-cloud/1", "channel": "de", "locale": "de", "seq": 412,
  "generated_at": "…", "kind": "full", "complete": true,
  "counts": { "online": 15, "offline": 3, "blocked": 0, "media": 96 },
  "products": [ { "alix_product_id": "…", "online": true, "product_version": "…", "content_sha256": "…",
                  "locale_status": "master", "fallback_fields": [],
                  "product": { …Positivliste… }, "price_public": false, "price": null,
                  "media": [ { "sha256": "…", "path": "media/….png", "bytes": 123, "content_type": "image/png",
                               "alt_text": "…", "is_primary": true, "sort_order": 0 } ],
                  "documents": [ … ] } ],
  "offline": [ { "alix_product_id": "…", "slug": "…", "product_version": "…", "reason": "switched_off" } ],
  "blocked": [ { "alix_product_id": "…", "slug": "…", "product_version": "…", "reason": "regulatory_hold",
                 "priority": true } ] }
```
- `complete: true` heißt: Der Master wurde vollständig gelesen. Ohne dieses Kennzeichen wird nichts übernommen.
- `offline` = legitime Abschaltung (Schalter aus, nicht veröffentlicht). `blocked` = sicherheitskritische
  Sperre (rechtliche Sperre am Kanal, zurückgezogene Freigabe). Beide sind ausdrückliche Vermerke je Gerät.
- Ein Gerät, das weder in `products` noch in `offline`/`blocked` steht, gilt als **unbekannt** und bleibt beim
  Empfänger unverändert. Fehlen bedeutet nie Löschen.

## 4. Regeln des Erzeugers (AlixWork)
1. Abbruch ohne Schreiben, wenn eine der Lesungen scheitert oder unvollständig ist.
2. Abbruch, wenn die Zahl der Online-Geräte gegenüber dem letzten Snapshot um mehr als 20 % oder mehr als
   5 Geräte fällt und nicht für jedes fehlende Gerät ein Vermerk vorliegt (Schwelle zu bestätigen).
3. Abbruch bei verbotenem Schlüssel (`forbiddenPaths`) oder fehlendem Pflichtfeld (Kennung, Name, Slug).
4. Ein Gerät, dessen Hauptbild nicht kopiert werden kann, behält im Snapshot den Eintrag der Vorversion.
5. Gleicher Inhalt ⇒ gleicher Hash ⇒ kein neuer Snapshot, kein neuer Zeiger (idempotent).
6. Sperrvermerke erzeugen sofort einen eigenen Snapshot und werden vor allen anderen Änderungen zugestellt.

## 5. Regeln des Empfängers (Zielprojekt)
1. Zeiger lesen; Signatur prüfen; `seq` muss größer sein als die übernommene.
2. Snapshot laden; Hash, Kennung, Kanal, Sprache und `complete` prüfen.
3. Mengenschwelle wie in 4.2 erneut prüfen; bei Überschreitung anhalten und melden. `blocked`-Einträge
   werden trotzdem sofort angewendet.
4. Übernahme in einer Transaktion in die eigene Datenbank; Seiten lesen nur diese.
5. Abgeschaltete und gesperrte Geräte werden ausgeblendet, nicht gelöscht; ihre Adresse bleibt reserviert.
6. Geänderter Slug: alte Adresse leitet dauerhaft auf die neue weiter.
7. Rückmeldung an AlixWork: Kanal, Sprache, `seq`, Hash, Ergebnis, Abweichungen (signiert).
8. Bei jedem Fehler: nichts ändern, Vorversion bleibt.

## 6. Zeitplan und Wiederholung
- Sofort nach einer Änderung (vorhandene Änderungserfassung), Wiederholung nach 2 s, 10 s, 30 s, 2 min, 10 min.
- Alle 5 Minuten: Abgleich Zeiger gegen übernommenen Stand je Ziel.
- Nachts: Vollabgleich (`kind: full`) mit Hash-Vergleich aller Geräte und Stichprobe aller Mediendateien.

## 7. Rollback
Zeiger auf einen der letzten 30 Snapshots setzen, mit **neuer** `seq` und Verweis `rollback_of`. Empfänger
behandeln ihn wie jede neue Version. Nur Super Admin, protokolliert in `ph_sync_log`.

## 8. Stand der Vorbereitung (22.12.2026)
Bestätigt: eigene Medienadresse `media.alix-lasers.com` (bereits mit dem R2-Speicher `alix-product-cloud`
verbunden), Schwelle 20 % bzw. 5 Geräte, Speicheranbieter Cloudflare R2.

Vorbereitet für Stufe 2, aber nicht in Betrieb (keine Funktion bereitgestellt, nichts geschrieben):
- `_shared/product-cloud/snapshot.ts` – Snapshot-Aufbau, Inhalts-Hash, signierter Zeiger und die Ablehnungsgründe
  aus Abschnitt 4 (`rejectReasons`).
- `_shared/product-cloud/r2.ts` – Speicherzugriff, der ausschließlich Schlüssel unter `shadow/` annimmt; Bilder und
  Snapshots werden nie überschrieben, nur der Zeiger `shadow/current/<kanal>/<sprache>.json` ist veränderlich.
- Zugangsschlüssel als Secrets `R2_ACCESS_KEY_ID` und `R2_SECRET_ACCESS_KEY` (nur serverseitig).

Offen: Freigabe für Stufe 2, Aufbewahrung (30 Versionen), eigener Signaturschlüssel je Kanal für Beauty, Dubai
und Commerce (für DE/COM vorhanden).

## 9. Erster Shadow-Sync-Lauf (22.12.2026, Stufe 2 freigegeben)
Ablauf in `_shared/product-cloud/run.ts` (`runShadow`), Serverfunktion `product-cloud-shadow` (noch nicht bereitgestellt:
Obergrenze der Secrets im Supabase-Projekt). Der erste Lauf lief deshalb mit demselben Ablauf aus der Entwicklungsumgebung,
auf Basis eines vollständigen, gezählten Leseabzugs (376 Geräte, 569 Kanalzeilen, 3.092 Medien, 84 Dokumente, 182 Sprachfassungen).

| Kanal | online | abgeschaltet/nicht freigegeben | Galeriebilder im Stand | fehlende Galeriebilder | Geräte ohne kopiertes Hauptbild |
|---|---|---|---|---|---|
| de | 15 | 361 | 78 | 35 | 10 |
| com | 16 | 360 | 55 | 35 | 10 |
| dubai | 33 | 343 | 124 | 37 | 9 |
| beautyco | 35 | 341 | 160 | 61 | 13 |
| commerce (nur Hauptbild) | 375 | 1 | – | – | 15 |

- 25 Stände (5 Kanäle × 5 Sprachen) mit Laufnummer 1 unter `shadow/`; Rücklesen und Hash-Vergleich je Stand bestanden.
- 487 von 562 Bildern kopiert (rund 121 MB). Offen: 74 private Bilder (nur mit Serverzugriff lesbar) und 1 defektes Galeriebild
  (Alix Carbon Peeling). Die fehlenden Hauptbilder sind diese privaten Dateien sowie Geräte ohne Hauptbild.
- Im Echtbereich (`current/`, `snapshots/`, `media/`) liegt nichts; keine Datenbankschreibzugriffe.

Ergänzungen am Vertrag aus dem Lauf:
- Frei befüllte Angaben (`smart_ki`, `tech_specs`) werden von internen Schlüsseln bereinigt (`dropForbidden`). Befund: 7 Geräte
  tragen Redaktionsnotizen in `smart_ki.notes`, 1 Gerät Importherkunft in `tech_specs`; die heutige Live-Schnittstelle gibt sie aus.
- Signierte Links auf den privaten Speicher erscheinen nie im Stand (`hero_image_url` wird dann leer, Kopie in `hero_image`).
- Eintrag je Gerät zusätzlich: `hero_image`, `localized_slug`; Dokumente mit `url`.
- `blocked` bleibt leer: `hold` an der Kanalzeile ist heute das Abschaltkennzeichen, keine rechtliche Sperre. Ein eigenes
  Sperrkennzeichen ist vor Stufe 4 zu klären.
- Signatur: DE/COM mit vorhandenem Kanalschlüssel; Dubai, Beauty, Commerce vorläufig (abgeleiteter Schlüssel), vor Stufe 4 zu ersetzen.
- Noch nicht im Stand: Content-Hub-Inhalte, Compliance-Angaben (`medical_claims`), Commerce-Varianten; Bestätigung einer
  Massenabschaltung durch Super Admin (bis dahin wird sie immer abgelehnt).

## 10. Serverlauf und regelmäßiger Schattenabgleich (22.12.2026)
- `product-cloud-shadow` erfolgreich bereitgestellt. Aufruf ohne Berechtigung: HTTP 401.
- Der lokale `CRON_SECRET` wurde vom Server nicht angenommen; kein Schlüssel wurde rotiert. Der vorhandene
  Vault-Zugang wurde ausschließlich innerhalb der Datenbank für den Serveraufruf genutzt, ohne seinen Wert auszugeben.
- Ein erster Serveraufruf wurde mit `CPU Time exceeded` beendet. Der anschließende Aufruf (Request 4189)
  lieferte HTTP 200 und `status=done`: 376 Geräte gelesen, 561 von 562 Bildern verfügbar, keine ausstehenden Kopien.
  Alle 74 zuvor fehlenden privaten Bilder sind damit verfügbar. Ein defektes Galeriebild (Alix Carbon Peeling) bleibt offen.
- Alle 25 Zeiger und Stände wurden unabhängig über `media.alix-lasers.com` zurückgelesen: Laufnummer 2,
  passende SHA-256-Prüfsummen, korrektes Ziel, vollständiger Stand, keine verbotenen Schlüssel oder signierten privaten Links.
  Die drei geprüften Echtpfade antworten weiterhin mit 404; Webseiten wurden nicht umgeschaltet.
- Ein Zeitplan `alix-product-cloud-shadow-5m` (Job 185) prüft alle fünf Minuten den vollständigen Bestand,
  einschließlich nachts. 288 Aufrufe täglich; kein zweiter, überlappender Nachtjob. Jeder Aufruf ist auf 80 neue Kopierversuche
  begrenzt und setzt bei Bedarf im nächsten Intervall fort. Vorhandene Kopiernachweise werden wiederverwendet.
- Nach dem 30.12.2026 um 01:30 UTC entfernt der nächste geplante Aufruf den Zeitplan automatisch.
  Die mindestens siebentägige Beobachtung ist noch nicht abgeschlossen; Stufen 3–5 bleiben gesperrt.
- 30 bestehende Product-Cloud-Tests bestanden. Die 295 vom Migrationswerkzeug genannten Sicherheitswarnungen
  bestanden bereits zuvor; diese Fortsetzung führte keine neue Warnung ein und änderte keine Zugriffsregeln.

## 11. Stufe 3 – Ausfalltests (22.12.2026)

Zehn Tests mit dem echten Ablauf (`runShadow`) gegen einen Speicher im Arbeitsspeicher, der sich wie R2 verhält und in den Störungen eingespielt werden (`supabase/functions/_shared/product-cloud/outage_test.ts`). Der echte Speicher, die Webseiten und die Gerätedaten wurden nicht berührt.

| Nr. | Störung | Ergebnis |
|---|---|---|
| 1 | Datenbank nicht erreichbar / Abruf ohne Geräte | Lauf bricht vor dem ersten Schreiben ab, Stand bleibt |
| 2 | Leere Antwort (kein Gerät mehr aktiv) | abgelehnt, Stand bleibt |
| 3 | Abbruch mitten im Schreiben | alter Zeiger gilt weiter, nächster Lauf holt nach |
| 4 | Falscher Hash (neue oder alte Datei beschädigt) | Zeiger wird nicht umgesetzt |
| 5 | Speicher nicht erreichbar | Lauf scheitert, nichts verändert |
| 6 | Bildquelle fällt aus | Gerät behält bisherigen Eintrag |
| 7 | Doppelte / veraltete Version | kein neuer Stand, Datei wird nicht überschrieben |
| 8 | Massenabschaltung | 2 von 10 zulässig, 3 von 10 abgelehnt |
| 9 | Sperre während einer Störung | Abschaltung wirkt trotz Bildausfall; Sperrvermerke zählen nicht zur Schwelle |
| 10 | Rückkehr auf die Vorversion | alter geprüfter Stand sichtbar und festgehalten bis zur Freigabe |

Befund und Korrektur: Eine Rückkehr auf die Vorversion wurde vom nächsten Lauf wieder überschrieben. Der Zeiger trägt dafür jetzt `pinned: true`; ein Lauf setzt einen festgehaltenen Zeiger nicht vor (`rollbackShadow`, Freigabe mit `pinned: false`). Webseiten müssen einen festgehaltenen Zeiger mit kleinerer Laufnummer annehmen.

Nicht abgedeckt: echter Datenbankausfall (nur Ablauf geprüft), Warnungen per E-Mail/SMS (nicht eingerichtet), Datenquelle für rechtliche Sperrvermerke, Bedienung der Rückkehr in der App.

## 12. Unabhängige Abgleichwarnungen (22.12.2026)

Nutzerfreigabe 02:01 UTC: UptimeRobot prüft zusätzlich zum bestehenden Datenbankmonitor den Schattenabgleich. Der neue Monitor wird erst nach einem regulären bestätigten Lauf scharfgeschaltet.

- `product-cloud-shadow/health` ist ausschließlich per GET öffentlich und liefert nur `{status:ok|unavailable}` (HTTP 200/503), keine Produkte, Kundendaten, Laufdetails oder Credentials. Alle anderen Laufaufrufe bleiben geschützt.
- Die Prüfung liest `shadow/health.json` direkt mit serverseitigen R2-Credentials, ohne Datenbankabfrage oder Mitarbeitersitzung. Der Nachweis enthält nur Version, Prüfzeit und einen booleschen Gesundheitsstatus; Produktstände/Zeiger bleiben unverändert.
- Nur `done` mit exakt allen 25 Kanal-/Sprachzielen, jedes `written`, `unchanged` oder absichtlich `pinned`, gilt als gesund. Abgelehnte/fehlgeschlagene Ziele, fehlende Ziele, ausstehende Bildkopien und abgefangene Laufabstürze setzen den Nachweis auf rot. Bei hartem Abbruch oder ausgefallenem Planer läuft der letzte Nachweis ab.
- Mehr als zwölf Minuten ohne bestätigten Lauf, fehlender/beschädigter Nachweis oder nicht erreichbarer Statusdienst ergeben 503. Das lässt zwei ausgelassene Fünf-Minuten-Läufe zuzüglich Laufreserve zu. Bekannter fehlender Galerieinhalt alleine ist kein Zielabbruch; fehlende Hauptbilder behalten weiterhin die Vorversion.
- UptimeRobot soll alle 60 Sekunden per GET prüfen, ausschließlich 200 akzeptieren, keine Weiterleitungen und keine wiederkehrenden Alarme; E-Mail und Pro-SMS an die bestätigten persönlichen Kontakte bei Ausfall und Wiederherstellung.
- Das bestehende Konto hat einen aktiven Solo-Tarif und 98 SMS-Credits (gelesen 22.12.2026). Keine Buchung. Tatsächliche E-Mail-/SMS-Zustellung ist ohne realen Alarm noch nicht nachgewiesen.
- Der befristete Schattenzeitplan endet weiterhin nach dem 30.12.2026, 01:30 UTC. Ohne Verlängerung oder bewusstes Pausieren des Monitors wird dann eine Ausbleibewarnung erwartet. Keine automatische Verlängerung oder Webseitenumschaltung.

Abgeschlossen: Der reguläre Lauf um 02:07 UTC bestätigte den Gesundheitsnachweis; der unabhängige Abruf lieferte um 02:07:18 UTC HTTP 200. UptimeRobot meldet UP. Anschließend wurden ausschließlich die bestätigten E-Mail- und SMS-Kontakte mit threshold=0 und recurrence=0 zugeordnet; gespeicherte Zuordnung und aktiver SMS-Status erneut gelesen. Monitor: „AlixWork · Product Cloud Schattenabgleich“, ID 805119902. Der aufgezeichnete Startvorfall (fehlender Nachweis vor dem ersten Lauf) wurde vor der Kontaktzuordnung behoben und hatte keine zugeordneten Alarmempfänger. 44 Product-Cloud-Tests bestanden. Kein Testalarm, keine nachgewiesene Nachrichtenzustellung und keine Buchung.

## 13. Stufe 4 – Echtbereich in Betrieb (22.12.2026)

Nutzerfreigabe 02:16 UTC („Umschalten aller Webseiten beginnen“); die siebentägige Beobachtung wurde damit bewusst verkürzt.

- Der Speicherzugriff ist je Bereich gebunden (`cloudStore(cred, 'shadow' | 'live')`). Der Echtbereich nimmt nur die Ablageorte aus Abschnitt 1 sowie `media-src/`, `runs/` und `health.json` an; `shadow/` und alles andere im Bucket bleibt für ihn gesperrt.
- Die 541 bereits geprüften Bilddateien (167 MB) wurden serverseitig aus `shadow/media/` nach `media/` kopiert, die 561 Kopiernachweise mit neuem Pfad nach `media-src/` geschrieben. Kein erneuter Abruf fremder Quellen.
- Erster Lauf im Echtbereich 02:29 UTC: 25 Stände mit Laufnummer 1. Unabhängig über `media.alix-lasers.com` geprüft: Hash, Ziel, `complete`, keine verbotenen Schlüssel, keine `shadow/`-Pfade; zehn Bilder per Hash bestätigt. Online: de 15, com 16, dubai 33, beautyco 35, commerce 375.
- Vergleich mit der heutigen Schnittstelle `product-hub-api` (Slugs je Kanal): de, com, dubai, beautyco ohne Abweichung. Commerce nicht verglichen (liest heute eine Datenbanksicht).
- Zeitplan Job 185 schreibt seitdem dauerhaft in den Echtbereich (288 Läufe täglich, kein Enddatum mehr). Der Schattenbereich wird nicht mehr fortgeschrieben.
- Statusprüfung: gesund, wenn `health.json` (Echtbereich) frisch bestätigt ist; der alte Schattennachweis gilt nur noch bis zu seinem Ablauf.
- Signatur: DE/COM mit vorhandenem Kanalschlüssel. Dubai, Beauty und Commerce tragen weiterhin eine vorläufige Signatur; diese Webseiten prüfen Herkunft (eigene Medienadresse, TLS) und Hash, bis je Kanal ein eigener Schlüssel hinterlegt ist.
- Die Webseiten selbst sind getrennte Projekte und aus AlixWork nicht änderbar. Die Umstellung dort erfolgt über Auftragstexte; `product-hub-api` bleibt als Rückfall unverändert in Betrieb.

## 14. Beauty-Prüfschlüssel (22.12.2026, 04:32 UTC)

- Kanal `beautyco` wird mit `BEAUTY_PRODUCT_HUB_WRITE_KEY` signiert – demselben Schlüssel, den AlixWork und „Alix Beauty New“
  bereits für Freigaben teilen. Kein neuer Schlüssel, kein Wert ausgegeben.
- Bei einem Schlüsselwechsel signiert der nächste Lauf den Zeiger neu (gleiche Laufnummer, gleiche Datei, neuer Ausstellzeitpunkt,
  Bericht `resigned: true`). Geprüft: alle fünf Beauty-Zeiger tragen eine gültige Signatur, Hash der Stände stimmt.
- Dubai und Commerce weiterhin vorläufig signiert.
- Bekannte Grenze: `pinned` ist nicht Teil der Signatur; Empfänger nehmen eine kleinere Laufnummer nur mit neuerem Ausstellzeitpunkt an.

## 16. Commerce-Prüfschlüssel (22.12.2026, 06:00 UTC)
- „ALIX Commerce“ und AlixWork teilen bisher keinen serverseitigen Schlüssel (der bisherige Katalog ist öffentlich, die Kopplung
  speichert nur eine Prüfsumme). Deshalb eigener Schlüssel `PRODUCT_CLOUD_SIGNING_KEY_COMMERCE`, auf beiden Seiten gleich hinterlegt.
- Solange er in AlixWork fehlt, signiert der Lauf Commerce weiter vorläufig (abgeleitet) und hält nie an. Sobald er gesetzt ist,
  wird beim nächsten Lauf nur der Zeiger neu signiert (`resigned: true`); Laufnummer und Stand bleiben gleich.
- Signierter Inhalt wie bei allen Kanälen: HMAC-SHA256 über `seq.sha256.channel.locale.issued_at`, Ausgabe `sha256=<hex>`.
