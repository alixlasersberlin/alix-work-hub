import { supabase } from '@/integrations/supabase/client';
import { DUPLICATE_BLOCK, registeredDuplicateIds } from '@/lib/finance/invoiceDuplicates';

const T = (n: string) => supabase.from(n as any);

/** Buchungsarten, die eine Kundenforderung als bezahlt behandeln – nur aus einem belegten Zahlungseingang zulässig. */
export const CUSTOMER_PAYMENT_TYPES = ['rechnung', 'invoice', 'anzahlung', 'guthaben'];
/** Buchungsarten, die für einen Zahlungsausgang vorgesehen sind (eigene Ausgaben-, Lieferanten- und Rücklastschriftwege). */
export const OUTGOING_TYPES = ['sonstige_ausgabe', 'lieferant', 'bankgebuehr', 'ruecklastschrift', 'erstattung', 'lohn', 'steuer', 'leasing', 'intern'];
export const isCustomerPaymentType = (t: unknown) => CUSTOMER_PAYMENT_TYPES.includes(String(t ?? '').trim().toLowerCase());

export const REVIEW_LABEL = 'Einzelprüfung';
const NO_COMPANY = 'Gesellschaft des Bankkontos ist nicht eindeutig belegt – Einzelprüfung.';

export interface TenantRef { id: string; code?: string | null; zoho_source_system?: string | null }
export interface PaymentScope {
  /** Bankbuchung, frisch aus der Datenbank gelesen. */
  tx: any;
  /** Gesellschaft, die Bankkonto und Bankbuchung übereinstimmend belegen; sonst null. */
  tenantId: string | null;
  tenants: TenantRef[];
  /** Grund, warum diese Bankbuchung keine Kundenzahlung sein kann; null = zulässig. */
  problem: string | null;
}

function amountOf(tx: any): number {
  const raw = tx?.amount;
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return NaN;
  return Number(raw);
}

/** Warum eine Bankbuchung keine eingehende Kundenzahlung ist; null = belegter Zahlungseingang. */
export function incomingProblem(tx: any): string | null {
  const amount = amountOf(tx);
  if (!Number.isFinite(amount) || amount === 0) return 'Betrag der Bankbuchung ist nicht belegt.';
  if (amount < 0) return 'Zahlungsausgang – keine Kundenzahlung. Bitte als Ausgabe, Lieferant, Bankgebühr, Erstattung oder Rücklastschrift bearbeiten.';
  if (String(tx?.transaction_type ?? '').trim().toLowerCase() !== 'eingang') return 'Richtung der Bankbuchung widerspricht dem Betrag – Einzelprüfung.';
  if (!['EUR', 'CHF'].includes(String(tx?.currency ?? '').trim().toUpperCase())) return 'Währung der Bankbuchung ist nicht EUR oder CHF.';
  if (tx?.is_return_debit) return 'Rücklastschrift – nur über die Einzelprüfung der Rücklastschriften.';
  if (tx?.is_duplicate) return 'Mögliche Dublette – bitte zuerst prüfen und bestätigen.';
  return null;
}
export const isIncomingPayment = (tx: any) => !incomingProblem(tx);

/** Gesellschaft, die Bankkonto und Bankbuchung übereinstimmend belegen. Region (EU/CH) allein genügt nie. */
export function verifiedTenant(
  tx: { tenant_id?: string | null; company_id?: string | null } | null | undefined,
  account: { tenant_id?: string | null; company_id?: string | null; active?: boolean | null } | null | undefined,
): string | null {
  if (!tx?.tenant_id || !account || account.active === false) return null;
  if (account.tenant_id !== tx.tenant_id) return null;
  if (!String(account.company_id ?? '').trim() || account.company_id !== tx.company_id) return null;
  return tx.tenant_id;
}

/**
 * Gesellschaft eines Auftrags (Spiegel von SQL bank_order_tenant / parent-tenant): Zoho-Quellen brauchen
 * genau eine aktive Gesellschaft; in AlixWork angelegte Aufträge gehören zur deutschen Gesellschaft.
 * Unbekannte, leere oder mehrdeutige Quellen ergeben null.
 */
export function tenantForOrderSource(tenants: TenantRef[], source: string | null | undefined): string | null {
  const src = typeof source === 'string' ? source.trim() : '';
  if (!src) return null;
  const exact = tenants.filter(t => !!t.zoho_source_system && t.zoho_source_system === src);
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1 || src.startsWith('zoho_')) return null;
  const de = tenants.filter(t => t.code === 'DE');
  return de.length === 1 ? de[0].id : null;
}

export async function loadActiveTenants(): Promise<TenantRef[]> {
  const { data, error } = await T('tenants').select('id,code,zoho_source_system').eq('is_active', true);
  if (error) throw error;
  return (data ?? []) as unknown as TenantRef[];
}

/** Liest Bankbuchung, Bankkonto und Gesellschaften frisch – nie aus der Bildschirmkopie. */
export async function loadPaymentScope(txId: string): Promise<PaymentScope> {
  const { data: tx, error } = await T('bank_transactions')
    .select('id,status,is_duplicate,is_return_debit,amount,currency,transaction_type,tenant_id,company_id,bank_account_id,booking_date')
    .eq('id', txId).maybeSingle();
  if (error) throw error;
  if (!tx) throw new Error('Bankbuchung nicht gefunden.');
  const fresh = tx as any;
  let account: any = null;
  if (fresh.bank_account_id) {
    const res = await T('bank_accounts').select('id,tenant_id,company_id,active,currency').eq('id', fresh.bank_account_id).maybeSingle();
    if (res.error) throw res.error;
    account = res.data;
  }
  const tenants = await loadActiveTenants();
  const tenantId = verifiedTenant(fresh, account);
  const known = !!tenantId && tenants.some(t => t.id === tenantId);
  return { tx: fresh, tenantId: known ? tenantId : null, tenants, problem: incomingProblem(fresh) ?? (known ? null : NO_COMPANY) };
}

/** Gesellschaft der genannten Rechnungen und Aufträge; fehlende oder mehrdeutige Belege fehlen bzw. sind null. */
export async function targetTenants(invoiceIds: string[], orderIds: string[], tenants: TenantRef[]) {
  const invoices = new Map<string, string | null>();
  const orders = new Map<string, string | null>();
  const inv = [...new Set(invoiceIds.filter(Boolean).map(String))];
  // Registrierte Dubletten sind nie Ziel einer Zahlung; ein Lesefehler bricht ab (Einzelprüfung).
  const duplicates = await registeredDuplicateIds(inv);
  const ord = [...new Set(orderIds.filter(Boolean).map(String))];
  if (inv.length) {
    for (const table of ['zoho_invoices', 'zoho_recurring_invoices']) {
      const { data, error } = await T(table).select('id,tenant_id').in('id', inv);
      if (error) throw error;
      for (const r of (data ?? []) as any[]) {
        const id = String(r.id);
        invoices.set(id, invoices.has(id) ? null : (r.tenant_id ?? null));
      }
    }
  }
  if (ord.length) {
    const { data, error } = await T('orders').select('id,source_system').in('id', ord);
    if (error) throw error;
    for (const r of (data ?? []) as any[]) orders.set(String(r.id), tenantForOrderSource(tenants, r.source_system));
  }
  return { invoices, orders, duplicates };
}

/** Warum ein Beleg nicht zur Gesellschaft des Bankkontos gehört; null = nachgewiesen. */
export function targetProblem(
  scope: Pick<PaymentScope, 'tenantId'>,
  target: { invoice_id?: string | null; order_id?: string | null },
  found: { invoices: Map<string, string | null>; orders: Map<string, string | null>; duplicates?: Set<string> },
): string | null {
  if (!scope.tenantId) return NO_COMPANY;
  if (target.invoice_id) {
    if (found.duplicates?.has(String(target.invoice_id))) return DUPLICATE_BLOCK;
    const t = found.invoices.get(String(target.invoice_id));
    if (!t) return 'Gesellschaft der Rechnung ist nicht belegt – Einzelprüfung.';
    if (t !== scope.tenantId) return 'Rechnung gehört zu einer anderen Gesellschaft als das Bankkonto.';
  }
  if (target.order_id) {
    const t = found.orders.get(String(target.order_id));
    if (!t) return 'Gesellschaft des Auftrags ist nicht belegt – Einzelprüfung.';
    if (t !== scope.tenantId) return 'Auftrag gehört zu einer anderen Gesellschaft als das Bankkonto.';
  }
  if (!target.invoice_id && !target.order_id) return 'Vorschlag ohne Rechnung oder Auftrag – Einzelprüfung.';
  return null;
}

/**
 * Prüft gespeicherte Vorschläge nur lesend: jeder Vorschlag erhält `review` (Grund) oder null.
 * Die gespeicherten Zeilen bleiben unverändert erhalten; ungültige werden nur nicht mehr angeboten.
 */
export async function reviewStoredMatches(scope: PaymentScope, matches: any[]): Promise<any[]> {
  if (!matches.length) return [];
  if (scope.problem) return matches.map(m => ({ ...m, review: scope.problem }));
  const found = await targetTenants(matches.map(m => m.invoice_id), matches.map(m => m.order_id), scope.tenants);
  return matches.map(m => ({ ...m, review: targetProblem(scope, m, found) }));
}

/**
 * Bankbuchungen einer Liste, deren gespeicherter Status „sicher“/„Vorschlag“ nicht (mehr) belegt ist:
 * Ausgänge und Treffer ohne nachgewiesene Gesellschaft werden als Einzelprüfung angezeigt.
 */
export async function unverifiedSuggestionIds(rows: any[], accounts: any[]): Promise<Set<string>> {
  const flagged = new Set<string>();
  const acc = new Map(accounts.map(a => [String(a.id), a]));
  const check: any[] = [];
  for (const r of rows) {
    if (!['sicher', 'vorschlag'].includes(String(r.status))) continue;
    if (incomingProblem(r)) { flagged.add(String(r.id)); continue; }
    if (r.status !== 'sicher') continue;
    if (!verifiedTenant(r, acc.get(String(r.bank_account_id))) || !r.matched_invoice_id) { flagged.add(String(r.id)); continue; }
    check.push(r);
  }
  if (check.length) {
    const found = await targetTenants(check.map(r => r.matched_invoice_id), [], []);
    for (const r of check) if (found.invoices.get(String(r.matched_invoice_id)) !== r.tenant_id) flagged.add(String(r.id));
  }
  return flagged;
}

export const STALE_MATCH_NOTE = 'Ursprünglicher Treffer nicht mehr belegt; bitte manuell prüfen.';

/**
 * Status für den Kopf der Buchungsdetails. Ein gespeichertes „sicher“/„Vorschlag“ gilt nur, wenn der aktuell
 * geprüfte beste Kandidat (Richtung, Gesellschaft, Punktzahl) es weiterhin belegt – sonst Einzelprüfung ohne alten Score.
 * Solange die Prüfung lädt oder fehlgeschlagen ist, gilt ebenfalls Einzelprüfung.
 */
export function provenStatus(
  tx: { status?: string | null; matching_score?: number | null },
  state: { loading: boolean; failed: boolean; blocked: string | null; matches: { matching_score?: number | null; review?: string | null }[] },
): { status: string; score?: number; note?: string } {
  const status = String(tx.status ?? 'offen');
  // Erledigte und offene Status tragen keinen aktuellen Treffer: der beim Import gespeicherte Score wird nicht ausgegeben.
  if (!['sicher', 'vorschlag'].includes(status)) return { status };
  if (state.blocked) return { status: 'einzelpruefung', note: state.blocked };
  if (state.loading) return { status: 'einzelpruefung', note: 'Treffer wird neu geprüft …' };
  if (state.failed) return { status: 'einzelpruefung', note: STALE_MATCH_NOTE };
  const valid = state.matches.filter(m => !m.review && Number.isFinite(Number(m.matching_score)));
  const best = valid[0];
  const score = best ? Number(best.matching_score) : 0;
  // Zwei gleich gute Kandidaten sind mehrdeutig und nie „sicher“.
  const tie = valid.length > 1 && Number(valid[1].matching_score) === score;
  if (status === 'sicher' && score >= 95 && !tie) return { status: 'sicher', score };
  if (score >= 75) return { status: 'vorschlag', score };
  return { status: 'einzelpruefung', note: STALE_MATCH_NOTE };
}
