/**
 * Sammelaktion „Deutsche Preise bestätigen“ und Abgleichstatus der Sammelfreigabe Deutschland.
 * Bestätigt ausschließlich bereits gespeicherte, öffentlich gekennzeichnete EUR-Preise für bereits erteilte Marktfreigaben;
 * hier wird nie ein Preis geändert, eine Preisanzeige eingeschaltet oder eine Marktfreigabe neu erteilt.
 */
import { supabase } from '@/integrations/supabase/client';
import { BULK_MAX, MIN_EVIDENCE, reasonText, type BulkRow } from './marketBulk';
import { releaseUTC } from './marketRelease';

export type PriceOutcome = 'confirmed' | 'unchanged' | 'skipped' | 'failed';
export type PriceResult = { product_id: string; outcome: PriceOutcome; reason: string | null; version: number | null };
export type PriceResponse = { requested: number; confirmed: number; unchanged: number; skipped: number; failed: number; results: PriceResult[] };
export type PriceForm = { evidence: string; useIndividual: boolean; individual: Record<string, string>; from: string; until: string; confirmed: boolean; transfer: boolean };
export const emptyPriceForm = (): PriceForm => ({ evidence: '', useIndividual: false, individual: {}, from: '', until: '', confirmed: false, transfer: false });
export const PRICE_OUTCOME_LABELS: Record<PriceOutcome, string> = { confirmed: 'Preis bestätigt', unchanged: 'Unverändert (bereits identisch bestätigt)', skipped: 'Übersprungen', failed: 'Fehler' };
export const COMPLIANCE_LABELS: Record<BulkRow['compliance_status'], string> = { approved: 'Genehmigt', pending: 'Ausstehend', not_approved: 'Nicht genehmigt', none: 'Kein Datensatz' };
export const COMMERCE_LABELS: Record<BulkRow['commerce_state'], string> = { on: 'Ein', hold: 'Angehalten', off: 'Aus' };

/** Gründe, warum der Preis eines Geräts nicht in die Sammelbestätigung darf; der Server prüft dieselben Regeln erneut. */
export function priceBlockReasons(row: BulkRow, now = Date.now()): string[] {
  if (row.market_status === 'blocked') return ['blocked_existing'];
  if (!row.market_status) return ['no_release'];
  if (row.market_status !== 'granted') return ['not_granted'];
  if (row.market_valid_until && Date.parse(row.market_valid_until) <= now) return ['release_expired'];
  if (!row.price.eligible) return [row.price.reason ?? 'price_not_exportable'];
  if (row.price_confirmed) return ['price_already_confirmed'];
  return [];
}
export const priceSelectable = (row: BulkRow): boolean => priceBlockReasons(row).length === 0;

const names = (rows: BulkRow[]) => `${rows.slice(0, 5).map(row => row.name).join(', ')}${rows.length > 5 ? ` und ${rows.length - 5} weitere` : ''}`;
const time = (value: string): string | null | undefined => { try { return releaseUTC(value); } catch { return undefined; } };
const evidenceFor = (row: BulkRow, form: PriceForm) => (form.useIndividual && form.individual[row.product_id]?.trim()) || form.evidence.trim();

/** Vollständige Eingabeprüfung vor dem Absenden; leere Liste = absendbar. */
export function priceErrors(selected: BulkRow[], form: PriceForm): string[] {
  const errors: string[] = [];
  if (!selected.length) errors.push('Kein bestätigungsfähiger Preis ausgewählt.');
  if (selected.length > BULK_MAX) errors.push(`Höchstens ${BULK_MAX} Geräte je Sammelbestätigung.`);
  const missing = selected.filter(row => evidenceFor(row, form).length < MIN_EVIDENCE);
  if (missing.length) errors.push(form.useIndividual ? `Preisnachweis (mindestens ${MIN_EVIDENCE} Zeichen) fehlt für: ${names(missing)}` : `Gemeinsamer Preisnachweis (mindestens ${MIN_EVIDENCE} Zeichen) erforderlich.`);
  const from = time(form.from), until = time(form.until);
  if (from === undefined || until === undefined) errors.push('Ungültige Zeitangabe.');
  else if (!from) errors.push('Beginn der Preisgültigkeit (UTC) erforderlich.');
  else {
    if (until && until <= from) errors.push('Ende der Preisgültigkeit muss nach deren Beginn liegen.');
    const early = selected.filter(row => row.market_valid_from && Date.parse(from) < Date.parse(row.market_valid_from));
    if (early.length) errors.push(`Preisgültigkeit beginnt vor der Marktfreigabe bei: ${names(early)}`);
    const late = selected.filter(row => row.market_valid_until && (!until || Date.parse(until) > Date.parse(row.market_valid_until)));
    if (late.length) errors.push(`Preisgültigkeit muss spätestens mit der Marktfreigabe enden bei: ${names(late)}`);
  }
  if (!form.confirmed) errors.push('Bestätigung erforderlich, dass der Preisnachweis jeden ausgewählten Preis abdeckt.');
  if (!form.transfer) errors.push('Ausdrückliche Freigabe der Übertragung dieser Preise an ALIX Commerce erforderlich.');
  return errors;
}

/** Aufrufparameter; gesehene Version und gesehener Preis-Fingerabdruck verhindern stilles Bestätigen eines geänderten Stands. */
export function priceArgs(selected: BulkRow[], form: PriceForm) {
  return {
    p_items: selected.map(row => {
      const own = form.useIndividual ? form.individual[row.product_id]?.trim() : '';
      return { product_id: row.product_id, expected_version: row.market_version, expected_price_hash: row.price_hash, ...(own ? { price_evidence: own } : {}) };
    }),
    p_price_evidence: form.evidence.trim(),
    p_price_valid_from: releaseUTC(form.from),
    p_price_valid_until: releaseUTC(form.until),
    p_confirmed: form.confirmed === true,
    p_transfer_confirmed: form.transfer === true,
  };
}

/** Engster gemeinsamer Zeitraum aller ausgewählten Marktfreigaben als Eingabehilfe (Minutenraster, UTC). */
export function suggestWindow(selected: { market_valid_from: string | null; market_valid_until: string | null }[]): { from: string; until: string } {
  const starts = selected.map(row => Date.parse(row.market_valid_from ?? '')).filter(Number.isFinite);
  const ends = selected.map(row => Date.parse(row.market_valid_until ?? '')).filter(Number.isFinite);
  const local = (ms: number) => new Date(ms).toISOString().slice(0, 16);
  return { from: starts.length ? local(Math.ceil(Math.max(...starts) / 60_000) * 60_000) : '', until: ends.length ? local(Math.floor(Math.min(...ends) / 60_000) * 60_000) : '' };
}

export const formatUTC = (iso: string | null | undefined): string => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? `${new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }).format(ms)} UTC` : '—';
};
/** Anzeige des gespeicherten deutschen Preises mit Währung und Basis; ohne eindeutigen Betrag wird keiner erfunden. */
export function priceText(row: BulkRow): string {
  const p = row.price;
  if (!p.present) return 'Kein deutscher Preis';
  if (p.amount == null || !p.currency) return p.currency ? `Kein eindeutiger Betrag (${p.currency})` : 'Kein eindeutiger Betrag';
  let amount = `${p.amount} ${p.currency}`;
  try { amount = new Intl.NumberFormat('de-DE', { style: 'currency', currency: p.currency }).format(p.amount); } catch { /* unbekannter Währungscode: Rohwert anzeigen */ }
  return [amount, p.basis === 'gross' ? 'brutto' : p.basis === 'net' ? 'netto' : '', p.vat_rate != null ? `· ${p.vat_rate} % USt` : ''].filter(Boolean).join(' ');
}
export function priceProofText(row: BulkRow): string {
  if (row.price_confirmed) return `Bestätigt ${formatUTC(row.price_confirmed_at)} · gültig ${formatUTC(row.price_valid_from)} bis ${row.price_valid_until ? formatUTC(row.price_valid_until) : 'unbefristet'}`;
  if (row.price_stale) return 'Veraltet – Preis nach der Bestätigung geändert';
  return 'Nicht bestätigt';
}

/** Geprüfter Stand des letzten signierten Commerce/de-Abgleichs (nur lesend). */
export type SyncStatus = {
  status: 'valid' | 'invalid' | 'missing'; seq: number | null; previous_seq: number | null; issued_at: string | null; age_seconds: number | null; pinned: boolean;
  hash_ok: boolean; signature_ok: boolean; contract_ok: boolean; manifest_ok: boolean; provisional_signature: boolean;
  products: number; releases_de: number; with_price: number; with_uvp?: number; beauty_excluded?: number; de: { id: string; price: boolean; uvp?: boolean; beauty_excluded?: boolean; valid_until: string | null }[];
  health: { checked_at: string | null; healthy: boolean; fresh: boolean };
};
export type LiveExport = { known: boolean; seq: number | null; ids: Map<string, { price: boolean }> };
export const liveExport = (status?: SyncStatus | null): LiveExport => status?.status === 'valid'
  ? { known: true, seq: status.seq, ids: new Map(status.de.map(entry => [entry.id, { price: entry.price }])) }
  : { known: false, seq: null, ids: new Map() };

export type ExportView = { label: string; tone: 'ok' | 'warn' | 'off' };
/** Tatsächlicher Exportstand: erwarteter Stand laut Server-Regeln, abgeglichen mit dem letzten gültig signierten Abgleich. */
export function exportStatus(row: BulkRow, live: LiveExport): ExportView {
  const why = reasonText(row.export_reason) || 'Voraussetzung fehlt';
  if (!live.known) return row.export_expected ? { label: 'Exportfähig – Abgleichstand nicht geprüft', tone: 'warn' } : { label: `Nicht exportfähig: ${why}`, tone: 'off' };
  const entry = live.ids.get(row.product_id);
  if (entry && row.export_expected) return { label: `Im signierten Abgleich Nr. ${live.seq} · ${entry.price ? 'mit Preis' : 'Preis auf Anfrage'}`, tone: 'ok' };
  if (entry) return { label: `Noch im Abgleich Nr. ${live.seq}, entfällt beim nächsten Lauf: ${why}`, tone: 'warn' };
  if (row.export_expected) return { label: 'Exportfähig – noch nicht im signierten Abgleich', tone: 'warn' };
  return { label: `Nicht exportiert: ${why}`, tone: 'off' };
}

export const priceApi = {
  confirmPrices: async (args: ReturnType<typeof priceArgs>): Promise<PriceResponse> => { const { data, error } = await (supabase as any).rpc('ph_market_release_bulk_price_de', args); if (error) throw Error(error.message); return data; },
  status: async (): Promise<SyncStatus> => { const { data, error } = await supabase.functions.invoke('product-cloud-shadow', { body: { mode: 'status', area: 'live' } }); if (error || !data?.status) throw Error('Abgleichstatus nicht abrufbar'); return data as SyncStatus; },
};
