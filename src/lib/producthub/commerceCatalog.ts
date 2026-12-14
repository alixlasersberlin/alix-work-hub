/**
 * ALIX Commerce – interne Warengruppen-Vorschau (Phase 1 Produktkatalog).
 * Reine, testbare Regeln: Sie lesen nur product_group, categories und name eines Produkts
 * und schlagen eine Haupt-/Untergruppe vor. Nichts wird gespeichert, zusammengeführt oder veröffentlicht.
 */
export const CATALOG_REVIEW = 'Zu prüfen';
export const CATALOG_MAIN_GROUPS = ['Kosmetik & Pflege', 'Studioeinrichtung', 'Hygiene', 'Zubehör & Verbrauchsmaterial', 'Geräte', CATALOG_REVIEW] as const;
export type CatalogMain = (typeof CATALOG_MAIN_GROUPS)[number];

/** Feste Untergruppen in Anzeige-Reihenfolge; „Geräte“ erhält zusätzlich die bestehenden Geräte-Warengruppen. */
export const CATALOG_SUBGROUPS: Record<CatalogMain, readonly string[]> = {
  'Kosmetik & Pflege': ['Farmona Beauty', 'Apis Professional'],
  Studioeinrichtung: ['Stühle', 'Behandlungsstühle', 'Massage', 'Liege', 'Tische & Einrichtung'],
  Hygiene: ['Desinfektion', 'Einwegunterlagen'],
  'Zubehör & Verbrauchsmaterial': ['Needling Dr. Pen', 'Needling RF', 'Ultraschallgel', 'Carboncreme', 'Schutzbrillen', 'Hollywood Secret Pads'],
  Geräte: ['Facial', 'ALIX COOLMOTION', 'Beautygeräte'],
  [CATALOG_REVIEW]: [CATALOG_REVIEW],
};

export type CatalogBasis = 'warengruppe' | 'geraetegruppe' | 'name' | 'kategorie' | 'unklar';
export type CatalogAssignment = {
  main: CatalogMain; sub: string;
  /** true = abgeleiteter Vorschlag (Name/Kategorie) oder unklarer Fall; false = direkte Übernahme der Warengruppe. */
  suggested: boolean; basis: CatalogBasis; reason: string;
};
export type CatalogSource = { name?: string | null; product_group?: string | null; categories?: unknown };

/** Vergleichsschlüssel: getrimmt, Leerraum zusammengefasst, Groß-/Kleinschreibung ignoriert. */
export const normalizeText = (v: unknown): string =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de') : '';

const TECHNICAL_TAGS = new Set(['sku leer abgleich', 'nicht kategorisiert', 'nicht zugeordnet']);
/** Technische Shopify-Tags und fremde Kategoriepfade („A > B > C“) sind nie eine Shopgruppe. */
export const isTechnicalOrForeign = (v: unknown): boolean => {
  const n = normalizeText(v);
  return !n || TECHNICAL_TAGS.has(n) || n.includes('>');
};

const target = (main: CatalogMain, sub: string) => ({ main, sub });
/** Warengruppen/Kategorien, die eindeutig einer Shop-Untergruppe entsprechen (Schlüssel normalisiert). */
const DIRECT: Record<string, { main: CatalogMain; sub: string }> = {
  'farmona beauty': target('Kosmetik & Pflege', 'Farmona Beauty'),
  'apis professional': target('Kosmetik & Pflege', 'Apis Professional'),
  'stühle': target('Studioeinrichtung', 'Stühle'),
  'behandlungstühle': target('Studioeinrichtung', 'Behandlungsstühle'),
  'behandlungsstühle': target('Studioeinrichtung', 'Behandlungsstühle'),
  massage: target('Studioeinrichtung', 'Massage'),
  liege: target('Studioeinrichtung', 'Liege'),
  studioeinrichtung: target('Studioeinrichtung', 'Tische & Einrichtung'),
  desinfektion: target('Hygiene', 'Desinfektion'),
  'needling dr. pen': target('Zubehör & Verbrauchsmaterial', 'Needling Dr. Pen'),
  'needling rf': target('Zubehör & Verbrauchsmaterial', 'Needling RF'),
  ultraschallgel: target('Zubehör & Verbrauchsmaterial', 'Ultraschallgel'),
  carboncreme: target('Zubehör & Verbrauchsmaterial', 'Carboncreme'),
  facial: target('Geräte', 'Facial'),
};
const DEVICE_CATEGORY = 'alix lasers eu';

/** Namensregeln in fester Reihenfolge – Behandlungsstuhl steht bewusst vor Massage. */
const NAME_RULES: { test: RegExp; main: CatalogMain; sub: string }[] = [
  { test: /\balix coolmotion\b/, ...target('Geräte', 'ALIX COOLMOTION') },
  { test: /\balix g15 pro\b/, ...target('Geräte', 'Beautygeräte') },
  { test: /\bhollywood secret pad/, ...target('Zubehör & Verbrauchsmaterial', 'Hollywood Secret Pads') },
  { test: /schutzbrille/, ...target('Zubehör & Verbrauchsmaterial', 'Schutzbrillen') },
  { test: /behandlungsstuhl/, ...target('Studioeinrichtung', 'Behandlungsstühle') },
  { test: /massagetisch|massagesessel/, ...target('Studioeinrichtung', 'Massage') },
  { test: /einweg-unterlage|einweg-vliesunterlage/, ...target('Hygiene', 'Einwegunterlagen') },
];

const categoryList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : []);

export function catalogAssignment(p: CatalogSource): CatalogAssignment {
  const group = typeof p.product_group === 'string' ? p.product_group.trim().replace(/\s+/g, ' ') : '';
  const groupKey = normalizeText(group);
  const categories = categoryList(p.categories);
  const groupUsable = !isTechnicalOrForeign(group);

  const direct = groupUsable ? DIRECT[groupKey] : undefined;
  if (direct) return { ...direct, suggested: false, basis: 'warengruppe', reason: `Warengruppe „${group}“` };
  if (groupUsable && categories.some(c => normalizeText(c) === DEVICE_CATEGORY))
    return { main: 'Geräte', sub: group, suggested: false, basis: 'geraetegruppe', reason: `Bestehende Geräte-Warengruppe „${group}“` };

  const name = normalizeText(p.name);
  const byName = name ? NAME_RULES.find(r => r.test.test(name)) : undefined;
  if (byName) return { main: byName.main, sub: byName.sub, suggested: true, basis: 'name', reason: 'Vorschlag aus dem Produktnamen' };

  const hits = new Map<string, { main: CatalogMain; sub: string; label: string }>();
  for (const c of categories) {
    if (isTechnicalOrForeign(c)) continue;
    const hit = DIRECT[normalizeText(c)];
    if (hit) hits.set(`${hit.main}|${hit.sub}`, { ...hit, label: c.trim() });
  }
  if (hits.size === 1) {
    const [hit] = hits.values();
    return { main: hit.main, sub: hit.sub, suggested: true, basis: 'kategorie', reason: `Vorschlag aus der Kategorie „${hit.label}“` };
  }
  return {
    main: CATALOG_REVIEW, sub: CATALOG_REVIEW, suggested: true, basis: 'unklar',
    reason: hits.size > 1 ? 'Mehrere mögliche Kategorien – bitte einzeln prüfen' : 'Keine eindeutige Warengruppe, Kategorie oder Namensregel',
  };
}

export type CatalogTreeNode = { main: CatalogMain; count: number; suggested: number; subs: { sub: string; count: number; suggested: number }[] };

/** Trefferzahlen je Haupt- und Untergruppe über alle übergebenen Zuordnungen; feste Untergruppen erscheinen auch mit 0. */
export function catalogTree(assignments: Pick<CatalogAssignment, 'main' | 'sub' | 'suggested'>[]): CatalogTreeNode[] {
  return CATALOG_MAIN_GROUPS.map(main => {
    const fixed = CATALOG_SUBGROUPS[main];
    const counts = new Map<string, { count: number; suggested: number }>(fixed.map(s => [s, { count: 0, suggested: 0 }]));
    for (const a of assignments) {
      if (a.main !== main) continue;
      const entry = counts.get(a.sub) ?? { count: 0, suggested: 0 };
      entry.count += 1; if (a.suggested) entry.suggested += 1;
      counts.set(a.sub, entry);
    }
    const extra = [...counts.keys()].filter(s => !fixed.includes(s)).sort((a, b) => a.localeCompare(b, 'de'));
    const subs = [...fixed, ...extra].map(sub => ({ sub, ...counts.get(sub)! }));
    return { main, count: subs.reduce((n, s) => n + s.count, 0), suggested: subs.reduce((n, s) => n + s.suggested, 0), subs };
  });
}

/** Normalisierte Namen, die bei mehr als einem Produkt vorkommen; leere Namen werden ignoriert. */
export function duplicateNames(products: { name?: string | null }[]): Set<string> {
  const seen = new Map<string, number>();
  for (const p of products) { const key = normalizeText(p.name); if (key) seen.set(key, (seen.get(key) ?? 0) + 1); }
  return new Set([...seen].filter(([, n]) => n > 1).map(([key]) => key));
}
