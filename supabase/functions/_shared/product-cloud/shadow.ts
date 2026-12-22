// ALIX Product Cloud – Regeln des Shadow-Sync-Laufs (pure except WebCrypto, no I/O).
// Bildet die Sichtbarkeit der heutigen Live-Ausgabe nach, damit Schatten und Echtbetrieb vergleichbar sind.
import {
  type CloudChannel, publicDocument, publicMedia, publicProduct, publicTranslation,
} from './fields.ts';
import { canonical, type Entry, type Note, sha256Hex } from './snapshot.ts';

type Row = Record<string, any>;
const ACTIVE: Partial<Record<CloudChannel, string>> = { de: 'active_de', com: 'active_com', dubai: 'active_dubai' };

/**
 * Ist das Gerät im Kanal sichtbar? DE/COM/Dubai: veröffentlicht + Kanalschalter. Beauty: veröffentlicht + nicht
 * abgeschaltete Kanalzeile. Commerce: allein der ALIX-Commerce-Schalter (Entscheidung 15.12.2026).
 */
export function onlineIn(channel: CloudChannel, product: Row, link: Row | null | undefined, channelActive: boolean): boolean {
  if (channel === 'commerce') return !!link && link.status === 'published' && link.publish_state === 'published' && link.hold === false;
  if (product.status !== 'published') return false;
  if (channel === 'beautyco') return channelActive && !!link && link.status !== 'inactive';
  return product[ACTIVE[channel]!] === true;
}

export const offlineNote = (p: Row): Note => ({
  alix_product_id: p.alix_product_id, slug: p.slug ?? '', product_version: p.updated_at ?? '',
  reason: p.status === 'published' ? 'switched_off' : 'not_released',
});

const TR_TEXT = ['name', 'short_description', 'long_description', 'marketing_text', 'notices', 'seo_title', 'seo_description'];
const TR_LIST = ['highlights', 'benefits', 'applications', 'treatments', 'features'];

/** Nur freigegebene Fassungen; „veraltet“ zählt nur, wenn die Fassung vorher freigegeben war. */
export const usableTranslation = (t: Row) =>
  t.status === 'approved' || t.status === 'published' || (t.status === 'outdated' && !!t.approved_at);

/** Deutsch ist Master; fehlende Sprachfelder fallen auf Deutsch zurück und werden benannt. */
export function localize(product: Row, tr: Row | null | undefined, locale: string) {
  if (locale === 'de') return { product, locale_status: 'master', fallback_fields: [] as string[], localized_slug: null as string | null };
  if (!tr) return { product, locale_status: 'fallback', fallback_fields: [...TR_TEXT, ...TR_LIST].filter((f) => product[f] != null), localized_slug: null };
  const t = publicTranslation(tr) as Row, out: Row = { ...product }, fallback: string[] = [];
  for (const f of TR_TEXT) {
    if (typeof t[f] === 'string' && t[f].trim()) out[f] = t[f];
    else if (product[f] != null) fallback.push(f);
  }
  for (const f of TR_LIST) if (Array.isArray(t[f]) && t[f].length) out[f] = t[f];
  if (t.alt_texts && typeof t.alt_texts === 'object' && Object.keys(t.alt_texts).length) out.alt_texts = t.alt_texts;
  return {
    product: out, fallback_fields: fallback, localized_slug: typeof t.slug === 'string' && t.slug.trim() ? t.slug : null,
    locale_status: tr.status === 'outdated' ? 'outdated' : fallback.length ? 'partial' : 'translated',
  };
}

/** Quellen, von denen Bilder geholt werden dürfen; jede andere Adresse wird gemeldet, nicht abgerufen. */
export const MEDIA_HOSTS = ['dxbrovbbwrtdsimdnrpy.supabase.co', 'cdn.shopify.com', 'framerusercontent.com'];
export const PRIVATE_BUCKET = 'product-hub-docs';
export type MediaSource = { kind: 'storage'; path: string; identity: string } | { kind: 'http'; url: string; identity: string };

export function mediaSource(url: unknown, storagePath: unknown, projectUrl: string): MediaSource | null {
  const clean = (p: string) => (p && !p.includes('..') && !p.startsWith('/') ? p : null);
  if (typeof storagePath === 'string' && storagePath.trim()) {
    const path = clean(storagePath.trim());
    return path ? { kind: 'storage', path, identity: `storage:${PRIVATE_BUCKET}/${path}` } : null;
  }
  if (typeof url !== 'string' || url.length > 2048) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (u.origin === new URL(projectUrl).origin) {
      const m = u.pathname.match(new RegExp(`^/storage/v1/object/(?:sign|public)/${PRIVATE_BUCKET}/(.+)$`));
      const path = m ? clean(decodeURIComponent(m[1])) : null;
      return path ? { kind: 'storage', path, identity: `storage:${PRIVATE_BUCKET}/${path}` } : null;
    }
    if (!MEDIA_HOSTS.includes(u.hostname)) return null;
    u.hash = '';
    return { kind: 'http', url: u.toString(), identity: u.toString() };
  } catch { return null; }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
/** Dateiendung nur für Rasterbilder; alles andere (auch SVG) wird nicht kopiert. */
export function imageExt(contentType: string | null | undefined, nameHint = ''): { ext: string; contentType: string } | null {
  const ct = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (EXT[ct]) return { ext: EXT[ct], contentType: ct };
  if (ct && ct !== 'application/octet-stream' && ct !== 'binary/octet-stream') return null;
  const m = nameHint.toLowerCase().match(/\.(jpe?g|png|webp|avif|gif)(?:$|\?)/);
  if (!m) return null;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  return { ext, contentType: Object.keys(EXT).find((k) => EXT[k] === ext)! };
}

/** Ablage des Kopiernachweises je Quelle: nie überschrieben, enthält die Quelladresse nicht. */
export const markerKey = async (identity: string, marker: (hash: string) => string = (h) => `shadow/media-src/${h}.json`) =>
  marker(await sha256Hex(identity));
export type Copy = { sha256: string; path: string; bytes: number; content_type: string };

/** Für Commerce zählt wie im heutigen Feed nur das Hauptbild; alle anderen Kanäle erhalten die Galerie ihres Kanals. */
export const galleryFor = (channel: CloudChannel, media: Row[]) =>
  channel === 'commerce' ? [] : media.filter((m) => m.media_type === 'image' && (!(m.channels || []).length || m.channels.includes(channel)));

export async function buildEntry(input: {
  channel: CloudChannel; locale: string; product: Row; translation: Row | null | undefined;
  media: Row[]; documents: Row[]; copies: Map<string, Copy>; projectUrl: string;
}): Promise<{ entry: Entry; heroMissing: boolean; mediaMissing: number }> {
  const { channel, product: row, copies, projectUrl } = input;
  const { price_public, price, ...fields } = publicProduct(row, channel) as Row;
  const loc = localize(fields, input.translation, input.locale);
  const copyOf = (url: unknown, sp: unknown) => {
    const s = mediaSource(url, sp, projectUrl);
    return s ? copies.get(s.identity) ?? null : null;
  };
  const hero = row.hero_image_url ? copyOf(row.hero_image_url, null) : null;
  // Signierte Links auf den privaten Speicher sind Zugangsdaten und gehören in keinen öffentlich lesbaren Snapshot.
  if (mediaSource(row.hero_image_url, null, projectUrl)?.kind === 'storage') loc.product = { ...loc.product, hero_image_url: null };
  const gallery = galleryFor(channel, input.media);
  const media = gallery.flatMap((m) => {
    const c = copyOf(m.url, m.storage_path);
    return c ? [{ ...c, ...publicMedia(m) }] : [];
  });
  const documents = input.documents
    .filter((d) => !(d.channels || []).length || d.channels.includes(channel))
    .map((d) => ({ ...publicDocument(d), url: d.url }));
  const body = {
    alix_product_id: row.alix_product_id as string, online: true, product_version: row.updated_at ?? null,
    locale_status: loc.locale_status, fallback_fields: loc.fallback_fields, localized_slug: loc.localized_slug,
    product: loc.product, price_public, price, hero_image: hero, media, documents,
    // Nur Commerce: bisherige Gerätenummer, aus der der Shop Geräteadresse und Warenkorb bildet (Entscheidung 22.12.2026).
    ...(channel === 'commerce' ? { commerce_hub_id: row.id as string } : {}),
  };
  return {
    entry: { ...body, content_sha256: await sha256Hex(canonical(body)) } as Entry,
    heroMissing: !!row.hero_image_url && !hero, mediaMissing: gallery.length - media.length,
  };
}

/**
 * Kanäle mit eigenem Signaturschlüssel: jeweils der Schlüssel, den AlixWork und die Webseite bereits für Freigaben teilen.
 * Die übrigen erhalten einen vorläufigen, abgeleiteten Schlüssel.
 */
export const SIGNING_ENV: Partial<Record<CloudChannel, string>> = {
  de: 'PH_NOTIFY_SECRET_DE', com: 'PH_NOTIFY_SECRET_COM', beautyco: 'BEAUTY_PRODUCT_HUB_WRITE_KEY',
};

/**
 * Kanäle, deren eigener Schlüssel erst noch hinterlegt wird: ist er gesetzt, gilt er; sonst der vorläufige, abgeleitete.
 * Ein leerer Wert darf den Lauf nie anhalten.
 */
export const OPTIONAL_SIGNING_ENV: Partial<Record<CloudChannel, string>> = {
  commerce: 'PRODUCT_CLOUD_SIGNING_KEY_COMMERCE',
};
