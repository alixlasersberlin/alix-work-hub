import type { Snapshot } from './contract.ts';

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
export const monthStart = (m: string) => `${m}-01`;
export function monthEnd(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY) + 1;
const maxDate = (...d: string[]) => d.reduce((a, b) => (a > b ? a : b));
const minDate = (...d: string[]) => d.reduce((a, b) => (a < b ? a : b));
/** Kaufmännische Rundung nicht negativer Ganzzahlen, ohne Gleitkomma. */
export const roundDiv = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

export type ConfigCheck = { status: 'ready' | 'pending_configuration' | 'blocked'; reason: string | null; missing_fields: string[] };

/** Widersprüchliche oder nicht unterstützte Angaben: Ablehnung ohne Teiländerung. */
export function invalidFields(s: Snapshot): string[] {
  const f: string[] = [];
  const b = s.billing;
  if (s.currency !== 'EUR') f.push('currency');
  if (s.effective_from < s.contract_start) f.push('effective_from');
  if (s.effective_end && s.effective_end < s.contract_start) f.push('effective_end');
  if (b.tax_treatment === 'domestic_standard' && b.vat_rate_basis_points !== null && b.vat_rate_basis_points !== 1900) f.push('billing.vat_rate_basis_points');
  if (b.first_billing_month && (b.first_billing_month < '2027-01' || b.first_billing_month < s.contract_start.slice(0, 7))) f.push('billing.first_billing_month');
  if (b.free_until && b.free_until < s.contract_start) f.push('billing.free_until');
  return f;
}

/** Fehlende Bestätigungen sperren die Abrechnung, erfinden aber nichts. */
export function checkConfig(s: Snapshot, recipient: boolean): ConfigCheck {
  const b = s.billing;
  const missing: string[] = [];
  if (s.price_basis === 'unconfirmed') missing.push('price_basis');
  if (b.tax_treatment === null) missing.push('billing.tax_treatment');
  if (b.vat_rate_basis_points === null && (b.tax_treatment === null || b.tax_treatment === 'domestic_standard')) missing.push('billing.vat_rate_basis_points');
  if (b.first_billing_month === null) missing.push('billing.first_billing_month');
  if (b.invoice_day === null) missing.push('billing.invoice_day');
  if (b.due_days === null) missing.push('billing.due_days');
  if (!b.free_period_confirmed) missing.push('billing.free_period_confirmed');
  if (b.partial_month_policy === null) missing.push('billing.partial_month_policy');
  if (missing.length) return { status: 'pending_configuration', reason: 'MISSING_CONFIRMATION', missing_fields: missing };
  if (b.tax_treatment !== 'domestic_standard') return { status: 'blocked', reason: 'TAX_REVIEW_REQUIRED', missing_fields: [] };
  if (b.invoice_day !== 1 || b.due_days !== 14) return { status: 'blocked', reason: 'TERMS_REQUIRE_REVIEW', missing_fields: [] };
  if (!recipient) return { status: 'blocked', reason: 'NO_RECIPIENT', missing_fields: [] };
  return { status: 'ready', reason: null, missing_fields: [] };
}

export type Simulation = {
  billing_month: string;
  simulated_status: 'ready' | 'pending_configuration' | 'blocked' | 'paused' | 'ended';
  reason: string | null;
  missing_fields: string[];
  billable: boolean;
  price_version: number;
  price_basis: string;
  billable_days: number;
  days_in_month: number;
  period_start: string | null;
  period_end: string | null;
  net_minor: number | null;
  tax_minor: number | null;
  gross_minor: number | null;
  invoice_date: string | null;
  due_date: string | null;
};

/** Preisstand des Monats: höchste Version, die am Monatsersten gilt; im Startmonat die höchste im Monat wirksame. */
export function termsFor(versions: Snapshot[], month: string): Snapshot {
  const sorted = [...versions].sort((a, b) => a.contract_version - b.contract_version);
  const atStart = sorted.filter((v) => v.effective_from <= monthStart(month));
  if (atStart.length) return atStart[atStart.length - 1];
  const inMonth = sorted.filter((v) => v.effective_from <= monthEnd(month));
  return inMonth.length ? inMonth[inMonth.length - 1] : sorted[0];
}

export function simulateMonth(versions: Snapshot[], month: string, recipient: boolean): Simulation {
  const latest = [...versions].sort((a, b) => a.contract_version - b.contract_version)[versions.length - 1];
  const terms = termsFor(versions, month);
  const ms = monthStart(month), me = monthEnd(month);
  const dim = daysBetween(ms, me);
  const base: Simulation = {
    billing_month: month, simulated_status: 'ready', reason: null, missing_fields: [], billable: false,
    price_version: terms.contract_version, price_basis: terms.price_basis, billable_days: 0, days_in_month: dim,
    period_start: null, period_end: null, net_minor: null, tax_minor: null, gross_minor: null, invoice_date: null, due_date: null,
  };
  if (latest.status === 'draft') return { ...base, simulated_status: 'blocked', reason: 'CONTRACT_DRAFT' };
  const config = checkConfig(terms, recipient);
  if (config.status !== 'ready') return { ...base, simulated_status: config.status, reason: config.reason, missing_fields: config.missing_fields };

  const b = terms.billing;
  const sorted = [...versions].sort((x, y) => x.contract_version - y.contract_version);
  // Pausen aus dem gesamten Verlauf: jede pausierte Version gilt bis zum Tag vor der nächsten Version.
  const pauses = sorted.flatMap((v, i) => v.status !== 'paused' ? [] : [{ from: v.effective_from, to: sorted[i + 1] ? addDays(sorted[i + 1].effective_from, -1) : '9999-12-31' }])
    .filter((p) => p.from <= p.to);
  let end = me;
  if (latest.effective_end) end = minDate(end, latest.effective_end);
  const paidStart = maxDate(latest.contract_start, monthStart(b.first_billing_month!), ...(b.free_until ? [addDays(b.free_until, 1)] : []));
  const start = maxDate(ms, paidStart);
  const billableDays: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (!pauses.some((p) => p.from <= d && d <= p.to)) billableDays.push(d);
  if (!billableDays.length) {
    if (start <= end) return { ...base, simulated_status: latest.status === 'paused' ? 'paused' : 'ready', reason: 'PAUSED' };
    if (latest.effective_end && latest.effective_end < start && latest.effective_end < me) return { ...base, simulated_status: 'ended', reason: 'ENDED' };
    if (latest.contract_start > me) return { ...base, reason: 'BEFORE_CONTRACT_START' };
    if (b.free_until && b.free_until >= me) return { ...base, reason: 'FREE_PERIOD' };
    if (month < b.first_billing_month!) return { ...base, reason: 'BEFORE_FIRST_BILLING_MONTH' };
    return { ...base, reason: 'NO_BILLABLE_DAYS' };
  }
  const days = billableDays.length;
  const first = billableDays[0];
  const period = { billable_days: days, period_start: first, period_end: billableDays[days - 1] };
  if (terms.monthly_price_minor === 0) return { ...base, ...period, reason: 'ZERO_PRICE' };
  const amount = days === dim ? terms.monthly_price_minor : roundDiv(terms.monthly_price_minor * days, dim);
  const bp = b.vat_rate_basis_points!;
  let net: number, tax: number, gross: number;
  if (terms.price_basis === 'gross') { gross = amount; net = roundDiv(gross * 10000, 10000 + bp); tax = gross - net; }
  else { net = amount; tax = roundDiv(net * bp, 10000); gross = net + tax; }
  return { ...base, ...period, billable: true, net_minor: net, tax_minor: tax, gross_minor: gross, invoice_date: first, due_date: addDays(first, b.due_days!) };
}

/** Erster voraussichtlich kostenpflichtiger Monat, soweit aus den Angaben bestimmbar. */
export function defaultMonth(s: Snapshot): string {
  const b = s.billing;
  const candidates = [s.contract_start];
  if (b.first_billing_month) candidates.push(monthStart(b.first_billing_month));
  if (b.free_until && b.free_period_confirmed) candidates.push(addDays(b.free_until, 1));
  return maxDate(...candidates).slice(0, 7);
}
