import { BarChart3, BellRing, ClipboardList, Landmark, Receipt, ShieldCheck, FileText, FolderOpen, LayoutGrid, Package, ShoppingCart, Truck, Users, type LucideIcon } from 'lucide-react';
import type { AreaId } from './areas';

/** Reine Darstellungsgruppierung der Bereichsseiten: Kategorie → Gruppentitel. Vergibt keine Rechte. */
const CATEGORIES: Partial<Record<AreaId, [string, string[]][]>> = {
  auftraege: [
    ['Kunden & Vertrieb', ['VERTRIEB', 'VERKAUF › KUNDEN', 'KONTAKT › ALIX i-COM', 'KONTAKT › BEWERTUNGEN', 'OPERATIONS › BERATUNG', 'OPERATIONS › CMR']],
    ['Angebote', ['VERKAUF › ANGEBOTE', 'VERKAUF › KATALOG', 'VERKAUF › BONITÄT & FINANZIERUNG']],
    ['Aufträge', ['VERKAUF › AUFTRÄGE', 'VERKAUF › AUFTRAGS STATUS', 'MAGIC STATUS', 'ALIX AI DIENSTE', 'DASHBOARDS', 'BUCHHALTUNG › PROVISION MITARBEITER']],
    ['Artikel & Produkte', ['VERKAUF › ARTIKEL', 'ARTIKEL & PRODUKTE', 'PRODUCT HUB']],
    ['Einkauf & Lager', ['EINKAUF › BESTELLWESEN', 'OPERATIONS › PRODUKTION & BESCHAFFUNG', 'LAGER & WERKSTATT › LAGERVERWALTUNG']],
    ['Lieferung & Termine', ['TOURENPLANUNG', 'TOURENPLANUNG › ALIX DISPATCH CENTER', 'TOURENPLANUNG › VERSAND', 'TEAMKALENDER']],
    ['Dokumente & Medien', ['ALIXDOCS', 'OPERATIONS › DOKUMENTE & SIGNATUREN', 'OPERATIONS', 'OPERATIONS › SOCIAL MEDIA', 'OPERATIONS › LIZENZMANAGEMENT']],
  ],
  buchhaltung: [
    ['Rechnungen & Raten', ['BUCHHALTUNG › RECHNUNGEN', 'BUCHHALTUNG › ANZAHLUNGEN', 'BUCHHALTUNG › RATENZAHLER', 'BUCHHALTUNG › FIBU LIGHT']],
    ['Zahlungen & Bank', ['BUCHHALTUNG › BANK & KONTOAUSZÜGE', 'BUCHHALTUNG › KASSENBUCH & JOURNAL']],
    ['Mahnwesen & Inkasso', ['BUCHHALTUNG › MAHNUNGEN', 'BUCHHALTUNG › ANWALTSFÄLLE', 'GERÄTESPERREN']],
    ['Auswertungen', ['BUCHHALTUNG › DASHBOARD', 'BUCHHALTUNG › STATISTIK', 'ALIX AI DIENSTE']],
    ['Prüfung & Nachweise', ['REVISION', 'OPERATIONS › GOBD COMPLIANCE']],
  ],
};

/** Symbol je Kategorie, wie im Seitenmenü. */
const ICONS: Record<string, LucideIcon> = {
  'Kunden & Vertrieb': Users, 'Angebote': FileText, 'Aufträge': ClipboardList, 'Artikel & Produkte': Package,
  'Einkauf & Lager': ShoppingCart, 'Lieferung & Termine': Truck, 'Dokumente & Medien': FolderOpen,
  'Rechnungen & Raten': Receipt, 'Zahlungen & Bank': Landmark, 'Mahnwesen & Inkasso': BellRing, 'Auswertungen': BarChart3, 'Prüfung & Nachweise': ShieldCheck,
};
export const categoryIcon = (name: string | null): LucideIcon => (name && ICONS[name]) || LayoutGrid;

export const OTHER_CATEGORY = 'Weitere Funktionen';

/** Ordnet Gruppen in feste Kategorien; innerhalb alphabetisch, Unbekanntes unter „Weitere Funktionen“. Ohne Zuordnung: eine Kategorie ohne Namen. */
export function categorize<T extends { title: string }>(area: AreaId, sections: T[]): { name: string | null; sections: T[] }[] {
  const sorted = [...sections].sort((a, b) => a.title.localeCompare(b.title, 'de', { sensitivity: 'base', numeric: true }));
  const defs = CATEGORIES[area];
  if (!defs) return [{ name: null, sections: sorted }];
  const out = defs.map(([name, titles]) => ({ name, sections: sorted.filter(s => titles.includes(s.title)) }));
  const known = new Set(defs.flatMap(d => d[1]));
  out.push({ name: OTHER_CATEGORY, sections: sorted.filter(s => !known.has(s.title)) });
  return out.filter(c => c.sections.length > 0);
}
