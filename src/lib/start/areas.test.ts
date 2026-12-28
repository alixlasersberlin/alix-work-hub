import { describe, expect, it } from 'vitest';
import { navItems } from '@/lib/nav/navItems';
import {
  AREAS, AREA_IDS, AREA_OF_GROUP, AREA_OF_SUBGROUP, areaNavForRoles, areasOfPath, canOpenArea,
  filterNavByRoles, leafPaths, assignedArea,
} from './areas';

const ROLE_SETS: string[][] = [
  ['Super Admin'], ['Admin'], ['Auftragsverwaltung'], ['Order'], ['Tourenplanung'], ['Finance'],
  ['Buchhaltung Admin'], ['Buchhaltung EU'], ['Buchhaltung CH'], ['FIBU LIGHT'], ['QM'], ['Technik'],
  ['Service'], ['Kundenservice'], ['Vertrieb'], ['Angebotsersteller'], ['Österreich'], ['Read Only'],
  ['Marketing'], ['Medical'], ['Geschäftsführung'], ['Lieferant'], ['Mediapaket'], ['CMR'], ['License Manager'],
  ['Auftragsverwaltung', 'Finanzierungen', 'Katalog', 'Order', 'QM', 'Reparaturannahme', 'SACHBEARBEITUNG', 'Tourenplanung'],
];

describe('Arbeitsbereiche – Vollständigkeit der Menüzuordnung', () => {
  it('ordnet jede Hauptgruppe genau einem Bereich zu', () => {
    for (const g of navItems) expect(AREA_OF_GROUP[g.label], `Hauptgruppe ${g.label}`).toBeDefined();
    expect(Object.keys(AREA_OF_GROUP).sort()).toEqual(navItems.map(g => g.label).sort());
  });

  it('kennt jede abweichend zugeordnete Untergruppe im echten Menü', () => {
    for (const key of Object.keys(AREA_OF_SUBGROUP)) {
      const [top, child] = key.split(' › ');
      const group = navItems.find(g => g.label === top);
      expect(group?.children?.some(c => c.label === child), key).toBe(true);
    }
  });

  it('ordnet jeden Eintrag der ersten Unterebene einem der fünf Bereiche zu', () => {
    for (const g of navItems) for (const c of g.children ?? []) expect(AREA_IDS).toContain(assignedArea(g.label, c.label));
  });

  it.each(ROLE_SETS)('verliert für %j keinen Menüpunkt und fügt keinen hinzu', (...roles) => {
    const classic = leafPaths(filterNavByRoles(navItems, roles)).sort();
    const viaAreas = AREA_IDS.flatMap(a => leafPaths(areaNavForRoles(a, roles))).sort();
    expect(viaAreas).toEqual(classic);
  });
});

describe('Arbeitsbereiche – Zugriff', () => {
  it('Administration nur für echte Super Admins, nie während Rollen laden', () => {
    expect(canOpenArea('administration', ['Super Admin'], true)).toBe(true);
    expect(canOpenArea('administration', ['Super Admin'], false)).toBe(false);
    expect(canOpenArea('administration', ['Admin'], true)).toBe(false);
    expect(canOpenArea('administration', [], true)).toBe(false);
    expect(canOpenArea('administration', null, true)).toBe(false);
    expect(areaNavForRoles('administration', ['Admin'])).toEqual([]);
  });

  it('gesperrt, solange Rollen fehlen (fail closed)', () => {
    for (const a of AREA_IDS) {
      expect(canOpenArea(a, [], true)).toBe(false);
      expect(canOpenArea(a, ['Admin'], false)).toBe(false);
    }
  });

  it('Admin behält bisherige Operation-Funktionen in der Auftragsverwaltung', () => {
    const paths = leafPaths(areaNavForRoles('auftraege', ['Admin']));
    expect(paths).toContain('/operation/auslieferungsfreigabe');
    expect(leafPaths(areaNavForRoles('administration', ['Super Admin']))).toContain('/operation/auslieferungsfreigabe');
  });

  it('öffnet Bereiche nur bei bestehenden Rechten', () => {
    expect(canOpenArea('buchhaltung', ['Buchhaltung EU'], true)).toBe(true);
    expect(canOpenArea('mdr', ['QM'], true)).toBe(true);
    expect(canOpenArea('service', ['Technik'], true)).toBe(true);
    expect(leafPaths(areaNavForRoles('buchhaltung', ['Technik']))).not.toContain('/finance/rechnungen');
    expect(leafPaths(areaNavForRoles('buchhaltung', ['Angebotsersteller']))).not.toContain('/finance/mahnwesen');
  });

  it('erkennt den Bereich einer geöffneten Seite', () => {
    expect(areasOfPath('/finance/mahnwesen', ['Super Admin'])).toEqual(['buchhaltung']);
    expect(areasOfPath('/tickets/kalender', ['Super Admin'])).toContain('service');
    expect(areasOfPath('/iso', ['Super Admin'])).toContain('mdr');
    expect(areasOfPath('/bereich/service', [])).toEqual(['service']);
    expect(areasOfPath('/unbekannt', ['Super Admin'])).toEqual([]);
    expect(areasOfPath('/finance/mahnwesen', ['Technik'])).toEqual([]);
  });
});

describe('Arbeitsbereiche – persönliche Einzelfreigaben', () => {
  const grants = new Set(['/finance/rechnungen', '/tickets']);
  it('zeigt mit Einzelfreigaben nur die freigegebenen Einträge', () => {
    const all = AREA_IDS.flatMap(a => leafPaths(areaNavForRoles(a, ['Admin'], { grants })));
    const gated = all.filter(p => !leafPaths(navItems.filter(g => !g.children?.length)).includes(p));
    expect(new Set(gated)).toEqual(grants);
    expect(canOpenArea('mdr', ['Admin'], true, { grants: new Set(['/finance/rechnungen']) })).toBe(false);
  });
  it('lässt ohne hinterlegte Freigaben das Rollenmenü unverändert', () => {
    expect(leafPaths(filterNavByRoles(navItems, ['Order'], { grants: null }))).toEqual(leafPaths(filterNavByRoles(navItems, ['Order'])));
  });
  it('gibt Administration auch mit Freigaben nie ohne Super Admin frei', () => {
    expect(canOpenArea('administration', ['Admin'], true, { grants: new Set(['/operation/systemwartung']) })).toBe(false);
  });
});

describe('Startkarten – freigegebene Reihenfolge, Texte und Farben', () => {
  it('zeigt genau die fünf freigegebenen Karten', () => {
    expect(AREAS.map(a => [a.title, a.description, a.bg, a.iconColor, a.textColor, a.divider])).toEqual([
      ['Auftragsverwaltung', 'Kunden, Angebote, Aufträge und Lieferungen', '#153E75', '#93c5fd', '#c6dcf8', '#416394'],
      ['Buchhaltung', 'Rechnungen, Zahlungen, Mahnungen und Inkasso', '#135344', '#a7f3d0', '#c6e8df', '#41766a'],
      ['Service', 'Technik, Reparaturen, Wartung und Support', '#914512', '#fed7aa', '#ffdfc2', '#ae7046'],
      ['MDR / CE', 'Qualitätsmanagement, Zertifizierung und Regulatory Affairs', '#50317E', '#ddd6fe', '#e1d5f8', '#785da0'],
      ['Administration', 'Systemverwaltung, Einstellungen und Berechtigungen', '#303640', '#d1d5db', '#cbd5e1', '#555c66'],
    ]);
  });
});
