import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { zohoFetch, type ZohoSessionConfig } from '../_shared/zoho-session.ts';
import { z } from 'npm:zod@3';

export const IncidentReadInput = z.object({ action: z.literal('incident_readonly'), offset: z.number().int().min(0).max(20).default(0), limit: z.number().int().min(1).max(3).default(3) }).strict();
type Config = ZohoSessionConfig & { booksApiBaseUrl: string };

export function summarizeOriginal(original: Record<string, any>, payments: unknown, credits: unknown) {
  return {
    invoice_id: original.invoice_id, invoice_number: original.invoice_number,
    customer_id: original.customer_id, customer_name: original.customer_name,
    invoice_date: original.date, total: original.total, balance: original.balance,
    currency: original.currency_code, status: original.status,
    payment_made: original.payment_made ?? null, credits_applied: original.credits_applied ?? null,
    voided: original.status === 'void', payments, credits,
  };
}

/** Fixed incident scope; GET only, no import, run logging, mail or financial writes. */
export async function readIncidentInvoices(admin: SupabaseClient, config: Config, offset: number, limit: number) {
  const { data, error } = await admin.from('zoho_invoices')
    .select('id,zoho_invoice_id,invoice_number,customer_id,customer_name,invoice_date,total,balance,status,source_system')
    .eq('source_system', 'zoho_eu_1').gte('created_at', '2026-11-28T13:54:32Z').lt('created_at', '2026-11-28T14:00:00Z')
    .order('created_at', { ascending: true }).limit(22);
  if (error || data?.length !== 21) throw new Error('Vorfallumfang nicht eindeutig: lesender Abgleich abgebrochen');
  const rows: unknown[] = [];
  for (const invoice of data.slice(offset, offset + limit)) {
    const url = `${config.booksApiBaseUrl}/invoices/${encodeURIComponent(invoice.zoho_invoice_id)}?organization_id=${encodeURIComponent(config.organizationId)}`;
    const response = await zohoFetch(config, url, { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
    const payload = await response.json().catch(() => null);
    const original = payload?.invoice;
    if (!response.ok || !original || original.invoice_number !== invoice.invoice_number || String(original.customer_id) !== invoice.customer_id) {
      rows.push({ local: invoice, verified: false, error: 'Zoho-Lesezugriff oder Rechnungs-/Kundenidentität nicht bestätigt', provider_status: response.status });
      continue;
    }
    const detail = async (suffix: string, field: string) => {
      const r = await zohoFetch(config, `${config.booksApiBaseUrl}/invoices/${encodeURIComponent(invoice.zoho_invoice_id)}/${suffix}?organization_id=${encodeURIComponent(config.organizationId)}`, { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
      const p = await r.json().catch(() => null);
      return r.ok && Array.isArray(p?.[field]) ? { verified: true, rows: p[field].map((v: Record<string, unknown>) => ({ id: v.payment_id ?? v.creditnote_id ?? null, number: v.payment_number ?? v.creditnote_number ?? null, date: v.date ?? null, amount: v.amount ?? v.amount_applied ?? null, mode: v.payment_mode ?? null })) } : { verified: false, provider_status: r.status, rows: null };
    };
    const payments = await detail('payments', 'payments');
    const credits = await detail('creditsapplied', 'credits');
    rows.push({ local: invoice, verified: true, original: summarizeOriginal(original, payments, credits), balance_difference: Number(invoice.balance) - Number(original.balance) });
  }
  return { action: 'incident_readonly', read_only: true, count: 21, offset, next_offset: Math.min(21, offset + limit), checked_at: new Date().toISOString(), rows };
}