import { RECURRING_OPERATIONAL } from '@/lib/finance/invoiceDuplicates';
import { supabase } from '@/integrations/supabase/client';
import { loadAllPages } from '@/lib/mediapaket/load-all-pages';
import { loadMatchRules, payerKey } from './rules';
import { isIncomingPayment, tenantForOrderSource, type PaymentScope, type TenantRef } from './paymentScope';

/** Nachgewiesene Gesellschaft des Bankkontos; ohne sie werden keine Belege geladen. */
export type CompanyScope = { tenantId: string | null; tenants: TenantRef[] };

export interface OpenInvoice {
  id: string;
  invoice_number: string | null;
  reference_number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  /** Gesellschaft des Belegs (bei Aufträgen aus der Quelle abgeleitet). */
  tenant_id?: string | null;
  invoice_date: string | null;
  due_date: string | null;
  currency: string | null;
  total: number | null;
  balance: number | null;
  status: string | null;
  payment_status: string | null;
  /** Quelle: normale Zoho-Rechnung, Ratenrechnung (wiederkehrend) oder nicht fakturierter Auftrag */
  source?: 'zoho' | 'recurring' | 'order';
}

export interface MatchCandidate {
  invoice: OpenInvoice;
  score: number;
  reasons: string[];
}

const norm = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

const INV_COLS =
  'id,tenant_id,invoice_number,reference_number,customer_id,customer_name,invoice_date,due_date,currency,total,balance,status,payment_status';

/** Lädt offene Aufträge ohne Rechnung (Saldo = offener/Gesamtbetrag) als Zuordnungs-Kandidaten. */
export async function loadOpenOrders(region: 'EU' | 'CH', scope: CompanyScope, limit = 1000): Promise<OpenInvoice[]> {
  if (!scope.tenantId) return [];
  const { data, error } = await supabase
    .from('orders')
    .select('id,source_system,order_number,customer_id,currency,total_amount,finance_open_amount,finance_remaining_amount,order_date,order_status,customers:customer_id(company_name,contact_name)')
    .eq('accounting_region', region as any)
    .order('order_date', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as any[])
    // Nur Aufträge, deren Quelle eindeutig zur Gesellschaft des Bankkontos gehört.
    .filter(o => tenantForOrderSource(scope.tenants, o.source_system) === scope.tenantId)
    .map(o => {
      const open = Number(o.finance_open_amount ?? o.finance_remaining_amount ?? o.total_amount ?? 0);
      return {
        id: o.id,
        invoice_number: o.order_number,
        reference_number: o.order_number,
        customer_id: o.customer_id,
        tenant_id: scope.tenantId,
        customer_name: o.customers?.company_name || o.customers?.contact_name || null,
        invoice_date: o.order_date ? String(o.order_date).slice(0, 10) : null,
        due_date: null,
        currency: o.currency || (region === 'CH' ? 'CHF' : 'EUR'),
        total: Number(o.total_amount ?? 0),
        balance: open,
        status: o.order_status,
        payment_status: 'Auftrag',
        source: 'order' as const,
      } as OpenInvoice;
    })
    .filter(o => Number(o.balance ?? 0) > 0);
}

/**
 * Lädt offene Rechnungen (Saldo > 0) inkl. Ratenrechnungen und offener Aufträge – ausschließlich der
 * nachgewiesenen Gesellschaft des Bankkontos. Die Buchhaltungsregion allein genügt nicht; Belege ohne
 * oder mit fremder Gesellschaft werden nie automatisch vorgeschlagen.
 */
export async function loadOpenInvoices(region: 'EU' | 'CH', scope: CompanyScope): Promise<OpenInvoice[]> {
  if (!scope.tenantId) return [];
  const tenantId = scope.tenantId;
  // Je Abruf kommen höchstens 1000 Zeilen zurück – seitenweise laden, damit keine offene Rechnung als Kandidat fehlt.
  const all = (table: 'zoho_invoices' | typeof RECURRING_OPERATIONAL) =>
    loadAllPages<any>((from, to) => supabase
      .from(table as any)
      .select(INV_COLS)
      .eq('accounting_region', region as any)
      .eq('tenant_id', tenantId)
      .gt('balance', 0)
      .not('status', 'in', '("void","cancelled","storniert")')
      .order('invoice_date', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to) as any, 1000)
      .then((data) => ({ data, error: null as { message: string } | null }))
      .catch((e: Error) => ({ data: [] as any[], error: { message: e.message } }));
  const [std, rec, orders] = await Promise.all([
    all('zoho_invoices'),
    all(RECURRING_OPERATIONAL), // ohne registrierte Dubletten
    loadOpenOrders(region, scope).catch(() => [] as OpenInvoice[]),
  ]);
  if (std.error) throw new Error(std.error.message);
  if (rec.error) throw new Error(rec.error.message);
  return [
    ...((std.data ?? []) as any[]).map(i => ({ ...i, source: 'zoho' as const })),
    ...((rec.data ?? []) as any[]).map(i => ({ ...i, source: 'recurring' as const })),
    ...orders,
  ].filter(i => i.tenant_id === tenantId) as OpenInvoice[];
}


interface TxLike {
  amount: number;
  currency: string;
  transaction_type?: string | null;
  purpose?: string | null;
  booking_text?: string | null;
  sender_receiver_name?: string | null;
  sender_receiver_iban?: string | null;
  end_to_end_reference?: string | null;
  bank_reference?: string | null;
  customer_reference?: string | null;
}

/** Bewertet eine Bankbuchung gegen offene Rechnungen. */
export function scoreInvoices(
  tx: TxLike,
  invoices: OpenInvoice[],
  ibanCustomerIds: Set<string> = new Set(),
  learnedCustomerId?: string | null,
): MatchCandidate[] {
  const hay = norm(`${tx.purpose ?? ''} ${tx.booking_text ?? ''} ${tx.end_to_end_reference ?? ''} ${tx.customer_reference ?? ''} ${tx.bank_reference ?? ''}`);
  const hayRaw = `${tx.purpose ?? ''} ${tx.booking_text ?? ''} ${tx.end_to_end_reference ?? ''}`.toLowerCase();
  const payer = norm(tx.sender_receiver_name);
  // Nur ein Zahlungseingang kann eine Kundenrechnung bezahlen – nie der Betrag eines Ausgangs.
  const abs = Number(tx.amount);
  if (tx.amount == null || !Number.isFinite(abs) || abs <= 0) return [];
  if (tx.transaction_type != null && String(tx.transaction_type).trim().toLowerCase() !== 'eingang') return [];
  const results: MatchCandidate[] = [];

  for (const inv of invoices) {
    if (inv.currency && tx.currency && inv.currency.toUpperCase() !== tx.currency.toUpperCase()) continue;
    let score = 0;
    const reasons: string[] = [];
    const num = inv.invoice_number ?? '';
    const numN = norm(num);

    if (numN && numN.length >= 4 && hay.includes(numN)) {
      score += 55; reasons.push(`Rechnungsnummer ${num} im Verwendungszweck`);
    } else if (numN.length >= 5) {
      const tail = numN.slice(-5);
      if (hay.includes(tail)) { score += 25; reasons.push(`Teil der Rechnungsnummer (${tail}) erkannt`); }
    }
    if (inv.reference_number && norm(inv.reference_number).length >= 4 && hay.includes(norm(inv.reference_number))) {
      score += 20; reasons.push(`Auftrags-/Referenznummer ${inv.reference_number} erkannt`);
    }

    const bal = Number(inv.balance ?? 0);
    const total = Number(inv.total ?? 0);
    if (bal > 0 && Math.abs(bal - abs) < 0.01) { score += 30; reasons.push('Offener Betrag stimmt exakt überein'); }
    else if (total > 0 && Math.abs(total - abs) < 0.01) { score += 22; reasons.push('Rechnungsbetrag stimmt exakt überein'); }
    else if (bal > 0 && abs < bal) { score += 6; reasons.push('Teilzahlung möglich'); }
    else if (bal > 0 && abs > bal) { score += 3; reasons.push('Überzahlung möglich'); }

    const cname = norm(inv.customer_name);
    if (cname && payer) {
      if (cname === payer) { score += 20; reasons.push('Kundenname stimmt überein'); }
      else if (cname.length > 4 && (payer.includes(cname) || cname.includes(payer))) { score += 14; reasons.push('Kundenname ähnlich'); }
    }
    if (cname && cname.length > 4 && hay.includes(cname)) { score += 8; reasons.push('Kundenname im Buchungstext'); }
    if (inv.customer_id && ibanCustomerIds.has(inv.customer_id)) { score += 15; reasons.push('IBAN ist dem Kunden zugeordnet'); }
    if (inv.customer_id && hayRaw.includes(String(inv.customer_id).toLowerCase())) { score += 10; reasons.push('Kundennummer erkannt'); }
    if (learnedCustomerId && inv.customer_id && inv.customer_id === learnedCustomerId) {
      score += 18; reasons.push('Gelernte Regel: Zahler war bereits diesem Kunden zugeordnet');
    }
    if (inv.due_date) {
      const d = new Date(inv.due_date).getTime();
      if (isFinite(d) && Math.abs(Date.now() - d) < 1000 * 60 * 60 * 24 * 60) { score += 2; reasons.push('Fälligkeit im Zeitfenster'); }
    }

    if (inv.source === 'order') {
      score = Math.max(0, score - 5);
      if (score > 0) reasons.push('Auftrag ohne Rechnung');
    }
    if (score > 0) results.push({ invoice: inv, score: Math.min(100, score), reasons });
  }

  results.sort((a, b) => b.score - a.score);
  // Eindeutiger Betrag als Bonus, wenn genau eine Rechnung exakt passt
  const exact = results.filter(r => Math.abs(Number(r.invoice.balance ?? 0) - abs) < 0.01);
  if (exact.length === 1 && exact[0].score < 95) {
    exact[0].score = Math.min(100, exact[0].score + 10);
    exact[0].reasons.push('Betrag ist eindeutig');
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 8);
}

export function scoreColor(score: number): 'gruen' | 'gelb' | 'rot' {
  if (score >= 95) return 'gruen';
  if (score >= 75) return 'gelb';
  return 'rot';
}

/* ------------------------------------------------ Vorschläge beim Öffnen neu berechnen */

/** Liegt zu einem Auftrag eine offene Rechnung mit dessen Nummer als Referenz vor, steht die Rechnung vor dem Auftrag. */
export function preferInvoicesOverOrders(cands: MatchCandidate[]): MatchCandidate[] {
  const out = [...cands];
  for (const order of cands.filter(c => c.invoice.source === 'order')) {
    const key = norm(order.invoice.invoice_number);
    if (!key) continue;
    const refs = (c: MatchCandidate) => c.invoice.source !== 'order' && norm(c.invoice.reference_number) === key;
    const from = out.indexOf(order);
    let last = -1;
    out.forEach((c, i) => { if (refs(c)) last = i; });
    if (last > from) { out.splice(from, 1); out.splice(last, 0, order); }
  }
  return out;
}

/** Vorschläge werden nur für noch nicht erledigte Zahlungseingänge neu berechnet. */
export function needsFreshSuggestions(tx: { status?: string | null; amount?: unknown; currency?: string | null; transaction_type?: string | null; is_duplicate?: boolean | null; is_return_debit?: boolean | null }): boolean {
  return !['verbucht', 'ignoriert'].includes(String(tx.status ?? '')) && isIncomingPayment(tx);
}

const OPEN_TTL_MS = 30_000;
const openCache = new Map<string, { at: number; data: Promise<[OpenInvoice[], Map<string, { customer_id?: string | null }>]> }>();

/** Nach einer Verbuchung aufrufen, damit der nächste Vorschlag den neuen Stand liest. */
export function clearSuggestionCache() { openCache.clear(); }

/**
 * Berechnet die Zuordnungsvorschläge einer Bankbuchung aus dem aktuellen Stand der offenen Rechnungen –
 * nur lesend, in der Form der gespeicherten Vorschläge. So erscheinen auch Belege, die nach dem Import entstanden sind.
 */
export async function freshSuggestions(tx: any, region: 'EU' | 'CH', scope: PaymentScope): Promise<any[]> {
  // Ausgänge, Rücklastschriften, Dubletten und Konten ohne nachgewiesene Gesellschaft erhalten keinen Vorschlag.
  if (scope.problem || !scope.tenantId) return [];
  const live = { ...tx, ...scope.tx };
  // Der Zwischenspeicher gilt je Region UND Gesellschaft – ein Kontowechsel liest nie fremde Belege.
  const cacheKey = `${region}|${scope.tenantId}`;
  let hit = openCache.get(cacheKey);
  if (!hit || Date.now() - hit.at > OPEN_TTL_MS) {
    hit = { at: Date.now(), data: Promise.all([loadOpenInvoices(region, scope), loadMatchRules(region)]) as any };
    openCache.set(cacheKey, hit);
    hit.data.catch(() => openCache.delete(cacheKey));
  }
  const [invoices, rules] = await hit.data;
  const key = payerKey(live);
  const rule = key ? rules.get(key) : undefined;
  const cands = preferInvoicesOverOrders(scoreInvoices(live, invoices, new Set(), rule?.customer_id ?? null));
  return cands.slice(0, 5).map(c => {
    const isOrder = c.invoice.source === 'order';
    return {
      id: `live-${c.invoice.source}-${c.invoice.id}`,
      bank_transaction_id: tx.id,
      invoice_id: isOrder ? null : c.invoice.id,
      order_id: isOrder ? c.invoice.id : null,
      invoice_number: c.invoice.invoice_number,
      customer_id: isOrder ? (c.invoice.customer_id ?? null) : null,
      suggested_amount: Number(live.amount),
      matching_score: c.score,
      matching_reasons: c.reasons,
      status: 'vorschlag',
      review: null,
    };
  });
}
