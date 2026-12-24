import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { emptyUvpFilter, emptyUvpForm, filterUvpRows, liveUvp, normalizeUvpRow, uvpArgs, uvpBlockReasons, uvpErrors, uvpExportArgs, uvpExportView, uvpProofText, uvpReasonText, uvpSetArgs, uvpSetErrors, uvpText, type UvpRow } from './marketUvp';

const uvp = (over = {}) => ({ present: true, amount: 18900, currency: 'EUR', basis: 'net' as const, vat_rate: 19, tiered: false, eligible: true, reason: null, hash: 'h', ...over });
const row = (over: Partial<UvpRow> = {}): UvpRow => normalizeUvpRow({ product_id: 'p1', name: 'Body Glow', sku: 'alix-bodyglow', market_status: 'granted', market_valid_from: '2026-12-24T12:00:00+00:00', market_valid_until: null, release_active: true, gate_open: true, uvp: uvp(), uvp_hash: 'h', ...over });
const live = (de: any[]) => liveUvp({ status: 'valid', seq: 9, de } as any);

describe('UVP-Anzeige Beauty Shop Deutschland – Regeln', () => {
  it('lässt nur erteilte, gültige Marktfreigaben mit übertragbarer, noch nicht bestätigter UVP zu', () => {
    expect(uvpBlockReasons(row())).toEqual([]);
    expect(uvpBlockReasons(row({ market_status: null }))).toEqual(['no_release']);
    expect(uvpBlockReasons(row({ market_status: 'draft' }))).toEqual(['not_granted']);
    expect(uvpBlockReasons(row({ market_status: 'blocked' }))).toEqual(['blocked_existing']);
    expect(uvpBlockReasons(row({ market_valid_until: '2026-01-01T00:00:00Z' }), Date.parse('2026-12-24T00:00:00Z'))).toEqual(['release_expired']);
    expect(uvpBlockReasons(row({ uvp: uvp({ eligible: false, reason: 'uvp_special_price_active' }) }))).toEqual(['uvp_special_price_active']);
    expect(uvpBlockReasons(row({ uvp_current: true, uvp_status: 'confirmed' }))).toEqual(['uvp_already_confirmed']);
  });
  it('Ausschluss für den Beauty Shop hat Vorrang vor jeder UVP', () => {
    const excluded = row({ sku: null, beauty_excluded: true, uvp_status: 'excluded' });
    expect(uvpBlockReasons(excluded)).toEqual(['beauty_excluded']);
    expect(uvpProofText(excluded)).toBe('Für den Beauty Shop ausgeschlossen');
    expect(uvpExportView(excluded, live([{ id: 'p1', price: false, uvp: false, beauty_excluded: true, valid_until: null }])).label).toContain('Ausschluss im signierten Abgleich Nr. 9');
  });
  it('fehlende UVP bleibt „Preis auf Anfrage“ und erfindet keinen Betrag', () => {
    const twin = normalizeUvpRow({ product_id: 'p2', name: 'Alix Twin', market_status: 'granted' });
    expect(uvpText(twin)).toBe('Keine deutsche UVP');
    expect(uvpBlockReasons(twin)).toEqual(['uvp_missing']);
    expect(uvpReasonText('uvp_missing')).toContain('Preis auf Anfrage');
    expect(twin.uvp_export_expected).toBe(false);
  });
  it('zeigt die UVP mit Währung, Basis und Steuersatz', () => {
    expect(uvpText(row())).toMatch(/^UVP 18\.900,00\s€ netto · 19 % USt$/);
    expect(uvpText(row({ uvp: uvp({ basis: 'gross', amount: 22491 }) }))).toContain('brutto');
  });
  it('verlangt Nachweis, Gültigkeit innerhalb der Marktfreigabe und beide Bestätigungen', () => {
    const selected = [row(), row({ product_id: 'p3', name: 'Befristet', market_valid_until: '2027-01-31T00:00:00+00:00' })];
    expect(uvpErrors([], emptyUvpForm())).toContain('Keine bestätigungsfähige UVP ausgewählt.');
    const base = { ...emptyUvpForm(), evidence: 'Preisliste DE 12/2026', from: '2026-12-24T12:00', until: '2027-01-31T00:00', confirmed: true, display: true };
    expect(uvpErrors(selected, base)).toEqual([]);
    expect(uvpErrors(selected, { ...base, evidence: 'kurz' })[0]).toContain('Gemeinsamer Nachweis');
    expect(uvpErrors(selected, { ...base, from: '2026-12-01T00:00' }).join(' ')).toContain('beginnt vor der Marktfreigabe');
    expect(uvpErrors(selected, { ...base, until: '' }).join(' ')).toContain('spätestens mit der Marktfreigabe enden bei: Befristet');
    expect(uvpErrors(selected, { ...base, confirmed: false }).join(' ')).toContain('Nachweis jede ausgewählte UVP abdeckt');
    expect(uvpErrors(selected, { ...base, display: false }).join(' ')).toContain('Freigabe der UVP-Anzeige im Beauty Shop');
  });
  it('sendet gesehene Version und Fingerabdruck, nie einen Betrag', () => {
    const args = uvpArgs([row({ uvp_version: 2, uvp_hash: 'abc' })], { ...emptyUvpForm(), evidence: ' Preisliste DE 12/2026 ', from: '2026-12-24T12:00', confirmed: true, display: true });
    expect(args).toEqual({ p_items: [{ product_id: 'p1', expected_version: 2, expected_uvp_hash: 'abc' }], p_evidence: 'Preisliste DE 12/2026', p_valid_from: '2026-12-24T12:00:00.000Z', p_valid_until: null, p_confirmed: true, p_display_confirmed: true });
    expect(JSON.stringify(args)).not.toMatch(/18900|amount|price/);
  });
  it('Ausschluss, Zurückziehen und Schalter brauchen Begründung und ausdrückliche Bestätigung', () => {
    expect(uvpSetErrors('kurz', true)).toHaveLength(1);
    expect(uvpSetErrors('Dublette ohne SKU', false)).toHaveLength(1);
    expect(uvpSetErrors('Dublette ohne SKU', true)).toEqual([]);
    expect(uvpSetArgs(row({ uvp_version: 3 }), 'exclude', ' Dublette ohne SKU ', true)).toEqual({ p_product_id: 'p1', p_action: 'exclude', p_reason: 'Dublette ohne SKU', p_expected_version: 3, p_confirmed: true });
    expect(uvpExportArgs({ enabled: false, version: 4, updated_at: null, note: null }, true, ' Shops bereit laut Abnahme ', true)).toEqual({ p_enabled: true, p_reason: 'Shops bereit laut Abnahme', p_expected_version: 4, p_confirmed: true });
  });
  it('meldet den Abgleichstand nur aus einem gültig signierten Abgleich und nie bei ausgeschalteter Übertragung', () => {
    const confirmed = row({ uvp_current: true, uvp_status: 'confirmed', uvp_export_expected: true });
    expect(uvpExportView(confirmed, liveUvp(null)).label).toBe('UVP übertragbar – Abgleichstand nicht geprüft');
    expect(uvpExportView(confirmed, liveUvp({ status: 'invalid', seq: 9, de: [{ id: 'p1', uvp: true }] } as any)).tone).toBe('warn');
    expect(uvpExportView(confirmed, live([{ id: 'p1', price: false, uvp: true, valid_until: null }]))).toEqual({ label: 'UVP im signierten Abgleich Nr. 9', tone: 'ok' });
    expect(uvpExportView(confirmed, live([{ id: 'p1', price: false, valid_until: null }])).label).toContain('noch nicht im signierten Abgleich');
    expect(uvpExportView(row(), live([{ id: 'p1', price: false, uvp: true, valid_until: null }])).label).toContain('entfällt beim nächsten Lauf');
    expect(uvpExportView(confirmed, live([{ id: 'p1', price: false, uvp: true, valid_until: null }]), false).label).toContain('Übertragung an die Shops ist ausgeschaltet');
  });
  it('filtert nach Zustand und findet Geräte auch über die SKU', () => {
    const rows = [row(), row({ product_id: 'p2', name: 'BodyGlow', sku: null, beauty_excluded: true }), row({ product_id: 'p3', name: 'Ohne Freigabe', market_status: null }), row({ product_id: 'p4', name: 'Bestätigt', uvp_current: true })];
    expect(filterUvpRows(rows, emptyUvpFilter()).map(r => r.product_id)).toEqual(['p1', 'p2', 'p4']);
    expect(filterUvpRows(rows, { q: '', state: 'selectable' }).map(r => r.product_id)).toEqual(['p1']);
    expect(filterUvpRows(rows, { q: '', state: 'excluded' }).map(r => r.product_id)).toEqual(['p2']);
    expect(filterUvpRows(rows, { q: 'alix-bodyglow', state: 'all' }).map(r => r.product_id)).toEqual(['p1', 'p3', 'p4']);
  });
});
