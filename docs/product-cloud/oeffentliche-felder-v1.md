# ALIX Product Cloud – Öffentliche Felder v1 (Stufe 1, 22.12.2026)

Status: Vorschlag zur Bestätigung. Nichts davon ist in Betrieb; `product-hub-api` ist unverändert.
Verbindliche Fassung im Code: `supabase/functions/_shared/product-cloud/fields.ts` (7 Prüfungen in `fields_test.ts`).

## Grundregel
Ein Snapshot enthält nur Felder, die auf einer Positivliste stehen. Neue Spalten in AlixWork erscheinen
dadurch nie von selbst auf einer Webseite. Zusätzlich prüft der Erzeuger jeden fertigen Snapshot auf
verbotene Schlüssel (alle Ebenen) und verwirft ihn bei einem Treffer.

## Kanäle und Sprachen
| Kanal | Ziel | Preis im Snapshot |
|---|---|---|
| `de` | alix-lasers.de | Land `de`, nur wenn freigegeben |
| `com` | alix-lasers.com | Land `de`, nur wenn freigegeben (wie heute) |
| `dubai` | alix-lasers.ae | Land `dubai`, nur wenn freigegeben |
| `beautyco` | alix-beauty.com | nie (Entscheid 14.12.2026) |
| `commerce` | ALIX Commerce | nie in v1 („Preis auf Anfrage“) – siehe offene Punkte |

Nicht im Umfang: `at` (Mandant gesperrt), `usa` (ausgeschlossen). Sprachen: de (Master), en, es, ru, ar.

## Positivlisten
**Gerät (`ph_products`):** alix_product_id, name, model, sku, slug, product_group, categories, applications,
short_description, long_description, features, smart_ki, tech_specs, wavelengths, power, fluence,
pulse_duration, frequency, spot_sizes, cooling, laser_class, intended_use, manufacturer, ce_status,
mdr_status, iso_status, standards, hero_image_url, seo_title, seo_description, sort_order, featured, updated_at.

**Sprachfassung (`ph_product_translations`):** name, short_description, long_description, marketing_text,
notices, seo_title, seo_description, highlights, benefits, applications, treatments, features, slug, alt_texts.
Nur Fassungen mit Status freigegeben/veröffentlicht (oder „veraltet“ mit früherer Freigabe); sonst deutscher
Rückfall mit Kennzeichnung – unveränderte heutige Regel.

**Medium (`ph_media`):** kind, media_type, title, alt_text, sort_order, is_primary – dazu vom Erzeuger:
Inhalts-Hash, Größe, Typ und die Adresse der eigenen Kopie. Die Quelladresse wird nicht weitergegeben.

**Dokument (`ph_documents`, nur Sichtbarkeit „website“):** title, doc_type, language, version – dazu Adresse.

**Preis (je Land, nur bei Freigabe und vorhandenem Betrag):** currency, vat_rate, uvp, special_price,
display_price, price_label. Ein Sonderpreis ersetzt die UVP.

## Nie im Snapshot
- Interne Preise: vk_min/vk_max (Verkaufsgrenzen), price_uvp und price_countries im Rohformat, Miet- und
  Anzahlungsregeln, Leistungsstaffeln, Lieferzeiten, Preis-Historie.
- Verwaltung: interne Namen, Notizen, Herkunftsangaben, Aliasse, Qualitätswert, Lebenszyklus, Bearbeiter,
  Speicherpfade, Verknüpfungen zu Artikel/PLM, Zustände der Gegenseite.
- Schalter anderer Kanäle (active_de/com/at/usa/dubai), Sperrvermerke im Klartext.
- Personen- und Kundendaten jeder Art.

## Abweichungen zur heutigen Schnittstelle `product-hub-api`
| Nr. | Heute | Product Cloud v1 |
|---|---|---|
| 1 | Bei freigegebenem Länderpreis enthält `prices.<land>` auch `vk_min` und `vk_max`; zusätzlich stehen `vk_min_*`/`vk_max_*`/`price_uvp` oben am Gerät. Betroffen heute: 2 veröffentlichte Geräte (de), 1 (dubai). | entfällt vollständig |
| 2 | Jede Antwort enthält die Schalter aller fünf Länder. | nur das Gerät des eigenen Kanals, keine Schalter |
| 3 | `status` wird mitgegeben. | ersetzt durch `online` im Snapshot-Eintrag |
| 4 | Bildadressen zeigen auf fremde Speicher bzw. werden live durchgereicht. | Adresse der eigenen, geprüften Kopie |
| 5 | Ein Schlüssel für alle Ziele, CORS offen. | Lesen ohne Schlüssel, aber Signatur und Hash je Kanal |

Punkt 1 ist seit 22.12.2026 in der laufenden Schnittstelle korrigiert (Freigabe des Nutzers): Verkaufsgrenzen
und Aktionsname werden nicht mehr ausgegeben.

## Offene Punkte
1. Entschieden 22.12.2026: Verkaufsgrenzen sind nie öffentlich.
2. Entschieden 22.12.2026: der Aktionsname (`promo_name`) ist nicht öffentlich.
3. ALIX Commerce: Preis bleibt in v1 aus; ein „fester öffentlicher Preis“ bräuchte eine eigene Regel.
4. Inhalte aus dem Content Hub (`ch_channel_state.payload`) sind noch nicht feldweise geprüft und deshalb
   in v1 nicht enthalten.

## Nachtrag 22.12.2026 – ALIX Commerce

- Preis: `price` = `{currency:"EUR", vat_rate, net_cents, gross_cents}` nur bei Preisfreigabe am Gerät und für DE, EUR, dokumentiertem Steuersatz, ohne aktive Aktion und eindeutigem Festpreis; sonst `null` („Preis auf Anfrage“). Verkaufsgrenzen und UVP erscheinen nie.
- `commerce_hub_id`: bisherige Gerätenummer, ausschließlich im Kanal `commerce` (Geräteadresse und Warenkorb des Shops).
