/**
 * ALIX Commerce – reine Prüfregeln für die Shop-Freigabebereitschaft.
 * Nur Auswertung bereits gelesener Daten: keine Schreibzugriffe, keine Annahmen
 * über fehlende Preise, Steuersätze oder Compliance.
 */
import { catalogAssignment, duplicateNames, normalizeText, type CatalogAssignment } from './commerceCatalog';

export const COMMERCE_CHANNEL = 'commerce';
export const SHOPIFY_PRODUCT_PREFIX = 'gid://shopify/Product/';

export type CommerceProduct = {
  id: string; name: string | null; sku: string | null; status: string | null;
  product_group: string | null; categories?: string[] | null; source_product_id: string | null;
  price_public: boolean | null; de_price: unknown; updated_at?: string | null;
};
export type CommerceChannelRow = { product_id: string; status: string | null; publish_state: string | null; hold: boolean | null; updated_at?: string | null };
export type CommerceComplianceRow = { product_id: string; approval_status: string | null };
export type CommerceVariantRow = { id: string; product_id: string; sku: string | null; price_net: number | null; active: boolean | null };
export type CommerceMediaRow = { product_id: string; source_ref: string | null };
export type CommerceData = {
  products: CommerceProduct[]; channels: CommerceChannelRow[]; compliance: CommerceComplianceRow[];
  variants: CommerceVariantRow[]; media: CommerceMediaRow[];
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const positive = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const normSku = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export const isShopifyImport = (p: Pick<CommerceProduct, 'source_product_id'>) =>
  typeof p.source_product_id === 'string' && p.source_product_id.startsWith(SHOPIFY_PRODUCT_PREFIX);

export type DePriceCheck = {
  hasInternalPrice: boolean; internalValue: number | null; inputMode: 'net' | 'gross' | null;
  vatDocumented: boolean; vatRate: number | null; isPublic: boolean; currencyEur: boolean;
  unambiguousFixed: boolean; fixedPriceEligible: boolean; reasons: string[];
};

/** Fester DE-Preis nur bei öffentlicher Freigabe, EUR, dokumentiertem MwSt.-Satz und eindeutigem positivem Fest-VK. */
export function dePriceCheck(p: Pick<CommerceProduct, 'price_public' | 'de_price'>): DePriceCheck {
  const de = p.de_price && typeof p.de_price === 'object' && !Array.isArray(p.de_price) ? (p.de_price as Record<string, unknown>) : {};
  const min = de.vk_min_mode === 'fixed' ? positive(de.vk_min_value) : null;
  const max = de.vk_max_mode === 'fixed' ? positive(de.vk_max_value) : null;
  const uvp = positive(de.uvp);
  const hasInternalPrice = min !== null || max !== null || uvp !== null;
  const vat = num(de.vat_rate);
  const vatDocumented = vat !== null && vat >= 0 && vat <= 100;
  const isPublic = p.price_public === true && de.public === true;
  const currencyEur = de.currency === 'EUR';
  const unambiguousFixed = min !== null && max !== null && min === max;
  const reasons: string[] = [];
  if (!hasInternalPrice) reasons.push('Kein DE-Preis hinterlegt');
  else if (!unambiguousFixed) reasons.push('Kein eindeutiger fester DE-Verkaufspreis');
  if (!currencyEur) reasons.push('Währung nicht als EUR dokumentiert');
  if (!vatDocumented) reasons.push('MwSt.-Satz fehlt');
  if (!isPublic) reasons.push('Preis nicht öffentlich freigegeben');
  return {
    hasInternalPrice, internalValue: unambiguousFixed ? min : null,
    inputMode: de.input_mode === 'net' || de.input_mode === 'gross' ? de.input_mode : null,
    vatDocumented, vatRate: vatDocumented ? vat : null, isPublic, currencyEur, unambiguousFixed,
    fixedPriceEligible: reasons.length === 0, reasons,
  };
}

/** SKUs, die mehr als einem Produkt oder mehreren Varianten desselben Produkts zugeordnet sind. */
export function duplicateSkus(products: Pick<CommerceProduct, 'id' | 'sku'>[], variants: Pick<CommerceVariantRow, 'product_id' | 'sku'>[]): Set<string> {
  const owners = new Map<string, Map<string, number>>();
  const add = (sku: string, productId: string, variant: boolean) => {
    if (!sku) return;
    const byProduct = owners.get(sku) ?? new Map<string, number>();
    byProduct.set(productId, (byProduct.get(productId) ?? 0) + (variant ? 1 : 0));
    owners.set(sku, byProduct);
  };
  for (const p of products) add(normSku(p.sku), p.id, false);
  for (const v of variants) add(normSku(v.sku), v.product_id, true);
  const result = new Set<string>();
  for (const [sku, byProduct] of owners) if (byProduct.size > 1 || [...byProduct.values()].some(n => n > 1)) result.add(sku);
  return result;
}

export type ReleaseBlocker = { code: 'master_not_published' | 'compliance_approval_required' | 'duplicate_sku_review_required'; text: string };
export type SalesMode = 'blocked' | 'fixed_price' | 'on_request';
export type CommerceRow = {
  product: CommerceProduct; shopify: boolean;
  masterPublished: boolean; hasChannel: boolean; channelPublished: boolean;
  channelStatus: string | null; channelPublishState: string | null;
  hold: boolean | null; complianceStatus: string | null; complianceApproved: boolean;
  price: DePriceCheck; imageCount: number; originalRefCount: number;
  variantCount: number; pricedVariantCount: number;
  skuMissing: boolean; skuDuplicate: boolean; duplicateSkuValues: string[];
  /** Varianten ohne Artikelnummer (zusätzlich zur Produkt-Artikelnummer geprüft). */
  variantSkuMissing: number;
  /** Derselbe Name (getrimmt, Leerraum und Groß-/Kleinschreibung normalisiert) kommt bei mehreren Produkten vor. */
  nameDuplicate: boolean;
  /** Interne Warengruppen-Vorschau; reine Anzeige, nichts wird gespeichert. */
  catalog: CatalogAssignment;
  /** Änderungsstand des Commerce-Eintrags, unverändert wie gelesen (null = kein Eintrag). */
  channelUpdatedAt: string | null;
  /** Voraussetzungen einer ausdrücklichen Einzelfreigabe: Master veröffentlicht, Compliance freigegeben, keine doppelte Artikelnummer. */
  releasable: boolean; releaseBlockers: ReleaseBlocker[];
  ready: boolean; salesMode: SalesMode; plannedSalesMode: Exclude<SalesMode, 'blocked'>; blockers: string[];
};

const group = <T extends { product_id: string }>(rows: T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows) { const list = map.get(row.product_id); if (list) list.push(row); else map.set(row.product_id, [row]); }
  return map;
};

export function buildCommerceRows(data: CommerceData): CommerceRow[] {
  const channels = group(data.channels), compliance = group(data.compliance), variants = group(data.variants), media = group(data.media);
  const duplicates = duplicateSkus(data.products, data.variants);
  const sameNames = duplicateNames(data.products);
  return data.products.map(product => {
    const ch = channels.get(product.id) ?? [], co = compliance.get(product.id) ?? [], va = variants.get(product.id) ?? [], me = media.get(product.id) ?? [];
    const masterPublished = product.status === 'published';
    const hasChannel = ch.length > 0;
    const channelPublished = hasChannel && ch.every(c => c.status === 'published' && c.publish_state === 'published');
    // Jeder nicht ausdrücklich aufgehobene Hold sperrt; ohne Kanal-Eintrag ist der Hold-Zustand unbekannt.
    const hold = !hasChannel ? null : ch.some(c => c.hold !== false);
    const complianceApproved = co.length > 0 && co.every(c => c.approval_status === 'approved');
    const complianceStatus = co.length === 0 ? null : complianceApproved ? 'approved' : (co.find(c => c.approval_status !== 'approved')?.approval_status ?? 'not_checked');
    const price = dePriceCheck(product);
    const skus = [normSku(product.sku), ...va.map(v => normSku(v.sku))].filter(Boolean);
    const duplicateSkuValues = [...new Set(skus.filter(s => duplicates.has(s)))];
    const blockers: string[] = [];
    if (!masterPublished) blockers.push('Produkt ist im Master nicht veröffentlicht');
    if (!hasChannel) blockers.push('Kein ALIX-Commerce-Eintrag vorhanden');
    else if (!channelPublished) blockers.push('ALIX-Commerce-Kanal ist nicht veröffentlicht');
    if (hold === true) blockers.push('Hold ist aktiv');
    if (!complianceApproved) blockers.push(co.length ? 'Compliance ist nicht freigegeben' : 'Kein Compliance-Datensatz vorhanden');
    const releaseBlockers: ReleaseBlocker[] = [];
    if (!masterPublished) releaseBlockers.push({ code: 'master_not_published', text: 'Produkt ist im Master nicht veröffentlicht' });
    if (!complianceApproved) releaseBlockers.push({ code: 'compliance_approval_required', text: co.length ? 'Compliance ist nicht freigegeben' : 'Kein Compliance-Datensatz vorhanden' });
    if (duplicateSkuValues.length) releaseBlockers.push({ code: 'duplicate_sku_review_required', text: `Doppelte Artikelnummer: ${duplicateSkuValues.join(', ')}` });
    const ready = masterPublished && channelPublished && hold === false && complianceApproved;
    const plannedSalesMode = price.fixedPriceEligible ? 'fixed_price' : 'on_request';
    return {
      product, shopify: isShopifyImport(product), masterPublished, hasChannel, channelPublished,
      channelStatus: ch[0]?.status ?? null, channelPublishState: ch[0]?.publish_state ?? null,
      hold, complianceStatus, complianceApproved, price,
      imageCount: me.length, originalRefCount: me.filter(m => typeof m.source_ref === 'string' && m.source_ref.trim() !== '').length,
      variantCount: va.length, pricedVariantCount: va.filter(v => positive(v.price_net) !== null).length,
      skuMissing: !normSku(product.sku), skuDuplicate: duplicateSkuValues.length > 0, duplicateSkuValues,
      variantSkuMissing: va.filter(v => !normSku(v.sku)).length,
      nameDuplicate: sameNames.has(normalizeText(product.name)), catalog: catalogAssignment(product),
      channelUpdatedAt: ch[0]?.updated_at ?? null, releasable: releaseBlockers.length === 0, releaseBlockers,
      ready, salesMode: ready ? plannedSalesMode : 'blocked', plannedSalesMode, blockers,
    };
  });
}

export type CommerceFilters = {
  q: string; quelle: string; gruppe: string; status: string; hold: string; compliance: string;
  preis: string; mwst: string; oeffentlich: string; bilder: string; sku: string; bereit: string;
  haupt: string; unter: string; name: string; zuordnung: string;
};
export const EMPTY_FILTERS: CommerceFilters = {
  q: '', quelle: 'all', gruppe: 'all', status: 'all', hold: 'all', compliance: 'all',
  preis: 'all', mwst: 'all', oeffentlich: 'all', bilder: 'all', sku: 'all', bereit: 'all',
  haupt: 'all', unter: 'all', name: 'all', zuordnung: 'all',
};
export const NO_GROUP = '__ohne__';

export function filterCommerceRows(rows: CommerceRow[], f: CommerceFilters): CommerceRow[] {
  const q = f.q.trim().toLocaleLowerCase('de');
  return rows.filter(r => {
    const p = r.product;
    if (q && !`${p.name ?? ''} ${p.sku ?? ''}`.toLocaleLowerCase('de').includes(q)) return false;
    if (f.quelle === 'shopify' && !r.shopify) return false;
    if (f.quelle === 'bestand' && r.shopify) return false;
    if (f.gruppe !== 'all' && (f.gruppe === NO_GROUP ? !!p.product_group : p.product_group !== f.gruppe)) return false;
    if (f.status === 'draft' && p.status !== 'draft') return false;
    if (f.status === 'published' && p.status !== 'published') return false;
    if (f.status === 'other' && (p.status === 'draft' || p.status === 'published')) return false;
    if (f.hold === 'ja' && r.hold !== true) return false;
    if (f.hold === 'nein' && r.hold !== false) return false;
    if (f.hold === 'ohne' && r.hasChannel) return false;
    if (f.compliance === 'fehlt' && r.complianceStatus !== null) return false;
    if (f.compliance !== 'all' && f.compliance !== 'fehlt' && r.complianceStatus !== f.compliance) return false;
    if (f.preis === 'ja' && !r.price.hasInternalPrice) return false;
    if (f.preis === 'nein' && r.price.hasInternalPrice) return false;
    if (f.mwst === 'fehlt' && r.price.vatDocumented) return false;
    if (f.mwst === 'vorhanden' && !r.price.vatDocumented) return false;
    if (f.oeffentlich === 'ja' && !r.price.isPublic) return false;
    if (f.oeffentlich === 'nein' && r.price.isPublic) return false;
    if (f.bilder === 'ohne' && r.imageCount > 0) return false;
    if (f.bilder === 'mit' && r.imageCount === 0) return false;
    if (f.bilder === 'ohne_original' && !(r.imageCount > 0 && r.originalRefCount < r.imageCount)) return false;
    if (f.sku === 'doppelt' && !r.skuDuplicate) return false;
    if (f.sku === 'fehlt' && !r.skuMissing) return false;
    if (f.sku === 'variante' && r.variantSkuMissing === 0) return false;
    if (f.sku === 'fehlt_gesamt' && !r.skuMissing && r.variantSkuMissing === 0) return false;
    if (f.haupt !== 'all' && r.catalog.main !== f.haupt) return false;
    if (f.haupt !== 'all' && f.unter !== 'all' && r.catalog.sub !== f.unter) return false; // Untergruppe gilt nur innerhalb ihrer Hauptgruppe
    if (f.name === 'doppelt' && !r.nameDuplicate) return false;
    if (f.zuordnung === 'vorschlag' && !r.catalog.suggested) return false;
    if (f.zuordnung === 'direkt' && r.catalog.suggested) return false;
    if (f.bereit === 'ja' && !r.ready) return false;
    if (f.bereit === 'nein' && r.ready) return false;
    return true;
  });
}

export function summarizeCommerce(rows: CommerceRow[]) {
  const count = (test: (r: CommerceRow) => boolean) => rows.filter(test).length;
  return {
    total: rows.length, shopify: count(r => r.shopify), bestand: count(r => !r.shopify),
    masterPublished: count(r => r.masterPublished), masterDraft: count(r => r.product.status === 'draft'),
    hold: count(r => r.hold === true), noChannel: count(r => !r.hasChannel),
    complianceApproved: count(r => r.complianceApproved), withPrice: count(r => r.price.hasInternalPrice),
    vatMissing: count(r => !r.price.vatDocumented), pricePublic: count(r => r.price.isPublic),
    noImages: count(r => r.imageCount === 0), duplicateSku: count(r => r.skuDuplicate),
    skuMissing: count(r => r.skuMissing), variantSkuMissing: count(r => r.variantSkuMissing > 0),
    nameDuplicate: count(r => r.nameDuplicate), catalogSuggested: count(r => r.catalog.suggested),
    ready: count(r => r.ready), fixedPrice: count(r => r.salesMode === 'fixed_price'), onRequest: count(r => r.salesMode === 'on_request'),
  };
}
