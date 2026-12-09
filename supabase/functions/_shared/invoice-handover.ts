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

// ---------------------------------------------------------------------------------------------
// Alle Mahnwege (ALIX COLLECT, Offene Posten Light, Anzahlungs- und Rücklastschrift-Mahnungen)

export interface HandoverHit {
  id: string;
  invoice_number?: string | null;
  legal_invoice_number?: string | null;
  handed_over_to?: string | null;
  handed_over_partner?: string | null;
}

export interface InvoiceRef {
  invoice_id?: string | null;
  invoice_number?: string | null;
}

const KIND_LABEL: Record<string, string> = { inkasso: 'Inkasso', anwalt: 'Anwalt', insolvenzverwalter: 'Insolvenzverwalter' };

export function handoverPartnerLabel(h: HandoverHit): string {
  const partner = String(h.handed_over_partner ?? '').trim();
  return partner || KIND_LABEL[String(h.handed_over_to ?? '')] || 'Dritte';
}

/** Einheitlicher Hinweistext für alle Mahnwege. */
export function handoverNotice(partner: string | null | undefined): string {
  return `Forderung ist an ${partner || 'Dritte'} abgegeben`;
}

/**
 * Teilt Rechnungsbezüge je Rechnung auf. Spiegel von splitByHandover in src/lib/finance/handover.ts:
 * die Rechnungs-ID entscheidet, nur ohne ID zählt die Rechnungsnummer.
 */
export function splitByHandover<T extends InvoiceRef>(refs: T[], hits: HandoverHit[]) {
  const byId = new Map<string, HandoverHit>();
  const byNumber = new Map<string, HandoverHit>();
  for (const h of hits) {
    if (!h.handed_over_to) continue;
    byId.set(String(h.id), h);
    if (h.invoice_number) byNumber.set(String(h.invoice_number), h);
    if (h.legal_invoice_number) byNumber.set(String(h.legal_invoice_number), h);
  }
  const active: T[] = [];
  const handed: T[] = [];
  const partners = new Set<string>();
  for (const r of refs) {
    const hit = r.invoice_id
      ? byId.get(String(r.invoice_id))
      : (r.invoice_number ? byNumber.get(String(r.invoice_number)) : undefined);
    if (hit) { handed.push(r); partners.add(handoverPartnerLabel(hit)); } else active.push(r);
  }
  return {
    active,
    handed,
    allHanded: refs.length > 0 && active.length === 0,
    partner: partners.size ? Array.from(partners).join(', ') : null,
  };
}

/** Bezüge einer Rücklastschrift: ihre Zuordnungen, ersatzweise die Rechnung am Vorgang selbst. */
export function returnDebitRefs<T extends InvoiceRef>(rd: InvoiceRef, allocations: T[] | null | undefined): InvoiceRef[] {
  const refs = (allocations ?? []).filter((a) => a.invoice_id || a.invoice_number);
  if (refs.length) return refs;
  return rd.invoice_id || rd.invoice_number ? [{ invoice_id: rd.invoice_id ?? null, invoice_number: rd.invoice_number ?? null }] : [];
}

/** Alle abgegebenen Rechnungen (beide Rechnungstabellen). Fehler brechen ab: lieber nicht mahnen. */
// Strukturell typisiert: Funktionen binden den Client teils über npm:, teils über esm.sh ein.
// deno-lint-ignore no-explicit-any
export async function loadHandedOverInvoices(admin: { from: (table: string) => any }): Promise<HandoverHit[]> {
  const out: HandoverHit[] = [];
  for (const table of ['zoho_invoices', 'zoho_recurring_invoices']) {
    const { data, error } = await admin.from(table)
      .select('id, invoice_number, legal_invoice_number, handed_over_to, handed_over_partner')
      .not('handed_over_to', 'is', null).limit(5000);
    if (error) throw new Error(`Abgabe-Kennzeichen nicht lesbar: ${error.message}`);
    out.push(...((data ?? []) as HandoverHit[]));
  }
  return out;
}
