// Rücklastschriften auf abgegebene Rechnungen ("Forderung abgegeben"):
// keine Kundengebühr, keine Gebührenrechnung, keine Gerätesperre, keine Mahnung.
// Die Datenbank erzwingt dieselbe Regel (Trigger auf bank_return_debits, device_locks, zoho_invoices).
import { supabase } from '@/integrations/supabase/client';
import { handoverNotice, splitByHandover, type HandoverHit, type InvoiceRef } from '@/lib/finance/handover';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = 'id, invoice_number, legal_invoice_number, handed_over_to, handed_over_at, handed_over_partner';

/** Liest das Abgabe-Kennzeichen der genannten Rechnungen. Lesefehler brechen ab: lieber nichts auslösen. */
export async function loadHandoverHits(refs: InvoiceRef[]): Promise<HandoverHit[]> {
  const ids = Array.from(new Set(refs.map((r) => r.invoice_id).filter((v): v is string => !!v && UUID.test(v))));
  const numbers = Array.from(new Set(refs.filter((r) => !r.invoice_id && r.invoice_number).map((r) => String(r.invoice_number))));
  const out: HandoverHit[] = [];
  for (const table of ['zoho_invoices', 'zoho_recurring_invoices']) {
    for (const [col, values] of [['id', ids], ['invoice_number', numbers], ['legal_invoice_number', numbers]] as const) {
      if (!values.length) continue;
      const { data, error } = await (supabase.from(table as any) as any)
        .select(COLS).in(col, values).not('handed_over_to', 'is', null);
      if (error) throw new Error(`Abgabe-Kennzeichen nicht lesbar: ${error.message}`);
      out.push(...((data ?? []) as HandoverHit[]));
    }
  }
  return out;
}

/** Aufteilung einer Rücklastschrift nach abgegebenen / nicht abgegebenen Rechnungen. */
export async function returnDebitHandover(rd: any, allocations?: InvoiceRef[]) {
  let list = allocations;
  if (!list) {
    const { data, error } = await (supabase.from('bank_return_debit_allocations' as any) as any)
      .select('invoice_id, invoice_number, allocated_amount').eq('return_debit_id', rd.id);
    if (error) throw new Error(`Zuordnungen der Rücklastschrift nicht lesbar: ${error.message}`);
    list = (data ?? []) as InvoiceRef[];
  }
  const refs = list.filter((a) => a.invoice_id || a.invoice_number);
  const effective = refs.length
    ? refs
    : (rd?.invoice_id || rd?.invoice_number ? [{ invoice_id: rd.invoice_id ?? null, invoice_number: rd.invoice_number ?? null }] : []);
  return splitByHandover(effective, await loadHandoverHits(effective));
}

/** Bricht ab, wenn die Rücklastschrift ausschließlich abgegebene Rechnungen betrifft. */
export async function assertReturnDebitNotHandedOver(rd: any, action: string) {
  const split = await returnDebitHandover(rd);
  if (split.allHanded) throw new Error(`${handoverNotice(split.partner)} – ${action}.`);
  return split;
}
