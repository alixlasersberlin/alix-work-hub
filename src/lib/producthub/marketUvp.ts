/**
 * UVP-Anzeige im Beauty Shop Deutschland: getrennte, ausdrückliche Bestätigung der bereits gespeicherten deutschen UVP.
 * Hier wird nie ein Preis eingegeben oder geändert, keine Preisanzeige einer Webseite eingeschaltet und keine Marktfreigabe berührt.
 * Die UVP ist eine unverbindliche Preisempfehlung – kein Verkaufs- oder Mindestpreis; geschrieben wird nur über die geprüften Serverfunktionen.
 */
import { supabase } from '@/integrations/supabase/client';
import { BULK_MAX, MIN_EVIDENCE, reasonText } from './marketBulk';
import { formatUTC, type ExportView, type SyncStatus } from './marketBulkPrice';
import { releaseUTC } from './marketRelease';

export type UvpInfo = { present: boolean; amount: number | null; currency: string | null; basis: 'net' | 'gross' | null; vat_rate: number | null; tiered: boolean; eligible: boolean; reason: string | null; hash: string };
export type UvpRow = {
  product_id: string; name: string; sku: string | null; slug: string | null; alix_product_id: string | null; product_group: string | null; master_status: string;
  image_url: string | null; commerce_online: boolean; beauty_channel: 'on' | 'off' | 'hold' | null;
  market_status: 'draft' | 'granted' | 'blocked' | null; market_valid_from: string | null; market_valid_until: string | null; release_active: boolean; gate_open: boolean;
  uvp: UvpInfo; uvp_hash: string; uvp_status: 'confirmed' | 'revoked' | 'excluded' | null; uvp_version: number;
  uvp_valid_from: string | null; uvp_valid_until: string | null; uvp_confirmed_at: string | null; uvp_note: string | null;
  uvp_current: boolean; uvp_stale: boolean; beauty_excluded: boolean; uvp_export_expected: boolean;
};
const NO_UVP: UvpInfo = { present: false, amount: null, currency: null, basis: null, vat_rate: null, tiered: false, eligible: false, reason: 'uvp_missing', hash: '' };
/** Füllt fehlende Felder vorsichtig auf: nie „bestätigt“, „freigegeben“ oder „übertragbar“ als Vorgabe. */
export function normalizeUvpRow(raw: Partial<UvpRow> & Pick<UvpRow, 'product_id' | 'name'>): UvpRow {
  const uvp = { ...NO_UVP, ...(raw.uvp ?? {}) };
  return {
    sku: null, slug: null, alix_product_id: null, product_group: null, master_status: 'draft', image_url: null, commerce_online: false, beauty_channel: null,
    market_status: null, market_valid_from: null, market_valid_until: null, release_active: false, gate_open: false, uvp_status: null, uvp_version: 0,
    uvp_valid_from: null, uvp_valid_until: null, uvp_confirmed_at: null, uvp_note: null, uvp_current: false, uvp_stale: false, beauty_excluded: false, uvp_export_expected: false,
    ...raw, uvp, uvp_hash: raw.uvp_hash ?? uvp.hash,
  };
}

const UVP_REASONS: Record<string, string> = {
  uvp_missing: 'Keine deutsche UVP hinterlegt – Shop zeigt „Preis auf Anfrage“',
  uvp_amount_invalid: 'UVP-Betrag ungültig',
  uvp_currency_not_eur: 'Währung der UVP ist nicht EUR',
  uvp_basis_missing: 'Netto-/Brutto-Angabe der UVP fehlt',
  uvp_vat_missing: 'Steuersatz der UVP fehlt oder ist ungültig',
  uvp_special_price_active: 'Sonderpreis hinterlegt – die UVP wird dann nicht angezeigt',
  uvp_promo_active: 'Aktion aktiv – keine einfache UVP',
  uvp_changed: 'UVP wurde zwischenzeitlich geändert – Übersicht neu laden',
  uvp_evidence_missing: 'Nachweis bzw. Begründung fehlt oder ist zu kurz',
  uvp_before_release: 'Gültigkeit beginnt vor der Marktfreigabe',
  uvp_exceeds_release: 'Gültigkeit muss spätestens mit der Marktfreigabe enden',
  uvp_already_confirmed: 'UVP bereits bestätigt',
  uvp_already_confirmed_differs: 'UVP bereits mit anderem Nachweis oder anderer Gültigkeit bestätigt – zuerst zurückziehen',
  beauty_excluded: 'Für den Beauty Shop ausdrücklich ausgeschlossen',
  invalid_uvp_attestation: 'Gültigkeit ungültig',
  invalid_uvp_action: 'Unbekannte Aktion',
  already_excluded: 'Bereits ausgeschlossen',
  nothing_to_clear: 'Nichts zurückzuziehen',
  export_switch_unchanged: 'Übertragung ist bereits so eingestellt',
};
export const uvpReasonText = (code: string | null | undefined): string => (code ? code.split(',').map(part => UVP_REASONS[part.trim()] ?? reasonText(part.trim())).join('; ') : '');

/** Gründe, warum die UVP eines Geräts nicht in die Sammelbestätigung darf; der Server prüft dieselben Regeln erneut. */
export function uvpBlockReasons(row: UvpRow, now = Date.now()): string[] {
  if (row.market_status === 'blocked') return ['blocked_existing'];
  if (!row.market_status) return ['no_release'];
  if (row.market_status !== 'granted') return ['not_granted'];
  if (row.market_valid_until && Date.parse(row.market_valid_until) <= now) return ['release_expired'];
  if (row.beauty_excluded) return ['beauty_excluded'];
  if (!row.uvp.eligible) return [row.uvp.reason ?? 'uvp_missing'];
  if (row.uvp_current) return ['uvp_already_confirmed'];
  return [];
}
export const uvpSelectable = (row: UvpRow): boolean => uvpBlockReasons(row).length === 0;

export type UvpFilter = { q: string; state: 'all' | 'selectable' | 'confirmed' | 'open' | 'missing' | 'excluded' | 'released' };
export const emptyUvpFilter = (): UvpFilter => ({ q: '', state: 'released' });
export function filterUvpRows(rows: UvpRow[], filter: UvpFilter): UvpRow[] {
  const q = filter.q.trim().toLocaleLowerCase('de');
  return rows.filter(row => {
    if (q && !`${row.name} ${row.sku ?? ''} ${row.slug ?? ''} ${row.alix_product_id ?? ''} ${row.product_group ?? ''}`.toLocaleLowerCase('de').includes(q)) return false;
    switch (filter.state) {
      case 'released': return row.market_status === 'granted';
      case 'selectable': return uvpSelectable(row);
      case 'confirmed': return row.uvp_current;
      case 'open': return row.market_status === 'granted' && row.uvp.eligible && !row.uvp_current && !row.beauty_excluded;
      case 'missing': return row.market_status === 'granted' && !row.uvp.eligible;
      case 'excluded': return row.beauty_excluded;
      default: return true;
    }
  });
}

export type UvpForm = { evidence: string; useIndividual: boolean; individual: Record<string, string>; from: string; until: string; confirmed: boolean; display: boolean };
export const emptyUvpForm = (): UvpForm => ({ evidence: '', useIndividual: false, individual: {}, from: '', until: '', confirmed: false, display: false });
const names = (rows: UvpRow[]) => `${rows.slice(0, 5).map(row => row.name).join(', ')}${rows.length > 5 ? ` und ${rows.length - 5} weitere` : ''}`;
const time = (value: string): string | null | undefined => { try { return releaseUTC(value); } catch { return undefined; } };
const evidenceFor = (row: UvpRow, form: UvpForm) => (form.useIndividual && form.individual[row.product_id]?.trim()) || form.evidence.trim();

/** Vollständige Eingabeprüfung vor dem Absenden; leere Liste = absendbar. */
export function uvpErrors(selected: UvpRow[], form: UvpForm): string[] {
  const errors: string[] = [];
  if (!selected.length) errors.push('Keine bestätigungsfähige UVP ausgewählt.');
  if (selected.length > BULK_MAX) errors.push(`Höchstens ${BULK_MAX} Geräte je Sammelbestätigung.`);
  const missing = selected.filter(row => evidenceFor(row, form).length < MIN_EVIDENCE);
  if (missing.length) errors.push(form.useIndividual ? `Nachweis (mindestens ${MIN_EVIDENCE} Zeichen) fehlt für: ${names(missing)}` : `Gemeinsamer Nachweis (mindestens ${MIN_EVIDENCE} Zeichen) erforderlich.`);
  const from = time(form.from), until = time(form.until);
  if (from === undefined || until === undefined) errors.push('Ungültige Zeitangabe.');
  else if (!from) errors.push('Beginn der Gültigkeit (UTC) erforderlich.');
  else {
    if (until && until <= from) errors.push('Ende der Gültigkeit muss nach deren Beginn liegen.');
    const early = selected.filter(row => row.market_valid_from && Date.parse(from) < Date.parse(row.market_valid_from));
    if (early.length) errors.push(`Gültigkeit beginnt vor der Marktfreigabe bei: ${names(early)}`);
    const late = selected.filter(row => row.market_valid_until && (!until || Date.parse(until) > Date.parse(row.market_valid_until)));
    if (late.length) errors.push(`Gültigkeit muss spätestens mit der Marktfreigabe enden bei: ${names(late)}`);
  }
  if (!form.confirmed) errors.push('Bestätigung erforderlich, dass der Nachweis jede ausgewählte UVP abdeckt.');
  if (!form.display) errors.push('Ausdrückliche Freigabe der UVP-Anzeige im Beauty Shop Deutschland erforderlich.');
  return errors;
}
/** Aufrufparameter; gesehene Version und gesehener UVP-Fingerabdruck verhindern das stille Bestätigen eines geänderten Stands. */
export function uvpArgs(selected: UvpRow[], form: UvpForm) {
  return {
    p_items: selected.map(row => {
      const own = form.useIndividual ? form.individual[row.product_id]?.trim() : '';
      return { product_id: row.product_id, expected_version: row.uvp_version, expected_uvp_hash: row.uvp_hash, ...(own ? { evidence: own } : {}) };
    }),
    p_evidence: form.evidence.trim(),
    p_valid_from: releaseUTC(form.from),
    p_valid_until: releaseUTC(form.until),
    p_confirmed: form.confirmed === true,
    p_display_confirmed: form.display === true,
  };
}
export type UvpAction = 'exclude' | 'clear';
export const uvpSetErrors = (reason: string, confirmed: boolean): string[] => [
  ...(reason.trim().length < MIN_EVIDENCE ? [`Begründung (mindestens ${MIN_EVIDENCE} Zeichen) erforderlich.`] : []),
  ...(confirmed ? [] : ['Ausdrückliche Bestätigung erforderlich.']),
];
export const uvpSetArgs = (row: UvpRow, action: UvpAction, reason: string, confirmed: boolean) => ({ p_product_id: row.product_id, p_action: action, p_reason: reason.trim(), p_expected_version: row.uvp_version, p_confirmed: confirmed === true });

/** Anzeige der gespeicherten deutschen UVP mit Währung und Basis; ohne eindeutigen Betrag wird keiner erfunden. */
export function uvpText(row: UvpRow): string {
  const u = row.uvp;
  if (!u.present || u.amount == null) return 'Keine deutsche UVP';
  let amount = `${u.amount} ${u.currency ?? ''}`.trim();
  if (u.currency) try { amount = new Intl.NumberFormat('de-DE', { style: 'currency', currency: u.currency }).format(u.amount); } catch { /* unbekannter Währungscode: Rohwert anzeigen */ }
  return ['UVP', amount, u.basis === 'gross' ? 'brutto' : u.basis === 'net' ? 'netto' : '', u.vat_rate != null ? `· ${u.vat_rate} % USt` : ''].filter(Boolean).join(' ');
}
export function uvpProofText(row: UvpRow): string {
  if (row.beauty_excluded) return 'Für den Beauty Shop ausgeschlossen';
  if (row.uvp_current) return `Bestätigt ${formatUTC(row.uvp_confirmed_at)} · gültig ${formatUTC(row.uvp_valid_from)} bis ${row.uvp_valid_until ? formatUTC(row.uvp_valid_until) : 'unbefristet'}`;
  if (row.uvp_stale) return 'Veraltet – UVP nach der Bestätigung geändert';
  if (row.uvp_status === 'revoked') return 'Zurückgezogen';
  return 'Nicht bestätigt';
}

export type LiveUvp = { known: boolean; seq: number | null; ids: Map<string, { uvp: boolean; excluded: boolean }> };
export const liveUvp = (status?: SyncStatus | null): LiveUvp => status?.status === 'valid'
  ? { known: true, seq: status.seq, ids: new Map(status.de.map(entry => [entry.id, { uvp: entry.uvp === true, excluded: entry.beauty_excluded === true }])) }
  : { known: false, seq: null, ids: new Map() };
/** Tatsächlicher Stand der UVP im letzten gültig signierten Abgleich; ohne geprüften Abgleich nur der erwartete Stand. */
export function uvpExportView(row: UvpRow, live: LiveUvp, enabled = true): ExportView {
  // Solange die Übertragung ausgeschaltet ist, verlässt kein Beauty-Feld ALIX Work – auch keine bestätigte UVP.
  if (!enabled) return row.uvp_export_expected || row.beauty_excluded ? { label: 'Gespeichert – Übertragung an die Shops ist ausgeschaltet', tone: 'warn' } : { label: 'Keine UVP im Abgleich erwartet', tone: 'off' };
  const entry = live.known ? live.ids.get(row.product_id) : undefined;
  if (row.beauty_excluded) return live.known && row.release_active && row.gate_open && !entry?.excluded ? { label: 'Ausschluss gespeichert – noch nicht im signierten Abgleich', tone: 'warn' } : { label: entry?.excluded ? `Ausschluss im signierten Abgleich Nr. ${live.seq}` : 'Ausgeschlossen – keine UVP', tone: 'off' };
  if (!live.known) return row.uvp_export_expected ? { label: 'UVP übertragbar – Abgleichstand nicht geprüft', tone: 'warn' } : { label: 'Keine UVP im Abgleich erwartet', tone: 'off' };
  if (entry?.uvp && row.uvp_export_expected) return { label: `UVP im signierten Abgleich Nr. ${live.seq}`, tone: 'ok' };
  if (entry?.uvp) return { label: `Noch im Abgleich Nr. ${live.seq}, entfällt beim nächsten Lauf`, tone: 'warn' };
  if (row.uvp_export_expected) return { label: 'UVP übertragbar – noch nicht im signierten Abgleich', tone: 'warn' };
  return { label: entry ? 'Im Abgleich ohne UVP („Preis auf Anfrage“)' : 'Nicht im Abgleich', tone: 'off' };
}

export type UvpOutcome = 'confirmed' | 'unchanged' | 'skipped' | 'failed';
export type UvpResult = { product_id: string; outcome: UvpOutcome; reason: string | null; version: number | null };
export type UvpResponse = { requested: number; confirmed: number; unchanged: number; skipped: number; failed: number; results: UvpResult[] };
export const UVP_OUTCOME_LABELS: Record<UvpOutcome, string> = { confirmed: 'UVP bestätigt', unchanged: 'Unverändert (bereits identisch bestätigt)', skipped: 'Übersprungen', failed: 'Fehler' };
export const BEAUTY_CHANNEL_LABELS: Record<string, string> = { on: 'Im Beauty-Katalog', off: 'Beauty-Kanal aus', hold: 'Beauty-Kanal angehalten' };

/** Stufenschalter: erst wenn Commerce und Beauty das neue Feld verarbeiten, darf es im signierten Abgleich erscheinen. */
export type UvpExportState = { enabled: boolean; version: number; updated_at: string | null; note: string | null };
export const uvpExportArgs = (state: UvpExportState, enable: boolean, reason: string, confirmed: boolean) => ({ p_enabled: enable, p_reason: reason.trim(), p_expected_version: state.version, p_confirmed: confirmed === true });

export const uvpApi = {
  exportState: async (): Promise<UvpExportState> => { const { data, error } = await (supabase as any).rpc('ph_market_release_uvp_export_state'); if (error) throw Error(error.message); return { enabled: data?.enabled === true, version: data?.version ?? 0, updated_at: data?.updated_at ?? null, note: data?.note ?? null }; },
  setExport: async (args: ReturnType<typeof uvpExportArgs>): Promise<{ enabled: boolean; version: number }> => { const { data, error } = await (supabase as any).rpc('ph_market_release_uvp_export_set', args); if (error) throw Error(error.message); return data; },
  overview: async (): Promise<UvpRow[]> => { const { data, error } = await (supabase as any).rpc('ph_market_release_uvp_overview'); if (error) throw Error(error.message); return (data ?? []).map(normalizeUvpRow); },
  confirmUvp: async (args: ReturnType<typeof uvpArgs>): Promise<UvpResponse> => { const { data, error } = await (supabase as any).rpc('ph_market_release_bulk_uvp_de', args); if (error) throw Error(error.message); return data; },
  setUvp: async (args: ReturnType<typeof uvpSetArgs>): Promise<{ product_id: string; status: string; version: number }> => { const { data, error } = await (supabase as any).rpc('ph_market_release_uvp_set_de', args); if (error) throw Error(error.message); return data; },
};
