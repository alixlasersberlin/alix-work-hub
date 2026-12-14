import { describe, it, expect } from 'vitest';
import { catalogAssignment, catalogTree, duplicateNames, isTechnicalOrForeign, normalizeText, CATALOG_REVIEW } from './commerceCatalog';
import { buildCommerceRows, filterCommerceRows, summarizeCommerce, EMPTY_FILTERS, type CommerceData, type CommerceProduct } from './commerceReadiness';

const WAX = 'Gesundheit & Schönheit > Körperpflege > Rasieren & Trimmen > Haarentfernung > Waxing-Sets & Zubehör';
const at = (name: string, product_group: string | null, categories: string[] = []) => catalogAssignment({ name, product_group, categories });
const where = (name: string, product_group: string | null, categories: string[] = []) => { const a = at(name, product_group, categories); return [a.main, a.sub, a.suggested]; };

describe('Warengruppen-Vorschau: Zuordnung', () => {
  it('übernimmt bekannte Warengruppen direkt, ohne Vorschlagskennzeichen', () => {
    expect(where('Abschminkmilch 500 ml', 'Farmona Beauty', ['Farmona Beauty'])).toEqual(['Kosmetik & Pflege', 'Farmona Beauty', false]);
    expect(where('Algenmaske', 'Apis Professional')).toEqual(['Kosmetik & Pflege', 'Apis Professional', false]);
    expect(where('Friseurstuhl D026', 'Stühle', ['Sitzhocker', 'Stühle'])).toEqual(['Studioeinrichtung', 'Stühle', false]);
    expect(where('Kosmetikstuhl Eclipse', 'Behandlungstühle')).toEqual(['Studioeinrichtung', 'Behandlungsstühle', false]);
    expect(where('Massageliege 684', ' massage ')).toEqual(['Studioeinrichtung', 'Massage', false]);
    expect(where('Kosmetikliege 819A', 'Liege')).toEqual(['Studioeinrichtung', 'Liege', false]);
    expect(where('Empfangstheke', 'Studioeinrichtung')).toEqual(['Studioeinrichtung', 'Tische & Einrichtung', false]);
    expect(where('Desinfektionsspray', 'Desinfektion')).toEqual(['Hygiene', 'Desinfektion', false]);
    expect(where('12 Pin Nadelaufsatz', 'Needling Dr. Pen', ['Nicht kategorisiert', 'SKU Leer Abgleich'])).toEqual(['Zubehör & Verbrauchsmaterial', 'Needling Dr. Pen', false]);
    expect(where('Wapozon D-09', 'Facial', ['Facial'])).toEqual(['Geräte', 'Facial', false]);
  });
  it('führt bestehende Geräte-Warengruppen als eigene Untergruppe unter Geräte', () => {
    expect(where('Alix Apex', 'Alexandritlaser', ['Alix Lasers EU'])).toEqual(['Geräte', 'Alexandritlaser', false]);
    expect(where('Aesthéra', 'Facial', ['Alix Lasers EU'])).toEqual(['Geräte', 'Facial', false]);
  });
  it('ordnet ALIX COOLMOTION, ALIX G15 PRO, Pads und Schutzbrillen per Name zu – nie über den fremden Kategoriepfad', () => {
    expect(where('ALIX COOLMOTION 12', `${WAX} > Vor- & Nach-Wachspflege`, [`${WAX} > Vor- & Nach-Wachspflege`, 'SKU Leer Abgleich'])).toEqual(['Geräte', 'ALIX COOLMOTION', true]);
    expect(where('ALIX G15 PRO', 'Beauty', [])).toEqual(['Geräte', 'Beautygeräte', true]);
    expect(where('ALIX G15 PRO', 'Beauty Geräte', ['Beauty Geräte', 'Heimwerkerbedarf > Werkzeuge > Schlagschrauber'])).toEqual(['Geräte', 'Beautygeräte', true]);
    expect(where('Hollywood Secret Pad - 50 Stück', WAX, [WAX, 'SKU Leer Abgleich'])).toEqual(['Zubehör & Verbrauchsmaterial', 'Hollywood Secret Pads', true]);
    expect(where('Laser Schutzbrille CE geprüft', 'Wirtschaft & Industrie > Arbeitsschutzausrüstung > Schutzbrillen', ['Gerätezubehör', 'Zubehör'])).toEqual(['Zubehör & Verbrauchsmaterial', 'Schutzbrillen', true]);
  });
  it('löst „Nicht kategorisiert“ und „Nicht zugeordnet“ über Namen auf – Behandlungsstuhl vor Massage', () => {
    expect(where('Alix  Behandlungsstuhl, schwarz', 'Nicht kategorisiert', ['Behandlungstühle', 'Kosmetikstühle', 'Massage', 'Nicht kategorisiert', 'Studioeinrichtung'])).toEqual(['Studioeinrichtung', 'Behandlungsstühle', true]);
    expect(where('Behandlungsstuhl mit Massagetisch-Funktion', 'Nicht kategorisiert')).toEqual(['Studioeinrichtung', 'Behandlungsstühle', true]);
    expect(where('Zusammenklappbarer Massagetisch aus Holz', 'Nicht zugeordnet')).toEqual(['Studioeinrichtung', 'Massage', true]);
    expect(where('Massagesessel Classic 305 Blau', 'Nicht kategorisiert', ['Massage', 'Nicht kategorisiert'])).toEqual(['Studioeinrichtung', 'Massage', true]);
    expect(where('Einweg-Unterlage aus Zellstoff', 'Nicht kategorisiert', ['Desinfektion', 'Nicht kategorisiert'])).toEqual(['Hygiene', 'Einwegunterlagen', true]);
    expect(where('Einweg-Vliesunterlage, laminiert', null, ['Desinfektion'])).toEqual(['Hygiene', 'Einwegunterlagen', true]);
  });
  it('nutzt sonst nur eine eindeutige Kategorie und kennzeichnet sie als Vorschlag', () => {
    expect(where('Carbon Cream 300ML', 'Nicht kategorisiert', ['Carboncreme', 'Nicht kategorisiert', 'Zubehör'])).toEqual(['Zubehör & Verbrauchsmaterial', 'Carboncreme', true]);
    expect(where('Enzympeeling,200 ml', 'Nicht kategorisiert', ['Farmona Beauty', 'Nicht kategorisiert'])).toEqual(['Kosmetik & Pflege', 'Farmona Beauty', true]);
    expect(at('Enzympeeling', 'Nicht kategorisiert', ['Farmona Beauty']).basis).toBe('kategorie');
  });
  it('meldet unklare Fälle als „Zu prüfen“ statt zu raten', () => {
    expect(where('Unbekanntes Teil', 'Nicht kategorisiert', ['Massage', 'Liege'])).toEqual([CATALOG_REVIEW, CATALOG_REVIEW, true]);
    expect(where('3 in 1 LED-Rotlichttherapiegerät', 'RF Rotlicht-Schönheitsgerät', ['Beauty Home', 'SKU Leer Abgleich', 'Zubehör'])).toEqual([CATALOG_REVIEW, CATALOG_REVIEW, true]);
    expect(where('', null, [])).toEqual([CATALOG_REVIEW, CATALOG_REVIEW, true]);
    expect(where('Ding', '   ', null as any)).toEqual([CATALOG_REVIEW, CATALOG_REVIEW, true]);
    expect(where('Ding', 'SKU Leer Abgleich', ['SKU Leer Abgleich'])).toEqual([CATALOG_REVIEW, CATALOG_REVIEW, true]);
  });
  it('verwendet technische Tags und fremde Kategoriepfade nie als Shopgruppe', () => {
    for (const v of ['SKU Leer Abgleich', ' sku leer  abgleich ', 'Nicht kategorisiert', 'Nicht zugeordnet', WAX, '', null]) expect(isTechnicalOrForeign(v)).toBe(true);
    expect(isTechnicalOrForeign('Massage')).toBe(false);
    // Fremder Pfad als Warengruppe trotz Gerätekategorie: keine Untergruppe mit Pfadnamen.
    const a = at('Sonderteil', WAX, ['Alix Lasers EU', WAX]);
    expect(a.sub).not.toContain('>');
    expect(a.main).toBe(CATALOG_REVIEW);
  });
});

describe('Warengruppen-Vorschau: Trefferzahlen', () => {
  it('zählt je Haupt- und Untergruppe, zeigt feste Untergruppen auch mit 0 und sortiert Geräte-Untergruppen', () => {
    const tree = catalogTree([
      at('A', 'Farmona Beauty'), at('B', 'Farmona Beauty'), at('C', 'Massage'),
      at('ALIX COOLMOTION', WAX), at('Z', 'Twin System', ['Alix Lasers EU']), at('Y', 'Diodenlaser', ['Alix Lasers EU']), at('?', null),
    ]);
    const node = (m: string) => tree.find(n => n.main === m)!;
    expect(tree.map(n => [n.main, n.count])).toEqual([['Kosmetik & Pflege', 2], ['Studioeinrichtung', 1], ['Hygiene', 0], ['Zubehör & Verbrauchsmaterial', 0], ['Geräte', 3], [CATALOG_REVIEW, 1]]);
    expect(node('Kosmetik & Pflege').subs).toEqual([{ sub: 'Farmona Beauty', count: 2, suggested: 0 }, { sub: 'Apis Professional', count: 0, suggested: 0 }]);
    expect(node('Geräte').subs.map(s => s.sub)).toEqual(['Facial', 'ALIX COOLMOTION', 'Beautygeräte', 'Diodenlaser', 'Twin System']);
    expect(node('Geräte').suggested).toBe(1);
    expect(tree.reduce((n, g) => n + g.count, 0)).toBe(7);
  });
});

describe('Prüffilter: Namensgleichheit und Artikelnummern', () => {
  it('normalisiert Namen (trim, Leerraum, Groß-/Kleinschreibung) und ignoriert leere Werte', () => {
    expect(normalizeText('  ALIX   G15\tPro ')).toBe('alix g15 pro');
    const dup = duplicateNames([{ name: 'ALIX G15 PRO' }, { name: ' alix  g15 pro ' }, { name: 'Einzeln' }, { name: '' }, { name: '   ' }, { name: null }, {}]);
    expect([...dup]).toEqual(['alix g15 pro']);
  });
  const product = (over: Partial<CommerceProduct>): CommerceProduct => ({ id: 'x', name: 'N', sku: 'S', status: 'draft', product_group: 'Massage', categories: ['Massage'], source_product_id: null, price_public: false, de_price: null, ...over });
  const data: CommerceData = {
    products: [
      product({ id: 'a', name: 'Massageliege  Weiß', sku: 'M-1' }),
      product({ id: 'b', name: ' massageliege weiß ', sku: 'm-1 ' }),
      product({ id: 'c', name: '', sku: '' }),
      product({ id: 'd', name: '  ', sku: '  ', product_group: 'Nicht zugeordnet', categories: [] }),
      product({ id: 'e', name: 'Mit Varianten', sku: 'V-0' }),
      product({ id: 'f', name: 'Abschminkmilch', sku: 'F-1', product_group: 'Farmona Beauty', categories: ['Farmona Beauty'] }),
    ],
    channels: [], compliance: [], media: [],
    variants: [
      { id: 'v1', product_id: 'e', sku: 'V-1', price_net: 1, active: true },
      { id: 'v2', product_id: 'e', sku: ' ', price_net: 1, active: true },
      { id: 'v3', product_id: 'f', sku: 'v-1', price_net: 1, active: true },
    ],
  };
  const rows = buildCommerceRows(data);
  const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterCommerceRows(rows, { ...EMPTY_FILTERS, ...f }).map(r => r.product.id);

  it('filtert Namensgleichheit, ohne leere Namen als gleich zu werten', () => {
    expect(ids({ name: 'doppelt' })).toEqual(['a', 'b']);
  });
  it('filtert fehlende und doppelte Artikelnummern einschließlich Varianten', () => {
    expect(ids({ sku: 'fehlt' })).toEqual(['c', 'd']);
    expect(ids({ sku: 'variante' })).toEqual(['e']);
    expect(ids({ sku: 'fehlt_gesamt' })).toEqual(['c', 'd', 'e']);
    expect(ids({ sku: 'doppelt' })).toEqual(['a', 'b', 'e', 'f']); // m-1 doppelt; V-1 in Varianten zweier Produkte
  });
  it('verknüpft Haupt- und Untergruppe und lässt eine Untergruppe ohne Hauptgruppe unberücksichtigt', () => {
    expect(ids({ haupt: 'Studioeinrichtung' })).toEqual(['a', 'b', 'c', 'e']);
    expect(ids({ haupt: 'Studioeinrichtung', unter: 'Massage' })).toEqual(['a', 'b', 'c', 'e']);
    expect(ids({ haupt: 'Kosmetik & Pflege', unter: 'Massage' })).toEqual([]);
    expect(ids({ unter: 'Massage' })).toHaveLength(6);
    expect(ids({ haupt: CATALOG_REVIEW })).toEqual(['d']);
    expect(ids({ zuordnung: 'vorschlag' })).toEqual(['d']);
    expect(ids({ zuordnung: 'direkt' })).toHaveLength(5);
  });
  it('lässt die Preis-/MwSt.-Prüfung unverändert und zählt die neuen Prüfpunkte', () => {
    const s = summarizeCommerce(rows);
    expect([s.skuMissing, s.variantSkuMissing, s.duplicateSku, s.nameDuplicate, s.catalogSuggested, s.vatMissing]).toEqual([2, 1, 4, 2, 1, 6]);
    expect(rows.every(r => r.ready === false && r.salesMode === 'blocked')).toBe(true);
  });
});
