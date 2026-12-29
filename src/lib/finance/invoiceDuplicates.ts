import { supabase } from '@/integrations/supabase/client';

/**
 * Registrierte Dubletten periodischer Rechnungen (public.invoice_duplicate_registry).
 * Die Originalzeile bleibt in zoho_recurring_invoices erhalten; operative Listen, Salden, Vorschläge
 * und Mahnkandidaten lesen die Sicht ohne registrierte Dubletten. Die Originaltabelle bleibt für
 * Historie, PDF/Archiv, Export und Schreibzugriffe auf nicht registrierte Zeilen.
 */
export const RECURRING_OPERATIONAL = 'zoho_recurring_invoices_operational';
export const DUPLICATE_REGISTRY = 'invoice_duplicate_registry';
export const DUPLICATE_BLOCK =
  'Diese Rechnung ist als Dublette registriert und bleibt nur als Original erhalten. Bitte die führende Rechnung verwenden – es wurde nichts gebucht oder versendet.';
export const DUPLICATE_UNREADABLE =
  'Das Dublettenverzeichnis ist nicht lesbar. Zur Sicherheit wurde nichts gebucht oder versendet.';

/** Zeile der Sicht bzw. des Verzeichnisses – nur im Code typisiert, die erzeugten Datenbanktypen bleiben unberührt. */
export interface DuplicateLink {
  duplicate_recurring_id: string;
  canonical_invoice_id: string | null;
  tenant_id: string | null;
  source_system: string | null;
  zoho_invoice_id: string | null;
  source_export_sha256: string | null;
  requires_review: boolean | null;
  review_reasons: unknown;
  created_at: string | null;
}

const COLS = 'duplicate_recurring_id,canonical_invoice_id,tenant_id,source_system,zoho_invoice_id,source_export_sha256,requires_review,review_reasons,created_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const registry = () => supabase.from(DUPLICATE_REGISTRY as any) as any;

const clean = (ids: readonly unknown[]) =>
  [...new Set(ids.filter(Boolean).map(String).filter((id) => UUID.test(id)))];

async function byColumn(column: 'duplicate_recurring_id' | 'canonical_invoice_id', ids: readonly unknown[]): Promise<DuplicateLink[]> {
  const list = clean(ids);
  const out: DuplicateLink[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const { data, error } = await registry().select(COLS).in(column, list.slice(i, i + 100));
    if (error) throw new Error(DUPLICATE_UNREADABLE);
    out.push(...((data ?? []) as DuplicateLink[]));
  }
  return out;
}

/** Welche der genannten Rechnungs-IDs registrierte Dubletten sind. Lesefehler brechen ab. */
export async function registeredDuplicateIds(ids: readonly unknown[]): Promise<Set<string>> {
  return new Set((await byColumn('duplicate_recurring_id', ids)).map((r) => String(r.duplicate_recurring_id)));
}

/**
 * Sperrt neue Zahlungs-, Mahn-, Inkasso- und manuelle Buchungsaktionen auf registrierten Dubletten.
 * Nur als verständliche Meldung gedacht: die eigentliche Sperre liegt in der Datenbank.
 */
export async function assertNoRegisteredDuplicate(ids: readonly unknown[]): Promise<void> {
  if ((await registeredDuplicateIds(ids)).size) throw new Error(DUPLICATE_BLOCK);
}

/** Erhaltene Original-Dubletten zu den genannten führenden Rechnungen. */
export const duplicatesOfCanonical = (ids: readonly unknown[]) => byColumn('canonical_invoice_id', ids);

/** Vollständiges Verzeichnis für die Nachvollziehbarkeit in der Prüfliste (seitenweise, ohne stille Kürzung). */
export async function loadDuplicateRegistry(): Promise<DuplicateLink[]> {
  const out: DuplicateLink[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await registry().select(COLS).order('created_at', { ascending: true })
      .order('duplicate_recurring_id', { ascending: true }).range(from, from + 999);
    if (error) throw new Error(DUPLICATE_UNREADABLE);
    out.push(...((data ?? []) as DuplicateLink[]));
    if ((data ?? []).length < 1000) return out;
  }
}

export function reviewReasonText(reasons: unknown): string {
  if (Array.isArray(reasons)) return reasons.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('; ');
  if (reasons && typeof reasons === 'object') return Object.entries(reasons as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ');
  return reasons ? String(reasons) : '';
}
