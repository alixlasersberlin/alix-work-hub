import { supabase } from '@/integrations/supabase/client';
import { offerSalesAdvisor } from '@/lib/sales/offer-advisor';

export type OfferStatus = 'draft' | 'order' | 'signed';
export type OfferApprovalStatus = 'pending' | 'approved' | 'rejected';

export type OfferSnapshot = {
  lead_id?: string;
  offerNumber: string;
  caseNumber?: string | null;
  offerDate?: string;
  validUntil?: string;
  customer?: { id?: string; company_name?: string; contact_name?: string; email?: string; phone?: string } | null;
  totals?: { net: number; tax: number; gross: number };
  lines?: any[];
  payment?: any;
  notes?: string;
  salesAdvisor?: string;
  deliveryWeek?: string;
  specialOffer?: string;
  includeAppendix?: boolean;
  createdAt?: string;
  status?: OfferStatus;
  signedAt?: string;
  // Approval workflow
  approvalStatus?: OfferApprovalStatus;
  approvedAt?: string | null;
  approvedBy?: string | null;
  approvalNote?: string | null;
  // Kurznotiz direkt in der Angebotsliste
  listNote?: string | null;
  // List-only enrichments
  createdByName?: string | null;
};

const LEGACY_KEY = 'alix_angebote_v1';
const MIGRATED_KEY = 'alix_angebote_v1_migrated';

function rowToSnapshot(row: any): OfferSnapshot {
  const payload = (row.payload || {}) as any;
  return {
    ...payload,
    offerNumber: row.offer_number,
    caseNumber: row.case_number || payload.caseNumber || null,
    offerDate: row.offer_date || payload.offerDate,
    validUntil: row.valid_until || payload.validUntil,
    customer: payload.customer || (row.customer_name ? { id: row.customer_id, company_name: row.customer_name, email: row.customer_email } : null),
    totals: payload.totals || { net: Number(row.total_net || 0), tax: Number(row.total_tax || 0), gross: Number(row.total_gross || 0) },
    status: (row.status as OfferStatus) || 'draft',
    signedAt: row.signed_at || payload.signedAt,
    createdAt: row.created_at || payload.createdAt,
    createdByName: row.created_by_name || null,
    salesAdvisor: offerSalesAdvisor(row),
    approvalStatus: (row.approval_status as OfferApprovalStatus) || 'pending',
    approvedAt: row.approved_at || null,
    approvedBy: row.approved_by || null,
    approvalNote: row.approval_note || null,
    listNote: row.list_note ?? null,
  };
}

/** Kurznotiz zu einem Angebot speichern (Zeile in der Angebotsliste). */
export async function setOfferListNote(offerNumber: string, note: string): Promise<void> {
  const { error } = await supabase
    .from('offers')
    .update({ list_note: note.trim() || null } as any)
    .eq('offer_number', offerNumber);
  if (error) throw error;
}

export async function setOfferApproval(
  offerNumber: string,
  approvalStatus: OfferApprovalStatus,
  note?: string | null,
): Promise<void> {
  const { data: userRes } = await supabase.auth.getUser();
  const patch: any = {
    approval_status: approvalStatus,
    approved_by: userRes?.user?.id || null,
    approved_at: approvalStatus === 'pending' ? null : new Date().toISOString(),
    approval_note: note ?? null,
  };
  const { error } = await supabase.from('offers').update(patch).eq('offer_number', offerNumber);
  if (error) throw error;
}

/**
 * Schlanke Liste für Übersichten: lädt bewusst NICHT das große `payload`-JSON,
 * das pro Angebot mehrere KB groß sein kann. Das reduziert die Ladezeit der
 * Angebotsübersicht drastisch.
 */
const LIST_COLUMNS: string =
  'id, offer_number, case_number, offer_date, valid_until, customer_id, customer_name, customer_email, total_net, total_tax, total_gross, status, signed_at, created_at, created_by_name, sales_advisor:payload->>salesAdvisor, approval_status, approved_at, approved_by, approval_note, list_note';

export async function listOffers(): Promise<OfferSnapshot[]> {
  const { data, error } = await supabase
    .from('offers')
    .select(LIST_COLUMNS)
    .order('offer_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) {
    console.error('listOffers', error);
    return [];
  }
  return (data || []).map(rowToSnapshot);
}


/** Read-only, fully paginated signed-offer overview using the existing offer RLS. */
export async function listSignedOffers(): Promise<OfferSnapshot[]> {
  const offers: OfferSnapshot[] = [];
  const size = 250;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await supabase.from('offers')
      .select(LIST_COLUMNS)
      .or('status.in.(signed,order),signed_at.not.is.null')
      .order('signed_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + size - 1);
    if (error) throw error;
    offers.push(...(data || []).map(rowToSnapshot));
    if (!data || data.length < size) return offers;
  }
}

export async function getOffer(offerNumber: string): Promise<OfferSnapshot | null> {
  const { data, error } = await supabase
    .from('offers')
    .select('*')
    .eq('offer_number', offerNumber)
    .maybeSingle();
  if (error || !data) return null;
  return rowToSnapshot(data);
}

export async function upsertOffer(snap: OfferSnapshot): Promise<void> {
  const { data: userRes } = await supabase.auth.getUser();
  const user = userRes?.user;
  let createdByName: string | null = (user?.user_metadata as any)?.full_name || user?.email || null;
  if (user?.id) {
    const { data: prof } = await supabase
      .from('user_profiles')
      .select('full_name, email')
      .eq('id', user.id)
      .maybeSingle();
    createdByName = (prof as any)?.full_name || (prof as any)?.email || createdByName;
  }

  // Rabatt aus der Zahlungsvereinbarung fließt in die gespeicherten Summen ein,
  // damit Liste, Portal und Auswertungen denselben Betrag zeigen wie PDF/Signatur.
  const rawGross = Number(snap.totals?.gross || 0);
  const rawNet = Number(snap.totals?.net || 0);
  const rawTax = Number(snap.totals?.tax || 0);
  const discount = Math.max(0, Number((snap as any).payment?.discount) || 0);
  const factor = rawGross > 0 ? Math.max(0, rawGross - discount) / rawGross : 1;

  const row: any = {
    offer_number: snap.offerNumber,
    case_number: snap.caseNumber || null,
    offer_date: snap.offerDate || null,
    valid_until: snap.validUntil || null,
    customer_id: snap.customer?.id || null,
    customer_name: snap.customer?.company_name || snap.customer?.contact_name || null,
    customer_email: snap.customer?.email || null,
    total_net: Math.round(rawNet * factor * 100) / 100,
    total_tax: Math.round(rawTax * factor * 100) / 100,
    total_gross: Math.round(rawGross * factor * 100) / 100,
    status: snap.status || 'draft',
    signed_at: snap.signedAt || null,
    payload: snap,
    ...((snap as any).leadSource ? { lead_source: (snap as any).leadSource } : {}),
  };


  // Check if exists to preserve created_by
  const { data: existing } = await supabase
    .from('offers')
    .select('id, created_by')
    .eq('offer_number', snap.offerNumber)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase.from('offers').update(row).eq('offer_number', snap.offerNumber);
    if (error) throw error;
  } else {
    row.created_by = user?.id || null;
    row.created_by_name = createdByName;
    const { error } = await supabase.from('offers').insert(row);
    if (error) throw error;
  }
}

/**
 * Dupliziert ein Angebot 1:1 – identische Positionen, Kunde, Zahlung und Texte,
 * aber mit neuer Angebots-/Vorgangsnummer, neuem Datum und zurückgesetztem
 * Status (Entwurf, keine Freigabe, keine Unterschrift).
 */
export async function duplicateOffer(offerNumber: string): Promise<string> {
  const src = await getOffer(offerNumber);
  if (!src) throw new Error(`Angebot ${offerNumber} nicht gefunden`);

  const { ensureCaseNumber, nextNumber } = await import('@/lib/number-ranges');
  const caseNumber = await ensureCaseNumber(null);
  const fallback = () => `ANG-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
  const newNumber = await nextNumber('offer', fallback, { caseNumber });

  const copy: OfferSnapshot = {
    ...src,
    lead_id: undefined,
    offerNumber: newNumber,
    caseNumber: caseNumber || null,
    offerDate: new Date().toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
    status: 'draft',
    signedAt: undefined,
    approvalStatus: 'pending',
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    listNote: src.listNote ? `Kopie von ${offerNumber} · ${src.listNote}` : `Kopie von ${offerNumber}`,
  };

  await upsertOffer(copy);
  try {
    await supabase
      .from('offers')
      .update({ list_note: copy.listNote, approval_status: 'pending' } as any)
      .eq('offer_number', newNumber);
  } catch { /* nicht blockierend */ }
  return newNumber;
}

export async function deleteOffer(offerNumber: string): Promise<void> {
  const { error } = await supabase.from('offers').delete().eq('offer_number', offerNumber);
  if (error) throw error;
}

export async function updateOfferStatus(offerNumber: string, status: OfferStatus, signedAt?: string): Promise<void> {
  const patch: any = { status };
  if (signedAt) patch.signed_at = signedAt;
  await supabase.from('offers').update(patch).eq('offer_number', offerNumber);
}

/** One-time migration of legacy localStorage offers into the shared DB. */
export async function migrateLegacyOffersOnce(): Promise<number> {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return 0;
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) {
      localStorage.setItem(MIGRATED_KEY, new Date().toISOString());
      return 0;
    }
    const list: OfferSnapshot[] = JSON.parse(raw);
    let count = 0;
    for (const snap of list) {
      if (!snap?.offerNumber) continue;
      const { data: exists } = await supabase
        .from('offers')
        .select('id')
        .eq('offer_number', snap.offerNumber)
        .maybeSingle();
      if (exists) continue;
      try {
        await upsertOffer(snap);
        count++;
      } catch (e) {
        console.warn('migrate offer skipped', snap.offerNumber, e);
      }
    }
    localStorage.setItem(MIGRATED_KEY, new Date().toISOString());
    return count;
  } catch (e) {
    console.warn('migrateLegacyOffersOnce failed', e);
    return 0;
  }
}
