import { supabase } from '@/integrations/supabase/client';
import termsAsset from '@/assets/alix-lasers-agb-2026-11-01.pdf.asset.json';
import { appendOfferTerms } from './append-offer-terms';

/** Resolve through caller-scoped RLS before using the existing protected PDF endpoint. */
export async function loadSignedOfferDocument(offerNumber: string): Promise<Blob> {
  const { data: request, error } = await supabase.from('alix_sign_requests')
    .select('id').eq('offer_number', offerNumber).eq('status', 'unterschrieben')
    .order('signed_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error('Das unterzeichnete Dokument konnte nicht geladen werden.');
  if (!request) throw new Error('Für dieses Angebot ist kein zugängliches unterzeichnetes PDF vorhanden.');
  const { data, error: pdfError } = await supabase.functions.invoke(
    `alix-sign-pdf?request_id=${encodeURIComponent(request.id)}`, { method: 'GET' },
  );
  if (pdfError || !(data instanceof Blob) || !data.size || !data.type.includes('application/pdf')) {
    throw new Error('Das unterzeichnete PDF ist nicht verfügbar oder der Zugriff wurde abgewiesen.');
  }
  const terms = await fetch(termsAsset.url);
  if (!terms.ok) throw new Error('Die AGB konnten nicht geladen werden. Bitte erneut versuchen.');
  try {
    return await appendOfferTerms(await data.arrayBuffer(), await terms.arrayBuffer());
  } catch {
    throw new Error('Das PDF mit AGB konnte nicht erstellt werden.');
  }
}