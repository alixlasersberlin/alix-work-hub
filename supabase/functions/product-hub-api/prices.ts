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


export function stripPrices<T extends Record<string, unknown>>(row: T, channel?: string | null, noPrices = false): T {
  if (!row) return row;
  const out: Record<string, unknown> = { ...row };
  // Beauty prices are disabled site-wide; keep internal prices untouched.
  if (noPrices || channel === "beautyco") {
    for (const f of ALL_PRICE_FIELDS) delete out[f];
    if (channel === "beautyco") out.price_public = false;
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
    if (code === "beautyco") continue;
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
    const special = typeof p.special_price === "number" && Number.isFinite(p.special_price) && p.special_price > 0 ? conv(p.special_price) : null;
    pub[code] = {
      currency: p.currency, vat_rate: vat,
      uvp: special ? null : conv(p.uvp),
      special_price: special,
      display_price: special || conv(p.uvp),
      price_label: special ? "Sonderpreis" : "UVP",
      vk_min: conv(eff(p.vk_min_mode, p.vk_min_value)),
      vk_max: conv(eff(p.vk_max_mode, p.vk_max_value)),
      promo_active: p.promo_active === true,
      promo_name: p.promo_active === true ? (p.promo_name || null) : null,
    };
  }
  out.prices = pub;
  delete out.price_countries;

  const hasSpecial = Object.values(pub).some((p: any) => p.special_price !== null);
  if (hasSpecial) delete out.price_uvp;
  if (row.price_public !== true) {
    for (const f of PRICE_FIELDS) delete out[f];
  }
  // Je Kanal entscheidet die Preisfreigabe des eigenen Landes, nicht die deutsche Sammelfreigabe.
  const country = channel ? CHANNEL_COUNTRY[channel] : undefined;
  if (country) out.price_public = country in pub;
  return out as T;
}

