# ALIX Product Cloud – Phase 1: Plan zur Freigabe

Ziel: Die Webseiten zeigen Geräte auch dann vollständig, wenn AlixWork oder dessen Datenbank ausfällt. AlixWork bleibt alleiniger Master. In dieser Phase wird nichts an der produktiven Datenbank geändert, nichts bereitgestellt und nichts Kostenpflichtiges gebucht.

## 1. Befund (heute geprüft, nur lesend)

**Bestand in AlixWork**
- 376 Geräte (46 veröffentlicht, 330 Entwurf); aktiv: DE 15, COM 16, Dubai 33, USA 2, AT 0.
- 569 Kanalzeilen (davon 375 ALIX Commerce), 192 Sprachfassungen (de/en/es/ru/ar; je 29 „veraltet“), 3.092 Medien, 101 Dokumente, 8.734 Protokollzeilen.
- Kein einziger Zeitplan für den Product Hub; nur Sicherungs-Zeitpläne (Hetzner-Abgleich nachts).
- Signal-Warteschlange (Product Hub 2.0) existiert, läuft aber nur im Schattenmodus: Notstopp aktiv, DE/COM „gesperrt“.

**Wo die Bilder liegen (größtes Ausfallrisiko)**
| Ort | Anzahl | Risiko |
|---|---|---|
| cdn.shopify.com | 2.763 | fremd, nicht kontrolliert |
| Speicher der COM/DE-Webseite (öffentlich) | 248 | hängt an einem Zielprojekt |
| AlixWork privat, signierte Links | 74 | werden live über AlixWork durchgereicht |
| framerusercontent.com | 7 | fremd |

**Zielprojekte und ihr heutiges Verhalten bei Ausfall**
| Ziel | Projekt | Bezug heute | Bei AlixWork-Ausfall |
|---|---|---|---|
| alix-lasers.de + .com | „Alix Lasers Global“ (eigene Datenbank) | Abruf, 5-Min-Zwischenspeicher; dauerhafter Stand vorhanden, aber nur mit freigegebener Ausgangsbasis aktiv | ohne Basis: Live-Abhängigkeit (Aktivierungsstand dort nicht einsehbar) |
| alix-lasers.ae | „ALIX Lasers UAE“ | reiner Live-Abruf, kein Zwischenspeicher | **leere Geräteliste** |
| alix-beauty.com | „Alix Beauty New“ | lokale Kopie (eine Zeile) + Direktversand | Kopie bleibt, Bilder teils fremd |
| ALIX Commerce | „ALIX Commerce“ | liest Übergabe direkt aus AlixWork | Live-Abhängigkeit |
| alix-lasers.at | „Alix Austria Launch“ | Kanal inaktiv (Mandant gesperrt) | nicht im Umfang |
| alix-lasers.us | – | ausgeschlossen | nicht im Umfang |

**Schwächen der bestehenden Export-Schnittstelle (`product-hub-api`)**
1. Ein gemeinsamer Schlüssel für alle Webseiten; kein Entzug je Ziel möglich.
2. Bei freigegebenem Länderpreis werden `vk_min`/`vk_max` (interne Verkaufsgrenzen) mit ausgegeben. Das widerspricht „keine internen Preise“ und gehört nicht in die Product Cloud.
3. Antworten sind nicht versioniert und nicht prüfbar (kein Inhalts-Hash, keine Vollständigkeitsangabe außer im erweiterten Bundle).
4. Leere Antwort und „alle Geräte abgeschaltet“ sind für den Empfänger nicht unterscheidbar (UAE übernimmt leer).

**Wiederverwendbar**
- Veröffentlichungsentscheidung `_shared/ph-publication.ts`, Signatur/Versionierung/Wiederholstufen `_shared/ph-signal.ts`, Warteschlange `ph2_*` in `ph_sync_log`, Rückmeldung `ph-status-receipt`, Bundle-Vertrag 1.2/1.3 inkl. expliziter Offline-Liste, Sprach-Rückfall in `product-hub-api`, inhaltsadressierte Medienkopie `backup-external-media`, vorhandene Hetzner-Speicherzugänge, UptimeRobot-Überwachung.

## 2. Zielarchitektur

```text
AlixWork (Master)
  ph_products / translations / channels / media
        │  Änderung (Trigger, vorhanden) + 5-Min-Lauf + Nachtlauf
        ▼
  Snapshot-Erzeuger (neu, serverseitig)
   1. öffentliche Felder je Kanal+Sprache filtern (feste Positivliste)
   2. Prüfungen (Schema, Anzahl, Pflichtfelder, Bilder erreichbar)
   3. Medien inhaltsadressiert kopieren  media/<sha256>.<ext>
   4. Snapshot schreiben                 snapshots/<kanal>/<sprache>/<version>.json
   5. erst danach Zeiger umsetzen        current/<kanal>/<sprache>.json  (atomar)
        ▼
  Unabhängiger Speicher + CDN  (außerhalb von AlixWork und Supabase)
        ▼
  Zielprojekt (eigene Datenbank, eigene Medienadressen)
   Zeiger lesen → Version neuer? → Hash prüfen → Schutzregeln → in einer Transaktion übernehmen
   Seiten rendern ausschließlich aus der eigenen Datenbank
        ▼
  signierte Rückmeldung an AlixWork (Version, Stand, Abweichungen)
```

Grundsätze:
- **Keine Live-Abhängigkeit:** Kein Seitenaufruf einer Webseite ruft AlixWork oder dessen Datenbank auf.
- **Last-known-good:** Der Zeiger wechselt nur auf einen vollständig geschriebenen, geprüften Snapshot. Schlägt irgendetwas fehl, bleibt alles beim alten Stand.
- **Idempotent:** Version = Inhalts-Hash + fortlaufende Nummer; dieselbe Version doppelt anzuwenden ändert nichts, ältere Versionen werden abgelehnt.
- **Retry/Backoff:** vorhandene Stufen 2 s, 10 s, 30 s, 2 min, 10 min; danach holt der 5-Minuten-Abgleich nach, nachts Vollabgleich mit Hash-Vergleich aller Geräte und Medien.
- **Nur öffentliche Felder:** eine feste Positivliste je Kanal; ausgeschlossen sind interne Namen, Notizen, Verkaufsgrenzen, Einkaufs-/Händlerpreise, Preis-Historie, Bearbeiter, Kundendaten. Öffentlicher Preis nur, wenn das Land freigegeben ist; Beauty immer ohne Preis.
- **Kanal-/Sprachfilter:** je Kanal nur dessen Geräte; je Sprache nur freigegebene Fassungen, sonst deutscher Rückfall mit Kennzeichnung (heutige Regel).

## 3. Schutzregeln beim Übernehmen

| Fall | Verhalten |
|---|---|
| Speicher/Export nicht erreichbar, Zeitüberschreitung | nichts ändern, Warnung |
| Snapshot leer, Hash falsch, Schema ungültig | ablehnen, alter Stand bleibt |
| Gerät fehlt im Snapshot ohne Abschaltvermerk | Gerät bleibt unverändert (Fehlen ≠ Löschen) |
| Mehr als 20 % der Geräte oder mehr als 5 Geräte würden verschwinden | Übernahme anhalten, Super-Admin-Bestätigung nötig |
| Legitime Abschaltung | nur über expliziten, versionierten Abschaltvermerk je Gerät; Seite wird ausgeblendet, Daten nicht gelöscht |
| Sicherheitskritische Sperre (rechtliche Sperre, zurückgezogene Aussage) | eigener signierter Sperrvermerk mit Vorrang: wirkt sofort, auch wenn die Mengenschwelle greift, und wird zuerst zugestellt |
| Bild fehlt oder Kopie beschädigt | Gerät bleibt beim bisherigen Bild; Snapshot gilt für dieses Gerät als nicht übernommen |

URLs und SEO: Slugs, lokalisierte Slugs, Seitentitel und Beschreibungen kommen unverändert aus dem Master; ein geänderter Slug wird nur zusammen mit einer Weiterleitung vom alten Pfad übernommen. Ausgeblendete Geräte verschwinden aus der Sitemap, die Adresse bleibt reserviert. Bildadressen wechseln einmalig auf die eigene Medienadresse.

## 4. Vorgehen in Stufen (jede Stufe eigene Freigabe)

**Stufe 1 – Vertrag und Bestandsaufnahme (ohne Wirkung)**
- Positivliste der öffentlichen Felder je Kanal festlegen; Abweichungen zur heutigen Schnittstelle dokumentieren (u. a. `vk_min`/`vk_max`).
- Snapshot-Vertrag v1 schreiben: Aufbau, Version, Hash, Abschalt- und Sperrvermerke, Medienverzeichnis.
- Medieninventur: alle 3.092 Medien auf Erreichbarkeit, Größe, Typ prüfen (nur lesend).

**Stufe 2 – Shadow-Sync (kein Besucher sieht etwas)**
- Erzeuger baut Snapshots in einen getrennten Schattenbereich des Speichers; Zeiger der Webseiten bleiben unberührt.
- Jedes Zielprojekt liest den Schatten-Snapshot und vergleicht ihn mit dem, was es heute anzeigt – ohne zu übernehmen. Ergebnis: Abweichungsbericht je Kanal/Sprache/Gerät/Feld/Bild.
- Laufzeit mindestens 7 Tage mit 5-Minuten-Lauf und Nachtlauf; Ziel: keine ungeklärte Abweichung.

**Stufe 3 – Ausfalltests (im Schattenbereich bzw. Testumgebung)**
1. AlixWork-Datenbank nicht erreichbar (wie am 21.12.) 2. Schnittstelle liefert leer 3. halbe Antwort / Abbruch mitten im Schreiben 4. falscher Hash 5. Speicher nicht erreichbar 6. Bildquelle (Shopify) fällt aus 7. doppelte und veraltete Version 8. Massenabschaltung über der Schwelle 9. Sperrvermerk während einer Störung 10. Rückkehr auf die Vorversion.
Erwartung in jedem Fall: Webseite zeigt den letzten gültigen Stand, Warnung geht raus, nichts wird überschrieben.

**Stufe 4 – Umschaltung je Ziel** in der Reihenfolge UAE (höchstes Risiko) → DE → COM → Beauty → Commerce; jeweils erst ein Gerät, dann alle; alter Abruf bleibt als Rückfall 30 Tage bestehen.

**Stufe 5 – Aufräumen:** eigener Leseschlüssel je Ziel, alter gemeinsamer Schlüssel und Direktversand stilllegen.

## 5. Monitoring und Rollback
- Kennzahlen je Kanal: Alter des aktuellen Snapshots, Version Master vs. Ziel, abgelehnte Snapshots, offene Wiederholungen, fehlende Medien.
- Warnung per E-Mail/SMS über die vorhandene UptimeRobot-Anbindung: Snapshot älter als 30 Min, zwei abgelehnte Snapshots in Folge, Nachtlauf mit Abweichung.
- Anzeige im vorhandenen Bereich „Release Control“.
- Rollback: Zeiger auf eine der letzten 30 Versionen zurücksetzen (Super Admin, protokolliert); Zielprojekte übernehmen sie wie jede andere Version. Der bestehende Notstopp hält zusätzlich jede neue Verteilung an.

## 6. Technische Details

**AlixWork – neue Dateien (ab Stufe 2)**
- `supabase/functions/_shared/product-cloud/fields.ts` (Positivliste), `snapshot.ts` (Aufbau, Hash, Prüfungen), `guards.ts` (Schwellen, Abschalt-/Sperrvermerke), jeweils mit Tests.
- `supabase/functions/product-cloud-build/` (Erzeuger, nur mit `CRON_SECRET`), `product-cloud-media/` (Medienkopie nach dem Muster von `backup-external-media`), `product-cloud-status/` (Rückmeldungen, Muster `ph-status-receipt`).
- Oberfläche: Karte in `src/components/producthub/ReleaseDashboard`.

**AlixWork – unverändert weitergenutzt**
- `product-hub-api` bleibt bis Stufe 5 unverändert in Betrieb (Rückfall).
- **Keine neuen Tabellen:** Laufprotokoll in `ph_sync_log` (neue `operation`-Werte), Zeiger/Einstellungen in `ph_settings`, Snapshots als Dateien. Datenbankänderungen erst ab Stufe 2 und nur: zwei Zeitpläne (5 Min, nachts) und ein Index auf `ph_sync_log`.

**Zielprojekte (Aufträge an die jeweiligen Projekte, nicht aus AlixWork änderbar)**
- Global: vorhandene Tabellen `product_hub_snapshot_baselines`/`product_hub_published_snapshots` und `src/lib/product-hub-catalog.server.ts` auf Snapshot-Zeiger umstellen; eigener 5-Minuten-Lauf.
- UAE: `src/lib/product-hub.ts` hat keinen Speicher – eigene Tabelle und Lauf nötig.
- Beauty: `alixwork_cache` auf versionierte Übernahme umstellen.
- Commerce: Übergabe `alix_commerce_hub_feed_v1` als eigener Snapshot-Kanal.

**Zugangsdaten:** nur serverseitig als Geheimnisse; Schreibzugang zum Speicher nur in AlixWork, Zielprojekte lesen öffentlich und prüfen Hash und Signatur (eigener Signaturschlüssel je Kanal, vorhandenes Muster `PH_NOTIFY_SECRET_*`).

## 7. Offene Voraussetzungen (Ihre Entscheidung)
1. **Speicherort:** vorhandener Hetzner-Speicher mit eigenem, öffentlich lesbarem Bereich (kein neuer Vertrag, zusätzlicher Speicherverbrauch) – oder ein anderer Anbieter. Ob Hetzner dort öffentliche Auslieferung/CDN erlaubt, ist noch nicht geprüft.
2. **Medienadresse:** eigene Adresse wie `media.alix-lasers.com` (DNS-Eintrag nötig) oder Anbieteradresse.
3. **Bildrechte:** Dürfen die 2.763 Shopify-Bilder dauerhaft kopiert werden?
4. **Verkaufsgrenzen:** Bestätigung, dass `vk_min`/`vk_max` nie öffentlich sein sollen; betrifft auch die heutige Schnittstelle (separate Korrektur).
5. **Schwelle** für Massenabschaltungen (Vorschlag 20 % bzw. 5 Geräte).
6. **Zugriff auf Zielprojekte:** Ich kann sie nur lesen; Änderungen dort erfolgen als Auftragstexte, die Sie im jeweiligen Projekt ausführen.
7. **Stand bei Global:** ob dort bereits eine freigegebene Ausgangsbasis aktiv ist, muss im Projekt selbst geprüft werden.
8. Austria und USA bleiben außerhalb des Umfangs.

## 8. Freigabe
Mit Ihrer Freigabe beginne ich ausschließlich mit **Stufe 1** (Vertrag, Positivliste, Medieninventur als Dokumente und Tests, ohne Datenbankänderung und ohne Bereitstellung). Jede weitere Stufe lege ich einzeln vor.
