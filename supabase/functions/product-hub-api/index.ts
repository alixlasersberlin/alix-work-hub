import { channelAllowed, type OperatingGate } from '../_shared/ph-operating-mode.ts';
// ALIXWORK PRODUCT HUB – öffentliche, serverseitige Lese-API für die Webseiten (COM/DE).
// Auth über Header x-api-key = PRODUCT_HUB_API_KEY. Keine Secrets im Frontend.
// Routen:
//   GET /product-hub-api/products?channel=de
//   GET /product-hub-api/products/{alix_product_id}
//   GET /product-hub-api/products/{alix_product_id}/media
//   GET /product-hub-api/products/{alix_product_id}/documents
//   GET /product-hub-api/content?channel=website          → alle freigegebenen Content-Hub-Releases
//   GET /product-hub-api/products/{alix_product_id}/content?channel=website
//   GET /product-hub-api/bundle?channel=de   → v1.2: alle Kanalgeräte inkl. media/documents/content + sync_scope in EINER Antwort
//   GET /product-hub-api/pilot-media?channel=de|com → nur Bild-/Dokumentverweise des Pilotgeräts für die signierte Medienprüfung (keine Texte/Preise, keine Übernahme)
//   GET /product-hub-api/bundle?channel=de&include_offline=1 → v1.3: zusätzlich offline_products (nur Status, kein Inhalt)
import { createClient } from "npm:@supabase/supabase-js@2";
import { productRoute } from "./product-route.ts";
import { decidePublication, normalizeChannel, SIGNAL_CHANNELS, webImagePath } from '../_shared/ph-publication.ts';
import { liveAllowed } from '../_shared/ph-delivery.ts';
import { loadPilotAssets } from '../_shared/ph-pilot.ts';
import { BUNDLE_CONTRACT, BUNDLE_CONTRACT_OFFLINE, offlineEntry, forChannel, groupBy, syncAllowed, syncScope } from './bundle.ts';

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key",
};
const json = (s: number, b: unknown) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const PUBLIC_FIELDS =
  "alix_product_id,name,model,sku,slug,status,product_group,categories,applications,short_description,long_description,features,smart_ki,tech_specs,wavelengths,power,fluence,pulse_duration,frequency,spot_sizes,cooling,laser_class,intended_use,manufacturer,ce_status,mdr_status,iso_status,standards,hero_image_url,seo_title,seo_description,sort_order,featured,active_de,active_com,active_at,active_usa,active_dubai,updated_at,price_public,price_uvp,vk_min_mode,vk_min_value,vk_max_mode,vk_max_value,promo_active,promo_name,price_countries";

const PRICE_FIELDS = ["price_uvp", "vk_min_mode", "vk_min_value", "vk_max_mode", "vk_max_value", "promo_active", "promo_name"];

/** Kanal -> Länderschlüssel in price_countries */
const CHANNEL_COUNTRY: Record<string, string> = {
  de: "de", com: "de", at: "at", usa: "usa", vietnam: "vietnam", dubai: "dubai", ae: "dubai", uae: "dubai", beautyco: "beautyco",
};

/**
 * Preise sind standardmäßig nicht öffentlich.
 * Länderpreise werden nur ausgeliefert, wenn das jeweilige Land freigeschaltet ist;
 * bei gesetztem Kanal wird auf dessen Land reduziert. Brutto-/Nettowerte werden mitgeliefert.
 */
const ALL_PRICE_FIELDS = ["price_public", "price_uvp", "vk_min_mode", "vk_min_value", "vk_max_mode", "vk_max_value", "promo_active", "promo_name", "price_countries"];


function stripPrices<T extends Record<string, unknown>>(row: T, channel?: string | null, noPrices = false): T {
  if (!row) return row;
  const out: Record<string, unknown> = { ...row };
  if (noPrices) {
    for (const f of ALL_PRICE_FIELDS) delete out[f];
    out.prices = {};
    out.price_notice = "Die Preise erhalten Sie bei Ihrem zuständigen Berater.";
    return out as T;
  }

  const all = (row.price_countries && typeof row.price_countries === "object")
    ? row.price_countries as Record<string, any>
    : {};
  const wanted = channel ? [CHANNEL_COUNTRY[channel]].filter(Boolean) : Object.keys(all);
  const pub: Record<string, unknown> = {};
  for (const code of wanted) {
    const p = all[code];
    if (!p || p.public !== true) continue;
    const vat = Number(p.vat_rate || 0);
    const f = 1 + vat / 100;
    const conv = (v: unknown) => {
      const n = Number(v || 0);
      if (!n) return null;
      return p.input_mode === "gross"
        ? { gross: n, net: +(n / f).toFixed(2) }
        : { net: n, gross: +(n * f).toFixed(2) };
    };
    const uvp = Number(p.uvp || 0);
    const eff = (mode: string, val: unknown) =>
      mode === "percent" ? uvp * (1 + Number(val || 0) / 100) : Number(val || 0);
    pub[code] = {
      currency: p.currency, vat_rate: vat,
      uvp: conv(p.uvp),
      vk_min: conv(eff(p.vk_min_mode, p.vk_min_value)),
      vk_max: conv(eff(p.vk_max_mode, p.vk_max_value)),
      promo_active: p.promo_active === true,
      promo_name: p.promo_active === true ? (p.promo_name || null) : null,
    };
  }
  out.prices = pub;
  delete out.price_countries;

  if (row.price_public !== true) {
    for (const f of PRICE_FIELDS) delete out[f];
  }
  return out as T;
}

/**
 * UAE-Freigabe (alix-lasers.ae):
 * Die Dubai-Markierung (active_dubai) ist die verbindliche Freigabe für die UAE-Webseite.
 * Ein Gerät ist dort nur öffentlich sichtbar, wenn status = 'published' UND active_dubai = true.
 * Medizinische Aussagen (CE/MDR/ISO/Zweckbestimmung) dürfen nur veröffentlicht werden,
 * wenn die Compliance-Freigabe (ph_compliance.approval_status = 'approved') vorliegt.
 */
function withUae<T extends Record<string, any>>(row: T, comp?: Record<string, any> | null): T {
  const published = row.status === "published";
  const approved = comp?.approval_status === "approved";
  return {
    ...row,
    published_ae: published && row.active_dubai === true,
    available_in_uae: row.active_dubai === true,
    medical_claims_approved: approved,
    medical_claims: approved
      ? {
          is_medical_device: comp?.is_medical_device === true,
          ce_status: row.ce_status ?? comp?.ce_status ?? null,
          mdr_status: row.mdr_status ?? comp?.mdr_status ?? null,
          iso_13485: comp?.iso_13485 ?? row.iso_status ?? null,
          laser_class: row.laser_class ?? comp?.laser_class ?? null,
          risk_class: comp?.risk_class ?? null,
          udi_di: comp?.udi_di ?? null,
          basic_udi_di: comp?.basic_udi_di ?? null,
          intended_use: row.intended_use ?? null,
          approved_at: comp?.approved_at ?? null,
        }
      : null,
  } as T;
}

async function complianceMap(supabase: any, ids: string[]) {
  if (!ids.length) return {} as Record<string, any>;
  const { data } = await supabase.from("ph_compliance")
    .select("product_id,approval_status,approved_at,is_medical_device,ce_status,mdr_status,iso_13485,laser_class,risk_class,udi_di,basic_udi_di")
    .in("product_id", ids);
  return Object.fromEntries((data || []).map((r: any) => [r.product_id, r]));
}

/**
 * Mehrsprachigkeit: Deutsch ist Master. Für andere Sprachen werden ausschließlich
 * freigegebene/veröffentlichte Übersetzungen ausgeliefert; fehlende Felder fallen
 * kontrolliert auf Deutsch zurück und werden in `fallback_fields` benannt.
 */
const LOCALES = ["de", "en", "es", "ru", "ar"];
const TR_TEXT = ["name", "short_description", "long_description", "marketing_text", "notices", "seo_title", "seo_description"];
const TR_LIST = ["highlights", "benefits", "applications", "treatments", "features"];

async function translationMap(supabase: any, ids: string[], locale: string) {
  if (!ids.length || locale === "de") return {} as Record<string, any>;
  // Freigegebene/veröffentlichte Sprachfassungen werden ausgeliefert.
  // "outdated" (deutscher Mastertext wurde geändert) wird nur ausgeliefert, wenn die Fassung
  // zuvor freigegeben war – damit verschwindet kein Website-Text durch eine kleine DE-Korrektur.
  const { data } = await supabase.from("ph_product_translations")
    .select("*").in("product_id", ids).eq("locale", locale)
    .in("status", ["approved", "published", "outdated"]);
  const usable = (data || []).filter((r: any) => r.status !== "outdated" || !!r.approved_at);
  return Object.fromEntries(usable.map((r: any) => [r.product_id, r]));
}


function applyLocale<T extends Record<string, any>>(row: T, tr: any, locale: string): T {
  const out: Record<string, any> = { ...row, locale, rtl: locale === "ar" };
  if (locale === "de") {
    out.locale_status = "master";
    out.fallback_fields = [];
    return out as T;
  }
  if (!tr) {
    out.locale_status = "fallback";
    out.fallback_locale = "de";
    out.fallback_fields = [...TR_TEXT, ...TR_LIST].filter((f) => row[f] !== undefined);
    return out as T;
  }
  const fallback: string[] = [];
  for (const f of TR_TEXT) {
    const v = tr[f];
    if (typeof v === "string" && v.trim()) out[f] = v;
    else if (row[f] !== undefined && row[f] !== null) fallback.push(f);
  }
  for (const f of TR_LIST) {
    const v = tr[f];
    if (Array.isArray(v) && v.length) out[f] = v;
  }
  if (tr.slug) out.localized_slug = tr.slug;
  if (tr.alt_texts && Object.keys(tr.alt_texts).length) out.alt_texts = tr.alt_texts;
  out.locale_status = tr.status === "outdated" ? "outdated" : (fallback.length ? "partial" : "translated");
  out.translation_status = tr.status;
  out.translation_updated_at = tr.updated_at ?? null;
  if (fallback.length) out.fallback_locale = "de";
  out.fallback_fields = fallback;
  return out as T;
}





Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const key = req.headers.get("x-api-key");
  const expected = Deno.env.get("PRODUCT_HUB_API_KEY");
  if (!expected || key !== expected) return json(401, { error: "unauthorized" });

  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean); // [product-hub-api, products, {id}, media?]
  let route: ReturnType<typeof productRoute>;
  try { route = productRoute(url.pathname); }
  catch { return json(400, { error: "invalid_product_id" }); }
  const { productId, sub } = route;
  const rawChannel = url.searchParams.get("channel");
  // alix-lasers.ae darf als ae/uae/dubai angefragt werden – intern immer "dubai"
  const channel = url.searchParams.get('protocol') === '2' ? normalizeChannel(rawChannel) : rawChannel === "ae" || rawChannel === "uae" ? "dubai" : (["smart_ki","smartki"].includes((rawChannel||"").toLowerCase()) ? null : rawChannel);
  // Alix Smart KI: niemals Preise ausliefern (consumer=smart_ki|ai oder channel=smart_ki)
  const consumer = (url.searchParams.get("consumer") || "").toLowerCase();
  const noPrices = ["smart_ki", "smartki", "ai", "ki"].includes(consumer) || ["smart_ki", "smartki"].includes((rawChannel || "").toLowerCase()) || url.searchParams.get("no_prices") === "1";

  const rawLocale = (url.searchParams.get("locale") || "de").toLowerCase();
  const locale = LOCALES.includes(rawLocale) ? rawLocale : "de";


  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const activeCol: Record<string, string> = {
    com: "active_com", de: "active_de", at: "active_at", usa: "active_usa",
    dubai: "active_dubai", ae: "active_dubai", uae: "active_dubai",
  };

  // Web image delivery (prepared, read-only): streams one web-approved product image from the private bucket
  // without making the bucket public or rewriting stored product references.
  const imageMatch = url.pathname.match(/\/images\/([0-9a-f-]{36})$/i);
  if (imageMatch) {
    const col = activeCol[channel || ""];
    if (!col) return json(400, { error: "channel_required" });
    const { data: media } = await supabase.from("ph_media").select("id,url,kind,product_id").eq("id", imageMatch[1]).maybeSingle();
    if (!media || media.kind !== "image") return json(404, { error: "not_found" });
    const { data: owner } = await supabase.from("ph_products").select("id,status," + col).eq("id", media.product_id).maybeSingle();
    if (!owner || (owner as any).status !== "published" || (owner as any)[col] !== true) return json(404, { error: "not_found" });
    const path = webImagePath(media.url, media.product_id);
    if (!path) return json(404, { error: "not_found" });
    const { data: file, error: fe } = await supabase.storage.from("product-hub-docs").download(path);
    if (fe || !file) return json(404, { error: "not_found" });
    return new Response(file, { status: 200, headers: { ...cors, "Content-Type": file.type || "image/jpeg", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  }

  // Content Hub: nur freigegebene, veröffentlichte Snapshots ausliefern (EDIT ONCE · PUBLISH EVERYWHERE)
  // Freigabe erfolgt ausschliesslich durch den Super Admin in AlixWork: Webseiten uebernehmen ohne eigene Zwischenpruefung.
  const AUTO_PUBLISH = { approval_source: "alixwork", auto_publish: true, review_required: false };
  const CH_ALLOWED = ["website", "offer", "datasheet", "comparison", "portal", "social"];

  // v1.2 Bulk: same visibility rules as the list route; read-only, never changes product data.
  async function pagedIn(table: string, cols: string, ids: string[], extra?: (q: any) => any) {
    const out: any[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      for (let off = 0; ; off += 1000) {
        let q = supabase.from(table).select(cols).in("product_id", ids.slice(i, i + 100)).order("product_id").range(off, off + 999);
        if (extra) q = extra(q);
        const { data, error } = await q;
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
    }
    return out;
  }

  // Pilot media check (read-only): lets DE/COM verify the pilot device's files even while it is not online there.
  if (parts[1] === "pilot-media" && !productId) {
    if (req.method !== "GET") return json(405, { error: "method_not_allowed" });
    if (rawChannel !== "de" && rawChannel !== "com") return json(400, { error: "channel_must_be_de_or_com" });
    try {
      const out = await loadPilotAssets(supabase, rawChannel);
      return out ? json(200, out) : json(404, { error: "pilot_not_found" });
    } catch { return json(500, { error: "pilot_media_unavailable" }); }
  }

  if (parts[1] === "bundle" && !productId) {
    try {
      const col = activeCol[channel || ""];
      if (!channel || !col) return json(400, { error: "channel_required" });
      const { data, error } = await supabase.from("ph_products").select(`id,${PUBLIC_FIELDS}`)
        .eq("status", "published").eq(col, true).order("sort_order");
      if (error) throw error;
      const rows = (data || []) as any[];
      const ids = rows.map((r) => r.id);
      const { data: gateRow } = await supabase.from("ph_settings").select("value").eq("key", "ph2_activation").maybeSingle();
      const gate = (gateRow?.value ?? null) as any;
      const pilotUuid = gate?.channels?.[channel]?.pilot_product_id ?? null;
      let pilotHubId: string | null = rows.find((r) => r.id === pilotUuid)?.alix_product_id ?? null;
      if (pilotUuid && !pilotHubId) {
        const { data: pp } = await supabase.from("ph_products").select("alix_product_id").eq("id", pilotUuid).maybeSingle();
        pilotHubId = pp?.alix_product_id ?? null;
      }
      const ch = CH_ALLOWED.includes(url.searchParams.get("content_channel") || "") ? url.searchParams.get("content_channel")! : "website";
      const [media, docs, content, comps, trs] = await Promise.all([
        pagedIn("ph_media", "product_id,url,kind,media_type,title,alt_text,channels,sort_order,is_primary", ids, (q) => q.order("sort_order")),
        pagedIn("ph_documents", "product_id,title,doc_type,visibility,language,version,url,channels", ids, (q) => q.eq("visibility", "website")),
        pagedIn("ch_channel_state", "product_id,published_version,published_at,published_hash,payload", ids, (q) => q.eq("channel", ch).not("published_at", "is", null)),
        complianceMap(supabase, ids),
        translationMap(supabase, ids, locale),
      ]);
      const mediaBy = groupBy(forChannel(media, channel), "product_id");
      const docsBy = groupBy(forChannel(docs, channel), "product_id");
      const contentBy = Object.fromEntries(content.map((c: any) => [c.product_id, c]));
      // v1.3 opt-in: status-only list of every other product, never public content.
      let offline: any[] | undefined;
      if (url.searchParams.get("include_offline") === "1") {
        const rest: any[] = [];
        for (let off = 0; ; off += 1000) {
          const { data: od, error: oe } = await supabase.from("ph_products").select("id,alix_product_id,slug,status,updated_at")
            .not("alix_product_id", "is", null).order("id").range(off, off + 999);
          if (oe) throw oe;
          rest.push(...(od || []));
          if (!od || od.length < 1000) break;
        }
        const online = new Set(ids);
        let versions: Record<string, string> = {};
        if (channel === "de" || channel === "com" || channel === "dubai") {
          const { data: vr } = await supabase.rpc("ph2_versions", { _channel: channel });
          versions = Object.fromEntries((vr ?? []).map((v: any) => [v.product_id, v.version]));
        }
        offline = rest.filter((p) => !online.has(p.id)).map((p) => offlineEntry(p, channel, gate, versions[p.id] ?? null));
      }
      return json(200, {
        contract: offline ? BUNDLE_CONTRACT_OFFLINE : BUNDLE_CONTRACT, channel, locale, generated_at: new Date().toISOString(),
        sync_scope: syncScope(gate, channel, pilotHubId),
        ...(offline ? { offline_products: offline, catalog_complete: true } : {}),
        products: rows.map((r) => {
          const { id, ...rest } = applyLocale(withUae(stripPrices(r, channel, noPrices), comps[r.id]), trs[r.id], locale);
          const c = contentBy[r.id];
          return {
            ...rest, ...AUTO_PUBLISH,
            sync_allowed: syncAllowed(gate, channel, r.id),
            media: mediaBy[r.id] ?? [], documents: docsBy[r.id] ?? [],
            content: c ? { channel: ch, version: c.published_version, published_at: c.published_at, content_hash: c.published_hash, content: c.payload } : null,
          };
        }),
      });
    } catch (e) {
      return json(500, { error: (e as Error).message });
    }
  }

  try {
    if (parts.includes("content") && !productId) {
      const ch = CH_ALLOWED.includes(channel || "") ? channel! : "website";
      const { data, error } = await supabase
        .from("ch_channel_state")
        .select("product_id,channel,published_version,published_at,published_hash,payload")
        .eq("channel", ch)
        .not("published_at", "is", null);
      if (error) throw error;
      const ids = (data || []).map((r: any) => r.product_id);
      const { data: prods } = ids.length
        ? await supabase.from("ph_products").select("id,alix_product_id,slug,status").in("id", ids)
        : { data: [] as any[] };
      const byId = Object.fromEntries((prods || []).map((p: any) => [p.id, p]));
      return json(200, {
        channel: ch,
        items: (data || [])
          .filter((r: any) => byId[r.product_id]?.status === "published")
          .map((r: any) => ({
            alix_product_id: byId[r.product_id]?.alix_product_id,
            slug: byId[r.product_id]?.slug,
            version: r.published_version,
            published_at: r.published_at,
            content_hash: r.published_hash,
            content: r.payload,
          })),
      });
    }

    // Opt-in protocol 2 is prepared but locked; existing requests keep their exact live path.
    const protocol2 = url.searchParams.get('protocol') === '2';
    const v2Channel = normalizeChannel(rawChannel);
    let versions: Record<string,string> = {};
    let holds: Record<string,boolean> = {};
    let operatingGate: OperatingGate | null = null;
    if (protocol2) {
      if (!v2Channel || !(SIGNAL_CHANNELS as readonly string[]).includes(v2Channel)) return json(400, { error: 'unsupported_v2_channel' });
      const { data: gate } = await supabase.from('ph_settings').select('value').eq('key', 'ph2_activation').maybeSingle();
      operatingGate = gate?.value as OperatingGate | null;
      if (!liveAllowed(Deno.env.get('PH_SIGNAL_LIVE_ENABLED'), gate?.value as any) || operatingGate?.emergency_stopped !== false || !operatingGate.channels?.[v2Channel] || operatingGate.channels[v2Channel].mode === 'blocked') return json(503, { error: 'product_hub_2_activation_blocked' });
      const { data: versionRows, error: ve } = await supabase.rpc('ph2_versions', { _channel: v2Channel });
      if (ve) throw ve;
      versions = Object.fromEntries((versionRows ?? []).map((r: any) => [r.product_id, r.version]));
      for (let offset=0; ; offset+=250) {
        const { data: channelRows, error: he } = await supabase.from('ph_product_channels').select('id,product_id,channel_code,hold').order('id').range(offset,offset+249);
        if (he) throw he;
        for (const r of channelRows ?? []) if (normalizeChannel(r.channel_code) === v2Channel) holds[r.product_id] = holds[r.product_id] === true || r.hold === true;
        if (!channelRows || channelRows.length < 250) break;
      }
    }
    // Selbst angelegte Webseiten (ph_channels): nur aktive Kanäle, Geräte über ph_product_channels
    let customIds: string[] | null = null;
    if (channel && !activeCol[channel] && !CH_ALLOWED.includes(channel)) {
      const { data: chRow } = await supabase.from("ph_channels").select("code,is_active").eq("code", channel).maybeSingle();
      if (!chRow || !chRow.is_active) return json(404, { error: "unknown channel" });
      const { data: pcs } = await supabase.from("ph_product_channels").select("product_id,status").eq("channel_code", channel);
      customIds = (pcs || []).filter((r: any) => r.status !== "inactive").map((r: any) => r.product_id);
    }

    if (!productId) {
      let q = supabase.from("ph_products").select(`id,${PUBLIC_FIELDS}`).eq("status", "published").order("sort_order");
      if (channel && activeCol[channel]) q = q.eq(activeCol[channel], true);
      if (customIds) q = q.in("id", customIds.length ? customIds : ["00000000-0000-0000-0000-000000000000"]);
      const { data, error } = await q;
      if (error) throw error;
      if (protocol2 && operatingGate?.channels?.[v2Channel ?? '']?.mode === 'pilot') return json(503, { error: 'product_hub_2_pilot_requires_single_product' });
      const rows = ((data || []) as any[]).filter(r => !protocol2 || decidePublication(r,v2Channel ?? '',{hold:holds[r.id]}).desired==='ONLINE');
      const comps = await complianceMap(supabase, rows.map((r) => r.id));
      const trs = await translationMap(supabase, rows.map((r) => r.id), locale);
      return json(200, {
        locale,
        products: rows.map((r) => {
          const { id, ...rest } = applyLocale(withUae(stripPrices(r, channel, noPrices), comps[r.id]), trs[r.id], locale);
          return { ...rest, ...AUTO_PUBLISH, ...(protocol2 ? { product_version: versions[r.id] ?? r.updated_at, publication_state: 'ONLINE' } : {}) };
        }),
      });
    }

    const { data: prod, error: pe } = await supabase.from("ph_products")
      .select(`id,${PUBLIC_FIELDS}`).eq("alix_product_id", productId).maybeSingle();
    if (pe) throw pe;
    if (!prod) return json(404, { error: "not_found" });
    if (protocol2 && !channelAllowed(operatingGate, v2Channel ?? '', (prod as any).id)) return json(503, { error: 'product_hub_2_pilot_scope_blocked' });
    if (protocol2 && decidePublication(prod as any,v2Channel ?? '',{hold:holds[(prod as any).id]}).desired!=='ONLINE') return json(404, {
      error:'not_found', publication_state:'OFFLINE', product_id:(prod as any).alix_product_id,
      product_version:versions[(prod as any).id] ?? (prod as any).updated_at,
    });
    if (customIds && !customIds.includes((prod as any).id)) return json(404, { error: "not_found" });
    // AlixWork ist alleinige Quelle: Offline-Geräte liefern auch einzeln nichts aus.
    if ((prod as any).status !== "published") return json(404, { error: "not_found" });
    if (channel && activeCol[channel] && (prod as any)[activeCol[channel]] !== true) return json(404, { error: "not_found" });
    const comps1 = await complianceMap(supabase, [(prod as any).id]);
    const trs1 = await translationMap(supabase, [(prod as any).id], locale);
    const pubProd = applyLocale(
      withUae(stripPrices(prod as any, channel, noPrices), comps1[(prod as any).id]),
      trs1[(prod as any).id],
      locale,
    );


    if (sub === "media") {
      const { data } = await supabase.from("ph_media")
        .select("url,kind,media_type,title,alt_text,channels,sort_order,is_primary")
        .eq("product_id", (prod as any).id).order("sort_order");
      return json(200, { media: (data || []).filter(m => !channel || (m.channels || []).length === 0 || m.channels.includes(channel)) });
    }
    if (sub === "documents") {
      const { data } = await supabase.from("ph_documents")
        .select("title,doc_type,visibility,language,version,url,channels")
        .eq("product_id", (prod as any).id).eq("visibility", "website");
      return json(200, { documents: (data || []).filter(d => !channel || (d.channels || []).length === 0 || d.channels.includes(channel)) });
    }
    if (sub === "content") {
      const ch = CH_ALLOWED.includes(channel || "") ? channel! : "website";
      const { data } = await supabase.from("ch_channel_state")
        .select("published_version,published_at,published_hash,payload")
        .eq("product_id", (prod as any).id).eq("channel", ch).maybeSingle();
      if (!data?.published_at) return json(404, { error: "not_published" });
      return json(200, {
        channel: ch, version: data.published_version, published_at: data.published_at,
        content_hash: data.published_hash, content: data.payload,
      });
    }

    const { id, ...pub } = pubProd as any;
    return json(200, { product: { ...pub, ...(protocol2 ? { product_version:versions[(prod as any).id] ?? (prod as any).updated_at, publication_state:'ONLINE' } : {}) } });
  } catch (e) {
    return json(500, { error: (e as Error).message });
  }
});
