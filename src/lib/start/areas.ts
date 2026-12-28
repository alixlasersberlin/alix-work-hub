import { BriefcaseBusiness, Wallet, Wrench, ShieldCheck, Settings, type LucideIcon } from 'lucide-react';
import { navItems, type NavChild, type NavItem } from '@/lib/nav/navItems';

/**
 * Zentrale Zuordnung des bestehenden Menüs zu den fünf Arbeitsbereichen.
 * Jede Hauptgruppe gehört genau einem Bereich; einzelne Untergruppen können
 * abweichend zugeordnet werden. Rechte werden hier nie vergeben – es wird
 * ausschließlich gefiltert, was die bestehenden Rollen bereits erlauben.
 */
export type AreaId = 'auftraege' | 'buchhaltung' | 'service' | 'mdr' | 'administration';

export interface AreaDef {
  id: AreaId;
  title: string;
  short: string;
  description: string;
  icon: LucideIcon;
  bg: string;
  iconColor: string;
  textColor: string;
  divider: string;
}

export const AREAS: AreaDef[] = [
  { id: 'auftraege', title: 'Auftragsverwaltung', short: 'Aufträge', description: 'Kunden, Angebote, Aufträge und Lieferungen', icon: BriefcaseBusiness, bg: '#153E75', iconColor: '#93c5fd', textColor: '#c6dcf8', divider: '#416394' },
  { id: 'buchhaltung', title: 'Buchhaltung', short: 'Buchhaltung', description: 'Rechnungen, Zahlungen, Mahnungen und Inkasso', icon: Wallet, bg: '#135344', iconColor: '#a7f3d0', textColor: '#c6e8df', divider: '#41766a' },
  { id: 'service', title: 'Service', short: 'Service', description: 'Technik, Reparaturen, Wartung und Support', icon: Wrench, bg: '#914512', iconColor: '#fed7aa', textColor: '#ffdfc2', divider: '#ae7046' },
  { id: 'mdr', title: 'MDR / CE', short: 'MDR / CE', description: 'Qualitätsmanagement, Zertifizierung und Regulatory Affairs', icon: ShieldCheck, bg: '#50317E', iconColor: '#ddd6fe', textColor: '#e1d5f8', divider: '#785da0' },
  { id: 'administration', title: 'Administration', short: 'Administration', description: 'Systemverwaltung, Einstellungen und Berechtigungen', icon: Settings, bg: '#303640', iconColor: '#d1d5db', textColor: '#cbd5e1', divider: '#555c66' },
];

export const AREA_IDS = AREAS.map(a => a.id);
export const isAreaId = (v: unknown): v is AreaId => typeof v === 'string' && (AREA_IDS as string[]).includes(v);
export const areaDef = (id: AreaId) => AREAS.find(a => a.id === id)!;
export const SUPER_ADMIN = 'Super Admin';

/** Hauptgruppe (Label im Menü) → Arbeitsbereich. Jede Hauptgruppe muss hier stehen. */
export const AREA_OF_GROUP: Record<string, AreaId> = {
  'REVISION': 'buchhaltung',
  'VERTRIEB': 'auftraege',
  'GERÄTESPERREN': 'buchhaltung',
  'MAGIC STATUS': 'auftraege',
  'DASHBOARDS': 'auftraege',
  'ALIXDOCS': 'auftraege',
  'ALIX AI DIENSTE': 'service',
  'TEAMKALENDER': 'auftraege',
  'TICKETS': 'service',
  'CAPA 2.0 COCKPIT': 'mdr',
  'KONTAKT': 'auftraege',
  'CUSTOMER CARE': 'service',
  'VERKAUF': 'auftraege',
  'EINKAUF': 'auftraege',
  'LAGER & WERKSTATT': 'auftraege',
  'TOURENPLANUNG': 'auftraege',
  'BUCHHALTUNG': 'buchhaltung',
  'ALIX CONNECT': 'administration',
  'PRODUCT HUB': 'auftraege',
  'ARTIKEL & PRODUKTE': 'auftraege',
  'OPERATIONS': 'administration',
};

/** Abweichende Zuordnung einzelner Einträge der ersten Unterebene: "HAUPTGRUPPE › Eintrag". */
export const AREA_OF_SUBGROUP: Record<string, AreaId> = {
  'DASHBOARDS › Management Dashboard': 'administration',
  'DASHBOARDS › Konzern-Dashboard': 'administration',
  'ALIX AI DIENSTE › Auftragsstatus': 'auftraege',
  'ALIX AI DIENSTE › KI-Analyse (Finance)': 'buchhaltung',
  'ALIX AI DIENSTE › Alix Intelligence': 'administration',
  'VERKAUF › AFTER SALES': 'service',
  'LAGER & WERKSTATT › SERVICE & REPARATUR': 'service',
  'BUCHHALTUNG › PROVISION MITARBEITER': 'auftraege',
  'OPERATIONS › ALIX Voice Connect': 'service',
  'OPERATIONS › Rückrufzentrale': 'service',
  'OPERATIONS › Mediapaket': 'auftraege',
  'OPERATIONS › PRODUKTION & BESCHAFFUNG': 'auftraege',
  'OPERATIONS › SOFTWARE COMPLIANCE': 'mdr',
  'OPERATIONS › QUALITÄT & COMPLIANCE': 'mdr',
  'OPERATIONS › BERATUNG': 'auftraege',
  'OPERATIONS › DOKUMENTE & SIGNATUREN': 'auftraege',
  'OPERATIONS › TICKETS & PORTALE': 'service',
  'OPERATIONS › FEEDBACK & REWARDS': 'service',
  'OPERATIONS › SOCIAL MEDIA': 'auftraege',
  'OPERATIONS › CMR': 'auftraege',
  'OPERATIONS › ALIX MEDICAL': 'mdr',
  'OPERATIONS › LIZENZMANAGEMENT': 'auftraege',
  'OPERATIONS › GOBD COMPLIANCE': 'buchhaltung',
};

const subKey = (top: string, child: string) => `${top} › ${child}`;

/** Festgelegter Bereich eines Eintrags der ersten Unterebene (ohne Rollenbezug). */
export function assignedArea(topLabel: string, childLabel?: string): AreaId | undefined {
  if (childLabel) {
    const o = AREA_OF_SUBGROUP[subKey(topLabel, childLabel)];
    if (o) return o;
  }
  return AREA_OF_GROUP[topLabel];
}

/**
 * Bereich, in dem ein Eintrag für diesen Benutzer erscheint. Administration
 * ist Super Admins vorbehalten; was andere Rollen dort bisher nutzen durften,
 * bleibt ihnen in der Auftragsverwaltung als Sekundärnavigation erhalten.
 */
export function effectiveArea(topLabel: string, childLabel: string | undefined, isSuper: boolean): AreaId | undefined {
  const a = assignedArea(topLabel, childLabel);
  if (a === 'administration' && !isSuper) return 'auftraege';
  return a;
}

/** Für die Rolle Österreich ausgeblendete Lagerbereiche (wie in der Seitenleiste). */
export const AT_HIDDEN_PATHS = new Set<string>([
  '/lager/equipment-area/unterwegs', '/lager/equipment-area/produktion', '/lager/equipment-area/warehouse', '/lager/equipment-area/hold',
]);

/** Persönliche Einschränkungen des Menüs: Einzelfreigaben (null = keine hinterlegt) und AT-Sicht. */
export interface MenuLimits { grants?: ReadonlySet<string> | null; atOnly?: boolean }

/**
 * Sichtbares Menü wie in der Seitenleiste: strenger Rollenfilter (keine Vererbung),
 * dazu hinterlegte Einzelfreigaben je Benutzer und die AT-Ausblendungen.
 */
export function filterNavByRoles<T extends NavChild>(items: T[], roles: readonly string[], limits: MenuLimits = {}, depth = 0): T[] {
  const ok = (r: string[] | null) => !r || r.some(x => roles.includes(x));
  const { grants, atOnly } = limits;
  return items
    .filter(i => ok(i.roles))
    .filter(i => !(atOnly && depth === 1 && AT_HIDDEN_PATHS.has(i.path)))
    .map(i => (i.children ? { ...i, children: filterNavByRoles(i.children, roles, limits, depth + 1) } : i))
    .filter(i => (i.children ? i.children.length > 0 : depth === 0 || !grants || grants.has(i.path)));
}

/** Schneidet ein (bereits rollen-gefiltertes) Menü auf einen Arbeitsbereich zu. */
export function navForArea<T extends NavItem>(items: T[], area: AreaId, isSuper: boolean): T[] {
  const out: T[] = [];
  for (const top of items) {
    if (!top.children || top.children.length === 0) {
      if (effectiveArea(top.label, undefined, isSuper) === area) out.push(top);
      continue;
    }
    const children = top.children.filter(c => effectiveArea(top.label, c.label, isSuper) === area);
    if (children.length > 0) out.push({ ...top, children });
  }
  return out;
}

export function leafPaths(items: NavChild[]): string[] {
  return items.flatMap(i => (i.children && i.children.length > 0 ? leafPaths(i.children) : [i.path]));
}

/** Menü eines Bereichs für einen Benutzer – ausschließlich aus dessen bestehenden Rollen. */
export function areaNavForRoles(area: AreaId, roles: readonly string[], limits: MenuLimits = {}): NavItem[] {
  const isSuper = roles.includes(SUPER_ADMIN);
  if (area === 'administration' && !isSuper) return [];
  return navForArea(filterNavByRoles(navItems, roles, limits), area, isSuper);
}

/** Fail-closed: ohne geladene Rollen ist kein Bereich nutzbar. */
export function canOpenArea(area: AreaId, roles: readonly string[] | null | undefined, rolesReady: boolean, limits: MenuLimits = {}): boolean {
  if (!rolesReady || !roles || roles.length === 0) return false;
  if (area === 'administration' && !roles.includes(SUPER_ADMIN)) return false;
  return leafPaths(areaNavForRoles(area, roles, limits)).length > 0;
}

/** Bereiche, zu denen die geöffnete Seite gehört (längster passender Menüpfad; Menüpunkte können mehrfach vorkommen). */
export function areasOfPath(pathname: string, roles: readonly string[], limits: MenuLimits = {}): AreaId[] {
  const m = pathname.match(/^\/bereich\/([^/]+)/);
  if (m && isAreaId(m[1])) return [m[1]];
  let len = 0;
  let hits: AreaId[] = [];
  for (const a of AREA_IDS) {
    for (const p of leafPaths(areaNavForRoles(a, roles, limits))) {
      const base = p.split('?')[0];
      if (base === '/' || base.startsWith('#')) continue;
      if (pathname === base || pathname.startsWith(base + '/')) {
        if (base.length > len) { len = base.length; hits = [a]; }
        else if (base.length === len && !hits.includes(a)) hits.push(a);
      }
    }
  }
  return hits;
}
