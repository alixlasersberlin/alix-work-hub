/**
 * Sammelfreigabe Deutschland für Marktfreigaben.
 * Reine Auswahl-, Prüf- und Aufbereitungslogik; geschrieben wird ausschließlich über die serverseitig geprüfte
 * Sammelfunktion, die je Gerät denselben Speicherweg wie die Einzelfreigabe nutzt.
 */
import { supabase } from '@/integrations/supabase/client';
import { marketApi, releaseUTC } from './marketRelease';

export const BULK_MAX = 500;
export const MIN_EVIDENCE = 10;

export type BulkRow = {
  product_id: string; name: string; alix_product_id: string | null; product_group: string | null; master_status: string;
  commerce_online: boolean; compliance_present: boolean; compliance_approved: boolean; images: number;
  price_present: boolean; price_public_eur: boolean;
  market_status: 'draft' | 'granted' | 'blocked' | null; market_version: number;
  market_valid_from: string | null; market_valid_until: string | null; price_confirmed: boolean;
};
export type BulkOutcome = 'granted' | 'unchanged' | 'skipped' | 'failed';
export type BulkResult = { product_id: string; outcome: BulkOutcome; reason: string | null; export_blocked?: string | null; price_confirmed: boolean; version: number | null };
export type BulkResponse = { requested: number; granted: number; unchanged: number; skipped: number; failed: number; results: BulkResult[] };
export type BulkFilter = { q: string; group: string; market: 'all' | 'none' | 'draft' | 'granted' | 'blocked'; eligible: 'all' | 'eligible' | 'blocked' };
export type BulkForm = {
  evidence: string; useIndividual: boolean; individual: Record<string, string>;
  from: string; until: string; confirmed: boolean;
  price: boolean; priceFrom: string; priceUntil: string; priceEvidence: string; priceIndividual: Record<string, string>; priceConfirmed: boolean;
};
export const emptyBulkForm = (): BulkForm => ({ evidence: '', useIndividual: false, individual: {}, from: '', until: '', confirmed: false, price: false, priceFrom: '', priceUntil: '', priceEvidence: '', priceIndividual: {}, priceConfirmed: false });
export const emptyBulkFilter = (): BulkFilter => ({ q: '', group: 'all', market: 'all', eligible: 'all' });

const REASONS: Record<string, string> = {
  master_not_published: 'Master nicht veröffentlicht',
  commerce_not_online: 'ALIX Commerce nicht eingeschaltet oder angehalten',
  compliance_missing: 'Kein Prüfnachweis (Compliance) vorhanden',
  compliance_not_approved: 'Prüfung (Compliance) nicht genehmigt',
  blocked_existing: 'Marktfreigabe gesperrt/widerrufen – nur im Einzelvorgang änderbar',
  already_granted: 'Bereits erteilt – Änderung nur im Einzelvorgang',
  already_granted_differs: 'Bereits erteilt mit anderem Nachweis oder anderer Gültigkeit – nur im Einzelvorgang änderbar',
  existing_price_confirmation: 'Entwurf mit vorhandener Preisbestätigung – nur im Einzelvorgang änderbar',
  evidence_missing: 'Nachweis fehlt oder ist zu kurz',
  price_evidence_missing: 'Preisnachweis fehlt oder ist zu kurz',
  version_conflict: 'Zwischenzeitlich geändert – Übersicht neu laden',
  product_not_found: 'Gerät nicht gefunden',
  invalid_item: 'Ungültiger Eintrag',
  invalid_release_evidence_or_interval: 'Nachweis oder Gültigkeit ungültig',
  invalid_price_attestation: 'Preisbestätigung ungültig',
  forbidden: 'Nicht berechtigt',
};
export const reasonText = (code: string | null | undefined): string => (code ? code.split(',').map(part => REASONS[part.trim()] ?? part.trim()).join('; ') : '');
export const OUTCOME_LABELS: Record<BulkOutcome, string> = { granted: 'Freigegeben', unchanged: 'Unverändert (bereits identisch erteilt)', skipped: 'Übersprungen', failed: 'Fehler' };
export const MARKET_LABELS: Record<string, string> = { draft: 'Entwurf', granted: 'Erteilt', blocked: 'Gesperrt' };

/** Gründe, warum ein Gerät nicht in die Sammelfreigabe darf; dieselben Regeln prüft der Server erneut.
 * Eine fehlende Prüfung (Compliance) blockiert das Speichern nicht (Entscheidung 24.12.2026) – sie hält nur die Übertragung gesperrt, siehe exportHint. */
export function blockReasons(row: BulkRow): string[] {
  if (row.market_status === 'blocked') return ['blocked_existing'];
  if (row.market_status === 'granted') return ['already_granted'];
  const out: string[] = [];
  if (row.master_status !== 'published') out.push('master_not_published');
  if (!row.commerce_online) out.push('commerce_not_online');
  return out;
}
/** Grund, warum die gespeicherte Freigabe noch nicht an Commerce/Beauty übertragen wird; null = Übertragung offen. */
export const exportHint = (row: Pick<BulkRow, 'compliance_present' | 'compliance_approved'>): string | null => (row.compliance_approved ? null : row.compliance_present ? 'compliance_not_approved' : 'compliance_missing');
export const exportHintText = (code: string | null | undefined): string => (code ? `Wird gespeichert, Übertragung an Commerce/Beauty bleibt gesperrt: ${reasonText(code)}` : '');
export const selectable = (row: BulkRow): boolean => blockReasons(row).length === 0;

export function groupsOf(rows: BulkRow[]): string[] {
  return [...new Set(rows.map(row => (row.product_group ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
}
export function filterRows(rows: BulkRow[], filter: BulkFilter): BulkRow[] {
  const q = filter.q.trim().toLocaleLowerCase('de');
  return rows.filter(row => {
    if (q && !`${row.name ?? ''} ${row.alix_product_id ?? ''} ${row.product_group ?? ''}`.toLocaleLowerCase('de').includes(q)) return false;
    if (filter.group !== 'all' && (row.product_group ?? '').trim() !== filter.group) return false;
    if (filter.market !== 'all' && (row.market_status ?? 'none') !== filter.market) return false;
    if (filter.eligible !== 'all' && selectable(row) !== (filter.eligible === 'eligible')) return false;
    return true;
  });
}

const evidenceFor = (row: BulkRow, form: BulkForm) => (form.useIndividual && form.individual[row.product_id]?.trim()) || form.evidence.trim();
const priceEvidenceFor = (row: BulkRow, form: BulkForm) => (form.useIndividual && form.priceIndividual[row.product_id]?.trim()) || form.priceEvidence.trim();
const time = (value: string): string | null | undefined => { try { return releaseUTC(value); } catch { return undefined; } };

/** Vollständige Eingabeprüfung vor dem Absenden; leere Liste = absendbar. */
export function bulkErrors(selected: BulkRow[], form: BulkForm): string[] {
  const errors: string[] = [];
  if (!selected.length) errors.push('Kein freigabefähiges Gerät ausgewählt.');
  if (selected.length > BULK_MAX) errors.push(`Höchstens ${BULK_MAX} Geräte je Sammelfreigabe.`);
  const missing = selected.filter(row => evidenceFor(row, form).length < MIN_EVIDENCE);
  if (missing.length) errors.push(form.useIndividual ? `Nachweis (mindestens ${MIN_EVIDENCE} Zeichen) fehlt für: ${missing.slice(0, 5).map(row => row.name).join(', ')}${missing.length > 5 ? ` und ${missing.length - 5} weitere` : ''}` : `Gemeinsamer Nachweis (mindestens ${MIN_EVIDENCE} Zeichen) erforderlich.`);
  const from = time(form.from), until = time(form.until);
  if (from === undefined || until === undefined) errors.push('Ungültige Zeitangabe.');
  else if (!from) errors.push('Gültigkeitsbeginn (UTC) erforderlich.');
  else if (until && until <= from) errors.push('Gültigkeitsende muss nach dem Beginn liegen.');
  if (!form.confirmed) errors.push('Bestätigung erforderlich, dass der Nachweis jedes ausgewählte Gerät abdeckt.');
  if (form.price) {
    const priced = selected.filter(row => row.price_public_eur);
    const priceFrom = time(form.priceFrom), priceUntil = time(form.priceUntil);
    if (!priced.length) errors.push('Kein ausgewähltes Gerät hat einen eindeutig öffentlichen EUR-Preis für Deutschland; Preisbestätigung abwählen.');
    if (priceFrom === undefined || priceUntil === undefined) errors.push('Ungültige Zeitangabe bei der Preisgültigkeit.');
    else if (!priceFrom) errors.push('Beginn der Preisgültigkeit (UTC) erforderlich.');
    else {
      if (from && priceFrom < from) errors.push('Preisgültigkeit darf nicht vor der Marktfreigabe beginnen.');
      if (priceUntil && priceUntil <= priceFrom) errors.push('Ende der Preisgültigkeit muss nach deren Beginn liegen.');
      if (until && (!priceUntil || priceUntil > until)) errors.push('Preisgültigkeit muss spätestens mit der Marktfreigabe enden.');
    }
    if (priced.some(row => priceEvidenceFor(row, form).length < MIN_EVIDENCE)) errors.push(`Preisnachweis (mindestens ${MIN_EVIDENCE} Zeichen) für jedes Gerät mit öffentlichem Preis erforderlich.`);
    if (!form.priceConfirmed) errors.push('Bestätigung erforderlich, dass der Preisnachweis jeden bestätigten Preis abdeckt.');
  }
  return errors;
}

/** Aufrufparameter der Sammelfunktion; die gesehene Version je Gerät verhindert stilles Überschreiben. */
export function bulkArgs(selected: BulkRow[], form: BulkForm) {
  return {
    p_items: selected.map(row => {
      const own = form.useIndividual ? form.individual[row.product_id]?.trim() : '';
      const ownPrice = form.useIndividual && form.price ? form.priceIndividual[row.product_id]?.trim() : '';
      return { product_id: row.product_id, expected_version: row.market_version, ...(own ? { evidence: own } : {}), ...(ownPrice ? { price_evidence: ownPrice } : {}) };
    }),
    p_evidence: form.evidence.trim(),
    p_valid_from: releaseUTC(form.from),
    p_valid_until: releaseUTC(form.until),
    p_confirmed: form.confirmed === true,
    p_price_confirmed: form.price === true && form.priceConfirmed === true,
    p_price_valid_from: form.price ? releaseUTC(form.priceFrom) : null,
    p_price_valid_until: form.price ? releaseUTC(form.priceUntil) : null,
    p_price_evidence: form.price ? form.priceEvidence.trim() || null : null,
  };
}

export type SyncReport = { ok: boolean; attempts: number; message: string };
/** Genau ein Abgleich je Sammelvorgang, höchstens `attempts` Versuche mit wachsender Pause – nie einer je Gerät. */
export async function syncWithRetry(sync: () => Promise<unknown>, attempts = 3, wait: (ms: number) => Promise<unknown> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<SyncReport> {
  let message = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { await sync(); return { ok: true, attempts: attempt, message: 'Signierter Marktabgleich bestätigt.' }; }
    catch (error) { message = error instanceof Error ? error.message : 'Marktabgleich ausstehend'; if (attempt < attempts) await wait(2000 * attempt); }
  }
  return { ok: false, attempts, message };
}

export const bulkApi = {
  overview: async (): Promise<BulkRow[]> => { const { data, error } = await (supabase as any).rpc('ph_market_release_bulk_overview'); if (error) throw Error(error.message); return data ?? []; },
  release: async (args: ReturnType<typeof bulkArgs>): Promise<BulkResponse> => { const { data, error } = await (supabase as any).rpc('ph_market_release_bulk_de', args); if (error) throw Error(error.message); return data; },
  sync: () => marketApi.sync(),
};
