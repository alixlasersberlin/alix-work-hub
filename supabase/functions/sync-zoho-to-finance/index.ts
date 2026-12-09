import { requireProcessAccess, financeRoles } from '../_shared/process-access.ts';
// Phase 2: Bridge Zoho invoices -> finance_transactions / finance_accounts
// Idempotent via unique reference. Aggregates balances per customer.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

/** Zoho Branch-ID des Schweizer Buchungskreises */
const CH_BRANCH_ID = '598077000000065075';
const CH_COUNTRY_TOKENS = ['schweiz', 'switzerland', 'suisse', 'svizzera'];

function detectRegion(raw: any, currency?: string | null): 'EU' | 'CH' {
  const branch = String(raw?.branch_id ?? '');
  if (branch === CH_BRANCH_ID) return 'CH';
  const cc = String(raw?.billing_address?.country_code ?? raw?.country_code ?? '').toUpperCase();
  if (cc === 'CH') return 'CH';
  const country = String(raw?.billing_address?.country ?? raw?.country ?? '').toLowerCase();
  if (country && CH_COUNTRY_TOKENS.some((t) => country.includes(t))) return 'CH';
  if (String(currency ?? '').toUpperCase() === 'CHF') return 'CH';
  return 'EU';
}

type Row = { id: string; external_customer_id: string | null };


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, financeRoles);
  if ('response' in access) return access.response;
  const started = Date.now();
  try {
    const admin = access.client;

    // 1) Load customer mapping (external_customer_id -> id)
    const custMap = new Map<string, string>();
    {
      let from = 0;
      const pageSize = 1000;
      while (true) {
        const { data, error } = await admin
          .from('customers')
          .select('id, external_customer_id')
          .not('external_customer_id', 'is', null)
          .range(from, from + pageSize - 1);
        if (error) throw error;
        for (const r of (data ?? []) as Row[]) {
          if (r.external_customer_id) custMap.set(r.external_customer_id, r.id);
        }
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
    }

    // 2) Fetch zoho_invoices since last sync (last 5000)
    const { data: invoices, error: invErr } = await admin
      .from('zoho_invoices')
      .select('zoho_invoice_id, invoice_number, customer_id, customer_name, invoice_date, due_date, total, balance, currency, status, payment_status, last_payment_date, source_system, raw_data')
      .order('invoice_date', { ascending: false })
      .limit(5000);
    if (invErr) throw invErr;

    let txInserted = 0, txUpdated = 0, txSkipped = 0;
    const touchedCustomers = new Set<string>();
    const lastPaymentByCustomer = new Map<string, string>();

    for (const inv of invoices ?? []) {
      // Entwürfe (draft) werden NICHT an Finance übergeben
      const invStatus = String((inv as any).status ?? '').toLowerCase();
      const isDraft = invStatus === 'draft' || (inv as any).raw_data?.is_draft === true;
      if (isDraft) { txSkipped++; continue; }
      const localCustomerId = inv.customer_id ? custMap.get(String(inv.customer_id)) : null;
      if (!localCustomerId) { txSkipped++; continue; }
      const reference = `zoho:invoice:${inv.source_system ?? 'eu1'}:${inv.zoho_invoice_id}`;
      const payload = {
        customer_id: localCustomerId,
        amount: Number(inv.total ?? 0),
        currency: inv.currency ?? 'EUR',
        booking_date: inv.invoice_date,
        reference,
        transaction_type: 'Rechnung',
        accounting_region: detectRegion((inv as any).raw_data, inv.currency),
        notes: `Zoho ${inv.invoice_number ?? ''} • Status: ${inv.payment_status ?? '-'} • Saldo: ${inv.balance ?? 0}`,
      };
      const { data: existing } = await admin
        .from('finance_transactions')
        .select('id')
        .eq('reference', reference)
        .maybeSingle();
      if (existing) {
        const { error } = await admin.from('finance_transactions').update(payload).eq('id', existing.id);
        if (!error) txUpdated++;
      } else {
        const { error } = await admin.from('finance_transactions').insert(payload);
        if (!error) txInserted++;
      }
      touchedCustomers.add(localCustomerId);
      if (inv.last_payment_date) {
        const prev = lastPaymentByCustomer.get(localCustomerId);
        if (!prev || inv.last_payment_date > prev) lastPaymentByCustomer.set(localCustomerId, inv.last_payment_date);
      }
    }

    // 3) Aggregate open + overdue balances from zoho_unpaid_invoices
    const { data: unpaid, error: upErr } = await admin
      .from('zoho_unpaid_invoices')
      .select('invoice_id, balance, due_date, raw');
    if (upErr) throw upErr;

    // Abgegebene Rechnungen (Inkasso/Anwalt/Insolvenzverwalter) zählen nicht zum überfälligen Betrag
    const handedOver = new Set<string>();
    {
      const { data: ho, error: hoErr } = await admin.from('zoho_invoices').select('zoho_invoice_id').not('handed_over_to', 'is', null).limit(5000);
      if (hoErr) throw hoErr;
      for (const r of ho ?? []) handedOver.add(String((r as any).zoho_invoice_id));
    }
    const balanceByCustomer = new Map<string, { open: number; overdue: number }>();
    const today = new Date().toISOString().slice(0, 10);
    // map zoho invoice id -> zoho customer id via raw or via zoho_invoices lookup
    const invCustMap = new Map<string, string>();
    for (const inv of invoices ?? []) invCustMap.set(String(inv.zoho_invoice_id), String(inv.customer_id ?? ''));

    for (const u of unpaid ?? []) {
      const zohoCustId = invCustMap.get(String(u.invoice_id)) || String((u.raw as any)?.customer_id ?? '');
      const localId = zohoCustId ? custMap.get(zohoCustId) : null;
      if (!localId) continue;
      const bal = Number(u.balance ?? 0);
      const overdue = u.due_date && u.due_date < today && !handedOver.has(String(u.invoice_id)) ? bal : 0;
      const cur = balanceByCustomer.get(localId) ?? { open: 0, overdue: 0 };
      cur.open += bal;
      cur.overdue += overdue;
      balanceByCustomer.set(localId, cur);
      touchedCustomers.add(localId);
    }

    // 4) Upsert finance_accounts for touched customers and update balances
    let accountsUpserted = 0;
    for (const localId of touchedCustomers) {
      const bal = balanceByCustomer.get(localId) ?? { open: 0, overdue: 0 };
      const lastPay = lastPaymentByCustomer.get(localId);
      const { data: acc } = await admin
        .from('finance_accounts')
        .select('id')
        .eq('customer_id', localId)
        .maybeSingle();
      const patch: Record<string, unknown> = {
        current_balance: bal.open,
        // überfällige Beträge werden nicht mehr gespeichert, sondern live berechnet (finance_overdue_items)
        updated_at: new Date().toISOString(),
      };
      if (lastPay) patch.last_payment_at = lastPay;
      if (acc) {
        await admin.from('finance_accounts').update(patch).eq('id', acc.id);
      } else {
        await admin.from('finance_accounts').insert({ customer_id: localId, ...patch });
      }
      accountsUpserted++;
    }

    return new Response(JSON.stringify({
      success: true,
      duration_ms: Date.now() - started,
      invoices_seen: invoices?.length ?? 0,
      tx_inserted: txInserted,
      tx_updated: txUpdated,
      tx_skipped_no_customer: txSkipped,
      unpaid_seen: unpaid?.length ?? 0,
      accounts_upserted: accountsUpserted,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: String((e as Error).message ?? e) }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
