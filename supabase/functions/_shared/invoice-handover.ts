// "Forderung abgegeben": abgegebene Rechnungen sind pro Rechnung für das Mahnwesen gesperrt
// (nie pro Kunde, Auftrag oder Vertrag). Spiegel von src/lib/finance/handover.ts.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

/** Zoho-Rechnungs-ID aus der Finance-Referenz "zoho:invoice:<quelle>:<id>". */
export function zohoInvoiceIdFromReference(reference: string | null | undefined): string | null {
  if (!reference || !reference.startsWith('zoho:invoice:')) return null;
  const id = reference.split(':')[3];
  return id ? id : null;
}

/** Entfernt Buchungen abgegebener Rechnungen. */
export function excludeHandedOver<T extends { reference?: string | null }>(txs: T[], handedIds: Set<string>): T[] {
  return txs.filter((t) => {
    const id = zohoInvoiceIdFromReference(t.reference);
    return !(id && handedIds.has(id));
  });
}

/** Lädt die abgegebenen Rechnungen (optional auf bestimmte Zoho-IDs begrenzt). Fehler brechen ab: lieber nicht mahnen. */
export async function loadHandedOverInvoiceIds(admin: SupabaseClient, zohoIds?: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (zohoIds && zohoIds.length === 0) return out;
  const chunks: (string[] | null)[] = [];
  if (zohoIds) for (let i = 0; i < zohoIds.length; i += 200) chunks.push(zohoIds.slice(i, i + 200));
  else chunks.push(null);
  for (const chunk of chunks) {
    let q = admin.from('zoho_invoices').select('zoho_invoice_id').not('handed_over_to', 'is', null).limit(5000);
    if (chunk) q = q.in('zoho_invoice_id', chunk);
    const { data, error } = await q;
    if (error) throw new Error(`Abgabe-Kennzeichen nicht lesbar: ${error.message}`);
    for (const r of data ?? []) out.add(String((r as { zoho_invoice_id: string }).zoho_invoice_id));
  }
  return out;
}
