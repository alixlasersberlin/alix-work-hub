/**
 * Reine Auswertung der bestehenden Offene-Posten-Abfrage (fibu_light_open_items).
 * Liest nur – es gibt keine zweite Rechnungsablage. Beträge werden in Cent
 * (ganze Zahlen) summiert, Gesellschaft/Quelle und Währung nie vermischt.
 */
export interface OpenItem {
  id: string;
  invoice_number: string | null;
  legal_invoice_number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  invoice_date: string | null;
  due_date: string | null;
  total: number | null;
  balance: number | null;
  paid: number | null;
  currency: string | null;
  status: string | null;
  payment_status: string | null;
  source_system: string | null;
  days_overdue: number | null;
  dunning_level: number | null;
  case_active: boolean | null;
  case_reason: string | null;
  plan_id: string | null;
  escalation_stage: string | null;
}

export const toCents = (v: number | string | null | undefined): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n as number) ? Math.round((n as number) * 100) : 0;
};
export const fromCents = (c: number) => c / 100;

/**
 * Nur die beiden Zoho-Organisationen stehen fest für eine ausstellende Gesellschaft.
 * Alle anderen Werte sind bloße Rechnungsquellen: die bestehende Abfrage liefert
 * dazu keine ausstellende Gesellschaft, deshalb wird keine geraten.
 */
export const issuerVerified = (source: string | null | undefined): boolean => source === 'zoho_eu_1' || source === 'zoho_eu_2';
export const UNCLEAR_ISSUER = 'Gesellschaft nicht eindeutig';

/** Bezeichnung der Gesellschaft (nur wenn belegt) bzw. der Rechnungsquelle. */
export function companyLabel(source: string | null | undefined): string {
  if (!source) return 'Quelle unbekannt';
  if (source.startsWith('shopify:')) return 'Quelle: Shopify';
  switch (source) {
    case 'zoho_eu_1': return 'Alix Deutschland';
    case 'zoho_eu_2': return 'Alix Austria';
    case 'internal': return 'Quelle: AlixWork (intern erzeugt)';
    case 'manual': return 'Quelle: Manuell erfasst';
    case 'alixsmart': return 'Quelle: ALIXSMART';
    default: return `Quelle: ${source}`;
  }
}

export type DueFilter = 'alle' | 'ueberfaellig' | 'faellig7' | 'nicht_faellig' | 'ohne';
export type StateFilter = 'alle' | 'offen' | 'teilbezahlt' | 'gemahnt' | 'klaerung' | 'ratenplan' | 'eskaliert';

export const isOverdue = (i: OpenItem) => (i.days_overdue ?? 0) > 0;
export const isPartlyPaid = (i: OpenItem) => toCents(i.paid) > 0;
export const invoiceNo = (i: OpenItem) => i.legal_invoice_number || i.invoice_number || '—';

export function itemState(i: OpenItem): string {
  if (i.escalation_stage) return i.escalation_stage === 'anwalt' ? 'Anwalt' : 'Inkasso intern';
  if (i.case_active) return 'In Klärung';
  if (i.plan_id) return 'Ratenvereinbarung';
  if (isOverdue(i)) return 'Überfällig';
  if (isPartlyPaid(i)) return 'Teilbezahlt';
  return 'Offen';
}

export interface OpenFilter { company: string; currency: string; state: StateFilter; due: DueFilter; q: string }

export function filterOpenItems(items: OpenItem[], f: OpenFilter): OpenItem[] {
  const q = f.q.trim().toLowerCase();
  return items.filter(i => {
    if (f.company && (i.source_system ?? '') !== f.company) return false;
    if (f.currency && (i.currency ?? '') !== f.currency) return false;
    const d = i.days_overdue ?? 0;
    if (f.due === 'ueberfaellig' && !(d > 0)) return false;
    if (f.due === 'faellig7' && !(i.due_date && d <= 0 && d >= -7)) return false;
    if (f.due === 'nicht_faellig' && !(i.due_date && d <= 0)) return false;
    if (f.due === 'ohne' && i.due_date) return false;
    if (f.state === 'offen' && (isPartlyPaid(i) || i.case_active || i.plan_id || i.escalation_stage)) return false;
    if (f.state === 'teilbezahlt' && !isPartlyPaid(i)) return false;
    if (f.state === 'gemahnt' && !((i.dunning_level ?? 0) > 0)) return false;
    if (f.state === 'klaerung' && !i.case_active) return false;
    if (f.state === 'ratenplan' && !i.plan_id) return false;
    if (f.state === 'eskaliert' && !i.escalation_stage) return false;
    if (q) {
      const hay = `${i.invoice_number ?? ''} ${i.legal_invoice_number ?? ''} ${i.customer_name ?? ''} ${i.customer_id ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface OpenGroup {
  key: string; company: string; currency: string;
  count: number; totalCents: number; paidCents: number; openCents: number;
  overdueCount: number; overdueCents: number;
}

/** Summen je Gesellschaft/Quelle UND Währung – niemals währungsübergreifend addiert. */
export function summarizeOpenItems(items: OpenItem[]): OpenGroup[] {
  const map = new Map<string, OpenGroup>();
  for (const i of items) {
    const company = i.source_system ?? '';
    const currency = i.currency ?? '';
    const key = `${company}|${currency}`;
    let g = map.get(key);
    if (!g) { g = { key, company, currency, count: 0, totalCents: 0, paidCents: 0, openCents: 0, overdueCount: 0, overdueCents: 0 }; map.set(key, g); }
    const open = toCents(i.balance);
    g.count += 1; g.totalCents += toCents(i.total); g.paidCents += toCents(i.paid); g.openCents += open;
    if (isOverdue(i)) { g.overdueCount += 1; g.overdueCents += open; }
  }
  // Belegte Gesellschaften zuerst, ungeklärte Rechnungsquellen als eigene Gruppe danach.
  return [...map.values()].sort((a, b) => Number(issuerVerified(b.company)) - Number(issuerVerified(a.company))
    || companyLabel(a.company).localeCompare(companyLabel(b.company)) || a.currency.localeCompare(b.currency));
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * Gleiche Rechnungsnummer und Währung in mehr als einer Quelle: wird nur
 * gekennzeichnet und zur Klärung ausgewiesen – nie automatisch zusammengeführt
 * oder aus Summen entfernt.
 */
export function crossSourceDuplicateIds(items: OpenItem[]): Set<string> {
  const byNo = new Map<string, OpenItem[]>();
  for (const i of items) {
    for (const n of new Set([norm(i.invoice_number), norm(i.legal_invoice_number)])) {
      if (!n) continue;
      const k = `${n}|${i.currency ?? ''}`;
      byNo.set(k, [...(byNo.get(k) ?? []), i]);
    }
  }
  const out = new Set<string>();
  for (const list of byNo.values()) {
    if (new Set(list.map(i => i.source_system ?? '')).size > 1) list.forEach(i => out.add(i.id));
  }
  return out;
}

export interface CustomerGroup { key: string; customer: string; customerId: string | null; company: string; currency: string; count: number; openCents: number; overdueCents: number; maxLevel: number }

/** Gruppierung je Gesellschaft/Quelle, Kunde und Währung. */
export function groupByCustomer(items: OpenItem[]): CustomerGroup[] {
  const map = new Map<string, CustomerGroup>();
  for (const i of items) {
    const cust = i.customer_id || `name:${(i.customer_name ?? '').trim().toLowerCase()}`;
    const key = `${i.source_system ?? ''}|${cust}|${i.currency ?? ''}`;
    let g = map.get(key);
    if (!g) { g = { key, customer: i.customer_name || 'Ohne Kundenzuordnung', customerId: i.customer_id, company: i.source_system ?? '', currency: i.currency ?? '', count: 0, openCents: 0, overdueCents: 0, maxLevel: 0 }; map.set(key, g); }
    const open = toCents(i.balance);
    g.count += 1; g.openCents += open;
    if (isOverdue(i)) g.overdueCents += open;
    g.maxLevel = Math.max(g.maxLevel, i.dunning_level ?? 0);
  }
  return [...map.values()].sort((a, b) => b.overdueCents - a.overdueCents || b.openCents - a.openCents);
}

export function formatMoney(cents: number, currency: string): string {
  const cur = /^[A-Z]{3}$/.test(currency) ? currency : undefined;
  return cur
    ? new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(fromCents(cents))
    : `${new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2 }).format(fromCents(cents))} (Währung unbekannt)`;
}
