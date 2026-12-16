# Veröffentlichen ist die Freigabe

## Regel

Ein Super Admin erteilt die redaktionelle Freigabe durch „Veröffentlichen“. Der Klick speichert den Master-Status veröffentlicht, aktiviert die ausgewählte Webseite und hebt die Zurückhaltung dieses Kanals auf. Keine zusätzliche redaktionelle Bestätigung. Sicherheitsprüfungen und Empfangsbestätigungen bleiben getrennt erhalten. Keine Bestandsgeräte wurden für diese Änderung veröffentlicht.

## Geprüfte Wege (Quellcode gelesen)

| Weg | Befund und Änderung |
| --- | --- |
| Geräteeditor, Hauptaktion | Vorher zweite Bestätigung und gesonderter Masterstatus. Jetzt derselbe Ein-Klick-Ablauf wie pro Webseite. |
| Geräteeditor, Veröffentlichen pro Webseite | Jetzt Masterstatus, Aktivierung und Kanalveröffentlichung gemeinsam. Speichern löst dabei keinen doppelten Versand aus. Separate Aktion „Freigeben“ entfällt. Zurückhalten bleibt eine Abschaltentscheidung. |
| Geräteliste, Webseitenaktivierung (`Geraete`, `siteToggle`) | Gemeinsamer Freigabeadapter setzt bereits veröffentlicht und hebt Hold auf. Zusätzliche Bestätigung beim Aktivieren entfällt; Abschaltbestätigung bleibt. Unsichere Versand-/Reaktivierungssperren unverändert. |
| Einzelfreigabe mit Webseitenwahl (`WebReleaseButton`, `webRelease`) | Webseitenwahl bleibt notwendig; abschließende Aktion heißt „Veröffentlichen“, keine weitere Zustimmung danach. Adapter setzt bereits Master- und Kanalstatus. |
| Sammelfreigabe (`BulkPublishButton`, `bulkPublish`) | Vorbereitete Auswahl bleibt zum Schutz vor ungewollten Sammelaktionen; abschließende Aktion heißt „Alle veröffentlichen“. Master-/Kanalstatus werden bereits gesetzt. Lokale Freigabe und gescheiterte Empfangsbestätigung sind nun getrennt benannt. Commerce wird explizit aus Webseitenaktionen ausgeschlossen. |
| Domainsteuerung (`Webseiten`, `domainControl`) | Nutzt dieselbe Einzelfreigabe. Zusätzliche Bestätigung nur für einzelne Aktivierung entfernt. Domainweite Sammelaktionen und Abschaltung behalten ihre Umfangsbestätigung. |
| Automatischer Abgleich nach Speichern (`autoSync`, `doSave`) | Keine neue redaktionelle Freigabestufe; vorhandene ausgewählte Kanäle erhalten aktualisierte Inhalte. Für ausdrückliches Veröffentlichen unterdrückt, damit nur einmal gesendet wird. |
| Geschützter Sender (`globalRelease`, `ph-global-publish-device/index`, `beauty-release`, `ae`) | Keine eigene Laser-/Haarentfernungsregel. Rollen-, Konten-, Mandanten-, Identitäts-, Versions- und Reservierungsprüfungen bleiben. Beauty prüft veröffentlichte Master-/Kanalstände, die der Klick nun selbst setzt. |
| Beauty-Reservierungsfunktionen (`ph_beauty_claim_release`, `ph_beauty_finish_release`) | SQL-Definitionen in bestehenden Migrationen gelesen, keine neue Live-Datenbankprüfung. Keine Laser-/Compliance-Redaktionsprüfung; Version, Berechtigung, Kanalzustand, Reservierung und Empfangsabschluss geschützt. Unverändert. |
| Product-Hub-API (`product-hub-api/index`) | Öffentliche Ausgabe verlangt veröffentlicht und kanalaktiv. Compliance steuert medizinische Angaben, nicht allgemeine Gerätefreigabe. Keine neuen öffentlichen Daten oder Preise. Unverändert. |
| Product Hub 2.0 Test-/Betriebssteuerung (`ProductionControl`, `_shared/ph-publication`) | Separater kontrollierter Signalbetrieb mit Betriebsfreigaben und technischen Pflichtdaten. Nicht die redaktionelle Produktionsfreigabe dieses Editors. Notstopp, Betriebsmodi und Testregeln nicht verändert. |
| ALIX Commerce | Eigener Shop-Schalter, keine Webseite. Von den geprüften Veröffentlichungsadaptern ausgeschlossen; Schalter und Preise unverändert. |

## Externe Beauty-Webseite

Read-only-Snapshot des Projekts „Alix Beauty New“, Commit `9a4fd512`:

- `src/lib/product-hub-release.ts`, `prepareRelease`: keine `DEVICE_NOT_ALLOWED`-Gruppenprüfung mehr; technische Inhalts-/Identitäts-/Versionsprüfung vorhanden.
- `src/lib/alixwork-eligibility.ts`, `isBeautyDeviceEligible`: Laser-/Haarentfernungs-/Namensfilter weiterhin vorhanden.
- `src/lib/alixwork-products.functions.ts`: dieser Filter wird bei Listen, Detailabruf und Abgleich verwendet.

Diese verbleibenden Webseitenfilter können aus AlixWork nicht geändert werden. Der Snapshot belegt nicht den tatsächlich veröffentlichten Webseitenstand. Keine externe Annahme oder erfolgreiche Cellnova-Veröffentlichung behauptet.

## Prüfung

Regressionen prüfen beide Editoraktionen mit synthetischen Daten, Entwurf und Zurückhaltung, nur einen Versand, keine zweite Bestätigung, fehlende Super-Admin-Berechtigung und getrennte Empfangsablehnung. Bestehende Einzel-/Sammel-/Domainadaptertests laufen zusätzlich.

Die laufende Vorschau leitet ohne Sitzung zur Anmeldung weiter. Eine echte Mitarbeiter-Sitzung kann für das extern verwaltete Supabase nicht bereitgestellt werden. Kein echtes Gerät freigegeben, keine App veröffentlicht.