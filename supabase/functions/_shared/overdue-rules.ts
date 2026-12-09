// Überfällige Beträge werden nie gespeichert, sondern immer live aus den offenen Rechnungen
// berechnet (SQL: finance_overdue_items / finance_overdue_by_customer). Hier stehen die reinen
// Regeln für Mahn-Engine, Versand und Oberfläche; src bindet sie über src/lib/finance/overdue.ts ein.
// EUR und CHF werden getrennt geführt und nie addiert.

export interface OverdueItem {
  invoice_ref?: string | null;
  invoice_number?: string | null;
  customer_id: string | null;
  currency?: string | null;
  balance: number | string | null;
  due_date?: string | null;
  days_overdue?: number | null;
  tenant_id?: string | null;
  accounting_region?: string | null;
  has_account?: boolean | null;
}

export interface OverdueGroup {
  key: string;
  customer_id: string;
  currency: string;
  amount: number;
  items: OverdueItem[];
  max_days_overdue: number;
  tenant_id: string | null;
  accounting_region: string | null;
  has_account: boolean;
}

export interface ReminderLevel { level: number; days: number; fee?: number; interest_pct?: number }

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function normCurrency(c: string | null | undefined): string {
  return String(c ?? '').trim().toUpperCase() || 'EUR';
}

export const overdueKey = (customerId: string, currency: string | null | undefined): string =>
  `${customerId}|${normCurrency(currency)}`;

/** Je Kunde und Währung eine Gruppe. Posten ohne Kundenzuordnung oder ohne offenen Betrag zählen nicht. */
export function groupOverdue(items: OverdueItem[]): OverdueGroup[] {
  const map = new Map<string, OverdueGroup>();
  for (const it of items) {
    const bal = Number(it.balance ?? 0);
    if (!it.customer_id || !(bal > 0)) continue;
    const currency = normCurrency(it.currency);
    const key = overdueKey(it.customer_id, currency);
    let g = map.get(key);
    if (!g) {
      g = { key, customer_id: it.customer_id, currency, amount: 0, items: [], max_days_overdue: 0,
        tenant_id: null, accounting_region: it.accounting_region ?? null, has_account: false };
      map.set(key, g);
    }
    g.amount += bal;
    g.items.push(it);
    g.max_days_overdue = Math.max(g.max_days_overdue, Number(it.days_overdue ?? 0));
    if (!g.tenant_id && it.tenant_id) g.tenant_id = it.tenant_id;
    if (it.has_account) g.has_account = true;
  }
  for (const g of map.values()) g.amount = round2(g.amount);
  return Array.from(map.values());
}

/** Summen je Währung – es gibt bewusst keine Gesamtsumme über Währungen hinweg. */
export function sumByCurrency<T>(rows: T[], amount: (r: T) => number, currency: (r: T) => string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const cur = normCurrency(currency(r));
    out[cur] = round2((out[cur] ?? 0) + Number(amount(r) || 0));
  }
  return out;
}

/** Höchste erreichte Stufe oberhalb der aktuellen; die Stufe wird nie gesenkt. */
export function chooseLevel(levels: ReminderLevel[], currentLevel: number, daysOverdue: number): ReminderLevel | null {
  const sorted = [...levels].sort((a, b) => a.level - b.level);
  const candidates = sorted.filter((l) => daysOverdue >= l.days && l.level > currentLevel);
  return candidates.length ? candidates[candidates.length - 1] : null;
}

/** Betrag, Mahngebühr und Zinsen einer Mahnung – immer innerhalb einer Währung. */
export function reminderAmounts(amount: number, level: ReminderLevel, maxDaysOverdue: number) {
  const fee = Number(level.fee ?? 0);
  const interest = round2(amount * (Number(level.interest_pct ?? 0) / 100) * (maxDaysOverdue / 365));
  return { amount: round2(amount), fee, interest, total: round2(amount + fee + interest) };
}

export function formatMoney(n: number, currency: string, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: normCurrency(currency),
    maximumFractionDigits, minimumFractionDigits: Math.min(2, maximumFractionDigits) }).format(n || 0);
}

/** "1.234,00 € · 500,00 CHF" – je Währung ein Betrag, nie eine Summe. */
export function formatCurrencyTotals(totals: Record<string, number> | null | undefined, opts: { fallback?: string; maximumFractionDigits?: number } = {}): string {
  const entries = Object.entries(totals ?? {}).filter(([, v]) => Math.abs(Number(v) || 0) > 0.004)
    .sort(([a], [b]) => (a === 'EUR' ? -1 : b === 'EUR' ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return formatMoney(0, opts.fallback ?? 'EUR', opts.maximumFractionDigits);
  return entries.map(([cur, v]) => formatMoney(Number(v), cur, opts.maximumFractionDigits)).join(' · ');
}

/**
 * Ein Entwurf ist veraltet, sobald sein Betrag nicht mehr dem aktuell überfälligen Betrag
 * derselben Währung entspricht. Veraltete Entwürfe dürfen nicht versendet werden.
 */
export function draftStaleReason(draft: { amount: number | string | null; currency?: string | null }, liveAmount: number | null | undefined): string | null {
  const cur = normCurrency(draft.currency);
  const amount = Number(draft.amount ?? 0);
  const live = Number(liveAmount ?? 0);
  if (!(live > 0.004)) return `Entwurf veraltet: aktuell ist keine Rechnung in ${cur} mehr überfällig`;
  if (Math.abs(live - amount) > 0.01) {
    return `Entwurf veraltet: überfällig sind aktuell ${formatMoney(live, cur)} statt ${formatMoney(amount, cur)}`;
  }
  return null;
}
