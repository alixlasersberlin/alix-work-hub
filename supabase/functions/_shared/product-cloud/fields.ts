// ALIX Product Cloud – Vertrag v1: feste Positivliste öffentlicher Felder (pure, no I/O).
// Stufe 1: von keiner bereitgestellten Funktion importiert; product-hub-api bleibt unverändert.
export const SNAPSHOT_CONTRACT = 'alix-product-cloud/1';

/** Kanäle im Umfang; AT (Mandant gesperrt) und USA (ausgeschlossen) erhalten keinen Snapshot. */
export const CLOUD_CHANNELS = ['de', 'com', 'dubai', 'beautyco', 'commerce'] as const;
export type CloudChannel = typeof CLOUD_CHANNELS[number];
export const CLOUD_LOCALES = ['de', 'en', 'es', 'ru', 'ar'] as const;

/** Stammfelder aus ph_products, die ein Snapshot enthalten darf. Alles andere wird verworfen. */
export const PRODUCT_FIELDS = [
  'alix_product_id', 'name', 'model', 'sku', 'slug', 'product_group', 'categories', 'applications',
  'short_description', 'long_description', 'features', 'smart_ki', 'tech_specs', 'wavelengths', 'power',
  'fluence', 'pulse_duration', 'frequency', 'spot_sizes', 'cooling', 'laser_class', 'intended_use',
  'manufacturer', 'ce_status', 'mdr_status', 'iso_status', 'standards', 'hero_image_url',
  'seo_title', 'seo_description', 'sort_order', 'featured', 'updated_at',
] as const;

/** Sprachfelder aus ph_product_translations (nur freigegebene Fassungen, sonst deutscher Rückfall). */
export const TRANSLATION_FIELDS = [
  'name', 'short_description', 'long_description', 'marketing_text', 'notices', 'seo_title', 'seo_description',
  'highlights', 'benefits', 'applications', 'treatments', 'features', 'slug', 'alt_texts',
] as const;

export const MEDIA_FIELDS = ['kind', 'media_type', 'title', 'alt_text', 'sort_order', 'is_primary'] as const;
export const DOCUMENT_FIELDS = ['title', 'doc_type', 'language', 'version'] as const;

/** Öffentliche Preisangaben je Land; interne Verkaufsgrenzen gehören nie dazu. */
export const PRICE_FIELDS = ['currency', 'vat_rate', 'uvp', 'special_price', 'display_price', 'price_label'] as const;

/**
 * Schlüssel, die in keinem Snapshot vorkommen dürfen – auf keiner Ebene.
 * Der Erzeuger prüft jeden fertigen Snapshot damit, bevor der Zeiger umgesetzt wird.
 */
export const FORBIDDEN_KEYS = new Set([
  // interne Preise und Verkaufsgrenzen
  'promo_name', 'promo_active', 'vk_min', 'vk_max', 'vk_min_mode', 'vk_min_value', 'vk_max_mode', 'vk_max_value', 'price_countries',
  'price_uvp', 'purchase_price', 'dealer_price', 'ek', 'margin', 'input_mode',
  // interne Verwaltung
  'id', 'product_id', 'internal_name', 'notes', 'source_name', 'source_product_id', 'source_ref', 'aliases',
  'source_project', 'protected', 'manual_override', 'quality_score', 'lifecycle_status', 'plm_device_id', 'catalog_item_id',
  'created_by', 'updated_by', 'translated_by', 'reviewed_by', 'approved_by', 'source_hash', 'storage_path',
  'remote_snapshot', 'remote_id', 'config_required', 'manufacturer_sku', 'production_site',
  // Schalter anderer Kanäle
  'active_de', 'active_com', 'active_at', 'active_usa', 'active_dubai', 'hold', 'publish_state',
  // Personen- und Kundendaten
  'customer_id', 'customer_name', 'customer_email', 'email', 'phone', 'user_id',
]);

/** Kanal → Länderschlüssel in price_countries. Kanäle ohne Eintrag zeigen nie einen Preis. */
const PRICE_COUNTRY: Partial<Record<CloudChannel, string>> = { de: 'de', com: 'de', dubai: 'dubai' };

type Row = Record<string, unknown>;
const pick = (row: Row, fields: readonly string[]) =>
  Object.fromEntries(fields.filter((f) => row[f] !== undefined).map((f) => [f, row[f]]));

export type PublicPrice = {
  currency: string | null; vat_rate: number;
  uvp: { net: number; gross: number } | null; special_price: { net: number; gross: number } | null;
  display_price: { net: number; gross: number } | null; price_label: 'UVP' | 'Sonderpreis';
};

/** Preis nur, wenn das Land des Kanals ausdrücklich freigegeben ist und ein Betrag vorliegt; sonst null. */
export function publicPrice(priceCountries: unknown, channel: CloudChannel): PublicPrice | null {
  const country = PRICE_COUNTRY[channel];
  if (!country || !priceCountries || typeof priceCountries !== 'object') return null;
  const p = (priceCountries as Record<string, Row>)[country];
  if (!p || p.public !== true) return null;
  const vat = Number(p.vat_rate || 0), factor = 1 + vat / 100;
  const amount = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return p.input_mode === 'gross' ? { gross: n, net: +(n / factor).toFixed(2) } : { net: n, gross: +(n * factor).toFixed(2) };
  };
  const special = typeof p.special_price === 'number' ? amount(p.special_price) : null;
  const uvp = special ? null : amount(p.uvp);
  if (!special && !uvp) return null;
  return {
    currency: typeof p.currency === 'string' ? p.currency : null, vat_rate: vat, uvp, special_price: special,
    display_price: special ?? uvp, price_label: special ? 'Sonderpreis' : 'UVP',
  };
}

export type CommercePrice = { currency: 'EUR'; vat_rate: number; net_cents: number; gross_cents: number };

/**
 * ALIX Commerce (Entscheidung 22.12.2026): fester öffentlicher DE-Preis wie im bisherigen Katalog – nur bei
 * Preisfreigabe am Gerät und für DE, EUR, dokumentiertem Steuersatz, ohne aktive Aktion und eindeutigem Festpreis
 * (Untergrenze = Obergrenze, beide fest, > 0). Sonst null = „Preis auf Anfrage“. Die Grenzen selbst verlassen AlixWork nie.
 */
export function commerceFixedPrice(row: Row): CommercePrice | null {
  const pc = row.price_countries;
  if (row.price_public !== true || !pc || typeof pc !== 'object' || Array.isArray(pc)) return null;
  const de = (pc as Record<string, Row>).de;
  if (!de || typeof de !== 'object' || de.public !== true) return null;
  if (String(de.currency ?? '').toUpperCase() !== 'EUR') return null;
  const vat = de.vat_rate;
  if (typeof vat !== 'number' || !Number.isFinite(vat) || vat < 0 || vat > 100) return null;
  if (de.input_mode !== 'gross' && de.input_mode !== 'net') return null;
  if (de.promo_active === true || de.vk_min_mode !== 'fixed' || de.vk_max_mode !== 'fixed') return null;
  const min = de.vk_min_value, max = de.vk_max_value;
  if (typeof min !== 'number' || typeof max !== 'number' || min !== max || !(min > 0)) return null;
  const factor = 1 + vat / 100, cents = Math.round(min * 100), grossOf = (net: number) => Math.round(net * factor);
  if (de.input_mode === 'net') return { currency: 'EUR', vat_rate: vat, net_cents: cents, gross_cents: grossOf(cents) };
  // Bruttoeingabe: Netto so wählen, dass Commerce daraus exakt denselben Bruttobetrag errechnet; sonst kein Preis.
  const guess = Math.round(cents / factor);
  const net = [guess, guess - 1, guess + 1].find((n) => n > 0 && grossOf(n) === cents);
  return net === undefined ? null : { currency: 'EUR', vat_rate: vat, net_cents: net, gross_cents: cents };
}

/** Öffentliche Fassung eines Geräts für genau einen Kanal. */
export function publicProduct(row: Row, channel: CloudChannel) {
  const price = channel === 'commerce' ? commerceFixedPrice(row) : publicPrice(row.price_countries, channel);
  return { ...(dropForbidden(pick(row, PRODUCT_FIELDS)) as Row), price_public: price !== null, price };
}

/**
 * Frei befüllte Angaben (tech_specs, smart_ki, features …) können interne Schlüssel enthalten, z. B. Redaktionsnotizen
 * oder Importherkunft. Sie werden auf jeder Ebene entfernt, statt den ganzen Snapshot scheitern zu lassen.
 */
export function dropForbidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropForbidden);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Row)
    .filter(([k]) => !FORBIDDEN_KEYS.has(k)).map(([k, v]) => [k, dropForbidden(v)]));
}
export const publicTranslation = (row: Row) => dropForbidden(pick(row, TRANSLATION_FIELDS)) as Row;
export const publicMedia = (row: Row) => pick(row, MEDIA_FIELDS);
export const publicDocument = (row: Row) => pick(row, DOCUMENT_FIELDS);

/** Pfade verbotener Schlüssel in einem fertigen Snapshot; leer = sauber. */
export function forbiddenPaths(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => forbiddenPaths(v, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Row).flatMap(([k, v]) =>
    FORBIDDEN_KEYS.has(k) ? [`${path}.${k}`] : forbiddenPaths(v, `${path}.${k}`));
}
