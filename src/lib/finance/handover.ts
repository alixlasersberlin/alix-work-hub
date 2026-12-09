// Feldgruppe "Forderung abgegeben": sperrt genau die einzelne Rechnung für das Mahnwesen.
// Nie auf Kunden-, Auftrags- oder Vertragsebene anwenden (neue Raten laufen normal weiter).
export type HandoverTo = 'inkasso' | 'anwalt' | 'insolvenzverwalter';

export const HANDOVER_LABEL: Record<HandoverTo, string> = {
  inkasso: 'Inkasso',
  anwalt: 'Anwalt',
  insolvenzverwalter: 'Insolvenzverwalter',
};

/** Rollen, die das Feld pflegen dürfen (serverseitig in finance_set_invoice_handover erzwungen). */
export const HANDOVER_ROLES = [
  'Super Admin', 'Admin', 'Finance', 'Finanzierungen', 'Order',
  'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH',
];

export interface HandoverInfo {
  handed_over_to?: string | null;
  handed_over_at?: string | null;
  handed_over_partner?: string | null;
  handed_over_file_number?: string | null;
}

export function isHandedOver(r: HandoverInfo | null | undefined): boolean {
  return !!r?.handed_over_to;
}

/** Partnername für Hinweise; ohne Freitext die Art der Abgabe. */
export function handoverPartnerLabel(r: HandoverInfo): string {
  const partner = (r.handed_over_partner ?? '').trim();
  if (partner) return partner;
  return HANDOVER_LABEL[r.handed_over_to as HandoverTo] ?? 'Dritte';
}

/** Hinweis, warum eine Mahnung nicht versendet werden darf; null = kein Hindernis. */
export function handoverBlockReason(items: HandoverInfo[]): string | null {
  const handed = items.filter(isHandedOver);
  if (handed.length === 0) return null;
  const partners = Array.from(new Set(handed.map(handoverPartnerLabel)));
  return `Forderung ist an ${partners.join(', ')} abgegeben`;
}

/** Abgabedatum ist Pflicht, sobald "Abgegeben an" gesetzt ist. */
export function validateHandover(to: string | null | undefined, date: string | null | undefined): string | null {
  if (!to) return null;
  if (!(to in HANDOVER_LABEL)) return 'Ungültiger Wert für „Abgegeben an“';
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Abgabedatum fehlt';
  return null;
}

/** Art des Rechtsfalls → Wert des Rechnungsfelds. */
export function legalKindToHandover(kind: string): HandoverTo {
  if (kind === 'inkasso') return 'inkasso';
  if (kind === 'insolvenz') return 'insolvenzverwalter';
  return 'anwalt';
}

/** Zoho-Rechnungs-ID aus der Finance-Referenz "zoho:invoice:<quelle>:<id>". */
export function zohoInvoiceIdFromReference(reference: string | null | undefined): string | null {
  if (!reference || !reference.startsWith('zoho:invoice:')) return null;
  const id = reference.split(':')[3];
  return id ? id : null;
}

/** Entfernt Buchungen abgegebener Rechnungen aus einem Mahnlauf. */
export function excludeHandedOver<T extends { reference?: string | null }>(txs: T[], handedIds: Set<string>): T[] {
  return txs.filter((t) => {
    const id = zohoInvoiceIdFromReference(t.reference);
    return !(id && handedIds.has(id));
  });
}

/** Abgegebene Rechnung, wie sie aus zoho_invoices / zoho_recurring_invoices gelesen wird. */
export interface HandoverHit extends HandoverInfo {
  id: string;
  invoice_number?: string | null;
  legal_invoice_number?: string | null;
}

export interface InvoiceRef {
  invoice_id?: string | null;
  invoice_number?: string | null;
}

/**
 * Teilt Rechnungsbezüge (z. B. Zuordnungen einer Rücklastschrift) je Rechnung auf.
 * Die Rechnungs-ID entscheidet; nur ohne ID zählt die Rechnungsnummer.
 * allHanded = alle Bezüge sind abgegeben → keine Mahnung, keine Gebühr, keine Gerätesperre.
 */
export function splitByHandover<T extends InvoiceRef>(refs: T[], hits: HandoverHit[]) {
  const byId = new Map<string, HandoverHit>();
  const byNumber = new Map<string, HandoverHit>();
  for (const h of hits) {
    if (!isHandedOver(h)) continue;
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

/** Einheitlicher Hinweistext für alle Mahnwege. */
export function handoverNotice(partner: string | null | undefined): string {
  return `Forderung ist an ${partner || 'Dritte'} abgegeben`;
}
