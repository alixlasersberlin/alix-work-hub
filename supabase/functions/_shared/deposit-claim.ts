// Eine Forderungsidentität für jede Erinnerung zu einer Anzahlung – gleich über welchen Weg sie hinausgeht
// (Anzahlungsmahnung von Hand, Mahnlauf, Sammel-Mail und SMS aus „Offene Posten Light“).
// Identität = der gespeicherte Anzahlungsdatensatz: sein Auftrag, sonst der Datensatz selbst – derselbe Schlüssel,
// den der Mahnlauf verwendet. Stufe = die Stufe der Anzahlungs-Einstellung, die für diese Anzahlung gerade gilt.
// Nichts wird über Betrag oder Name zugeordnet; was nicht sicher auflösbar ist, liefert null und wird nicht versendet.
import { tenantForSource } from './parent-tenant.ts';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGE_ID = /^[a-z0-9_-]{1,64}$/i;
export const DEPOSIT_SCOPE = 'deposit_order';
export const DEPOSIT_FIELDS = 'id,order_id,customer_id,tenant_id,due_date,invoice_id,linked_invoice_id,invoice_number,order_number,deposit_number';

export interface DepositRef {
  id?: unknown; order_id?: unknown; tenant_id?: unknown; due_date?: unknown;
  invoice_id?: unknown; linked_invoice_id?: unknown; invoice_number?: unknown; order_number?: unknown; deposit_number?: unknown;
}
export interface DepositClaim { scope: typeof DEPOSIT_SCOPE; record: string; level: string; invoiceIds: string[]; invoiceNumbers: string[] }

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Stage that applies to a deposit today: the mahnlauf rule (latest enabled stage whose days are reached),
 *  before the first stage is due the first enabled stage. Any enabled stage without a usable id makes the answer unknown. */
export function currentDepositStage(stages: unknown, dueDate: unknown, now: number = Date.now()): string | null {
  if (!Array.isArray(stages)) return null;
  const enabled = stages.filter((s) => s && typeof s === 'object' && (s as { enabled?: unknown }).enabled === true) as { id?: unknown; days_after_due?: unknown }[];
  if (!enabled.length) return null;
  const list: { id: string; days: number }[] = [];
  for (const s of enabled) {
    const days = Number(s.days_after_due ?? 0);
    if (typeof s.id !== 'string' || !STAGE_ID.test(s.id) || !Number.isFinite(days)) return null;
    list.push({ id: s.id, days });
  }
  list.sort((a, b) => a.days - b.days);
  const due = text(dueDate);
  const at = due ? new Date(due + (due.length <= 10 ? 'T00:00:00Z' : '')).getTime() : NaN;
  const overdue = Number.isFinite(at) ? Math.floor((now - at) / 86400000) : -1;
  return ([...list].reverse().find((s) => overdue >= s.days) ?? list[0]).id;
}

/** tenantIds: tenants the caller may act for; null only for server jobs that already run tenant-wide. */
export function depositClaim(dep: DepositRef | null | undefined, stages: unknown, tenantIds: string[] | null, now: number = Date.now()): DepositClaim | null {
  if (!dep) return null;
  const id = text(dep.id);
  if (!id || !UUID.test(id)) return null;
  if (tenantIds && !(typeof dep.tenant_id === 'string' && tenantIds.includes(dep.tenant_id))) return null;
  const order = text(dep.order_id);
  if (order && !UUID.test(order)) return null;
  const level = currentDepositStage(stages, dep.due_date, now);
  if (!level) return null;
  const orderNumber = text(dep.order_number);
  return {
    scope: DEPOSIT_SCOPE, record: (order ?? id).toLowerCase(), level,
    invoiceIds: [text(dep.invoice_id), text(dep.linked_invoice_id)].filter((v): v is string => !!v),
    invoiceNumbers: [text(dep.invoice_number), orderNumber ? `AZ-${orderNumber}` : null].filter((v): v is string => !!v),
  };
}

/** Numbers under which the screen may name this deposit; a reminder naming anything else is not this deposit. */
export function depositNamedBy(dep: DepositRef, number: unknown): boolean {
  const n = text(number);
  return !!n && [dep.deposit_number, dep.invoice_number, dep.order_number].some((v) => text(v) === n);
}

// deno-lint-ignore no-explicit-any
export async function loadDepositStages(client: { from: (t: string) => any }): Promise<unknown> {
  try {
    const { data, error } = await client.from('app_settings').select('value').eq('key', 'anzahlung_mahnung_config').maybeSingle();
    if (error || !data?.value) return null;
    const cfg = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
    return Array.isArray(cfg?.stages) ? cfg.stages : null;
  } catch { return null; }
}

/** Verify the stored company/customer/order relationship and count deposits of that exact order. A multi-deposit
 *  order must never become one global order claim; if it has an older unresolvable order-only claim we refuse it. */
// deno-lint-ignore no-explicit-any
export async function resolveDepositClaim(client: { from: (t: string) => any }, dep: (DepositRef & { customer_id?: unknown }) | null, stages: unknown, tenantIds: string[] | null, now: number = Date.now(), semanticLevel?: 'reminder'): Promise<DepositClaim | null> {
  const base = depositClaim(dep, stages, tenantIds, now);
  if (!base || !dep || typeof dep.tenant_id !== 'string' || !UUID.test(dep.tenant_id)) return null;
  if (semanticLevel === 'reminder') {
    // OP Light sends an actual Zahlungserinnerung, not an arbitrary latest escalation stage.
    // Match the verified configured meaning, never stage number or timing.
    const matches = Array.isArray(stages) ? stages.filter(s => s?.enabled === true && typeof s?.name === 'string' && s.name.trim().toLowerCase() === 'zahlungserinnerung') : [];
    if (matches.length !== 1 || typeof matches[0].id !== 'string' || !STAGE_ID.test(matches[0].id)) return null;
    base.level = matches[0].id;
  }
  try {
    if (dep.order_id) {
      const { data: order, error } = await client.from('orders').select('id,customer_id,source_system').eq('id', dep.order_id).maybeSingle();
      const { data: tenants, error: tenantError } = await client.from('tenants').select('id,code,zoho_source_system').eq('is_active', true);
      if (error || tenantError || !order || !Array.isArray(tenants) || !dep.customer_id || dep.customer_id !== order.customer_id) return null;
      if (tenantForSource(tenants, order.source_system)?.id !== dep.tenant_id) return null;
      const { data: peers, error: peersError } = await client.from('finance_deposits').select('id,tenant_id,customer_id').eq('order_id', dep.order_id).limit(501);
      if (peersError || !Array.isArray(peers) || peers.length === 0 || peers.length > 500 || !peers.some(p => p.id === dep.id) || peers.some(p => p.tenant_id !== dep.tenant_id || p.customer_id !== dep.customer_id)) return null;
      if (peers.length > 1) {
        const { data: legacy, error: legacyError } = await client.from('audit_logs').select('id').eq('action', 'dunning_claim').eq('module', 'finance')
          .eq('details->>scope', DEPOSIT_SCOPE).eq('details->>record', dep.order_id).gte('created_at', new Date(now - 168 * 3600000).toISOString()).limit(1);
        if (legacyError || !Array.isArray(legacy) || legacy.length) return null;
        base.record = `${dep.tenant_id.toLowerCase()}:${String(dep.id).toLowerCase()}`;
        // Only exact invoice links of this deposit; an order-wide AZ fallback would collide with its siblings.
        base.invoiceNumbers = [text(dep.invoice_number)].filter((v): v is string => !!v);
      }
    }
    base.invoiceIds.push(`deposit:${dep.tenant_id.toLowerCase()}:${String(dep.id).toLowerCase()}`);
    return base;
  } catch { return null; }
}
