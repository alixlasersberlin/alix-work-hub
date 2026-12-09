// Live-Abruf der überfälligen Beträge. Es gibt kein gespeichertes Feld mehr: jede Ansicht
// liest den aktuellen Stand der offenen Rechnungen über die Datenbankfunktionen.
import { supabase } from '@/integrations/supabase/client';

export type Region = 'EU' | 'CH';

export interface OverdueCustomerRow {
  customer_id: string;
  currency: string;
  overdue: number;
  invoice_count: number;
  max_days_overdue: number;
  oldest_due: string | null;
  accounting_region: Region;
  tenant_id: string | null;
  has_account: boolean;
}

export interface OverdueUnassignedRow {
  invoice_ref: string;
  invoice_number: string | null;
  source_system: string | null;
  source_customer_id: string | null;
  customer_name: string | null;
  currency: string;
  balance: number;
  due_date: string | null;
  days_overdue: number;
  accounting_region: Region;
}

export interface OverdueCustomerInfo {
  id: string;
  company_name: string | null;
  contact_name: string | null;
  email: string | null;
  source_system: string | null;
}

const PAGE = 1000;

async function rpcAll<T>(fn: string, args: Record<string, unknown>, order: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q: any = (supabase as any).rpc(fn, args);
    for (const col of order) q = q.order(col);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export const regionsOf = (region: unknown): Region[] => (String(region) === 'ALL' ? ['EU', 'CH'] : [region as Region]);

/** Überfälliger Betrag je Kunde und Währung, live berechnet. */
export async function fetchOverdueByCustomer(customerIds?: string[]): Promise<OverdueCustomerRow[]> {
  const rows = await rpcAll<OverdueCustomerRow>('finance_overdue_by_customer',
    { p_customer_ids: customerIds && customerIds.length ? customerIds : null }, ['customer_id', 'currency']);
  return rows.map((r) => ({ ...r, overdue: Number(r.overdue ?? 0) }));
}

/** Überfällige Rechnungen ohne Kundenzuordnung – sie laufen nicht im Mahnwesen. */
export async function fetchOverdueUnassigned(): Promise<OverdueUnassignedRow[]> {
  const rows = await rpcAll<OverdueUnassignedRow>('finance_overdue_unassigned', {}, ['invoice_ref']);
  return rows.map((r) => ({ ...r, balance: Number(r.balance ?? 0) }));
}

export async function fetchCustomersByIds(ids: string[]): Promise<Map<string, OverdueCustomerInfo>> {
  const map = new Map<string, OverdueCustomerInfo>();
  const unique = Array.from(new Set(ids));
  for (let i = 0; i < unique.length; i += 150) {
    const { data, error } = await supabase.from('customers')
      .select('id, company_name, contact_name, email, source_system').in('id', unique.slice(i, i + 150));
    if (error) throw error;
    for (const c of (data ?? []) as OverdueCustomerInfo[]) map.set(c.id, c);
  }
  return map;
}
