import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { normalizeRow, type BulkRow } from './marketBulk';
import { emptyPriceForm, exportStatus, liveExport, priceArgs, priceBlockReasons, priceErrors, priceProofText, priceSelectable, priceText, suggestWindow, type SyncStatus } from './marketBulkPrice';

const eur = (over = {}) => ({ present: true, currency: 'EUR', amount: 2999, basis: 'net' as const, vat_rate: 19, country_public: true, global_public: true, eligible: true, reason: null, ...over });
const row = (over: Partial<BulkRow> = {}): BulkRow => normalizeRow({ product_id: 'p1', name: 'Gerät A', master_status: 'published', commerce_online: true, market_status: 'granted', market_version: 1, market_valid_from: '2026-12-24T12:05:00+00:00', market_valid_until: '2027-12-31T09:00:00+00:00', price: eur(), price_hash: 'h1', export_expected: true, ...over });
const form = (over = {}) => ({ ...emptyPriceForm(), evidence: 'Preisliste DE 12/2026', from: '2026-12-24T12:05', until: '2027-12-31T09:00', confirmed: true, transfer: true, ...over });
const now = Date.parse('2026-12-24T13:00:00Z');
const status = (over: Partial<SyncStatus> = {}): SyncStatus => ({ status: 'valid', seq: 5, previous_seq: 4, issued_at: '2026-12-24T12:07:00.000Z', age_seconds: 10, pinned: false, hash_ok: true, signature_ok: true, contract_ok: true, manifest_ok: true, provisional_signature: true, products: 375, releases_de: 1, with_price: 1, de: [{ id: 'p1', price: true, valid_until: null }], health: { checked_at: null, healthy: false, fresh: false }, ...over });

describe('Preisbestätigung Deutschland – Regeln', () => {
  it('lässt nur erteilte, gültige Marktfreigaben mit öffentlichem eindeutigem EUR-Preis zu', () => {
    expect(priceSelectable(row())).toBe(true);
    expect(priceBlockReasons(row({ market_status: null }), now)).toEqual(['no_release']);
    expect(priceBlockReasons(row({ market_status: 'draft' }), now)).toEqual(['not_granted']);
    expect(priceBlockReasons(row({ market_valid_until: '2026-12-24T12:59:00+00:00' }), now)).toEqual(['release_expired']);
    expect(priceBlockReasons(row({ price: eur({ eligible: false, reason: 'price_not_public_global' }) }), now)).toEqual(['price_not_public_global']);
    expect(priceBlockReasons(row({ price: eur({ present: false, eligible: false, reason: 'price_missing' }) }), now)).toEqual(['price_missing']);
  });
  it('überschreibt weder Widerrufe noch bereits bestätigte Preise', () => {
    expect(priceBlockReasons(row({ market_status: 'blocked' }), now)).toEqual(['blocked_existing']);
    expect(priceBlockReasons(row({ price_confirmed: true }), now)).toEqual(['price_already_confirmed']);
    expect(priceSelectable(row({ price_stale: true, price_confirmed: false }))).toBe(true);
  });
  it('verlangt Preisnachweis, Gültigkeit innerhalb der Marktfreigabe und beide Bestätigungen', () => {
    expect(priceErrors([row()], form())).toEqual([]);
    expect(priceErrors([], form())).toContain('Kein bestätigungsfähiger Preis ausgewählt.');
    expect(priceErrors([row()], form({ evidence: 'kurz' }))[0]).toMatch(/Gemeinsamer Preisnachweis/);
    expect(priceErrors([row()], form({ from: '' }))).toContain('Beginn der Preisgültigkeit (UTC) erforderlich.');
    expect(priceErrors([row()], form({ from: '2026-12-24T12:04' }))).toContain('Preisgültigkeit beginnt vor der Marktfreigabe bei: Gerät A');
    expect(priceErrors([row()], form({ until: '' }))).toContain('Preisgültigkeit muss spätestens mit der Marktfreigabe enden bei: Gerät A');
    expect(priceErrors([row()], form({ until: '2028-01-01T00:00' }))).toContain('Preisgültigkeit muss spätestens mit der Marktfreigabe enden bei: Gerät A');
    expect(priceErrors([row({ market_valid_until: null })], form({ until: '' }))).toEqual([]);
    expect(priceErrors([row()], form({ confirmed: false }))[0]).toMatch(/Preisnachweis jeden ausgewählten Preis/);
    expect(priceErrors([row()], form({ transfer: false }))[0]).toMatch(/Ausdrückliche Freigabe der Übertragung/);
  });
  it('akzeptiert individuelle Preisnachweise und meldet fehlende je Gerät', () => {
    const rows = [row(), row({ product_id: 'p2', name: 'Gerät B', price_hash: 'h2' })];
    expect(priceErrors(rows, form({ evidence: '', useIndividual: true, individual: { p1: 'Preisblatt A 2026' } }))[0]).toMatch(/fehlt für: Gerät B/);
    const ok = form({ evidence: '', useIndividual: true, individual: { p1: 'Preisblatt A 2026', p2: 'Preisblatt B 2026' } });
    expect(priceErrors(rows, ok)).toEqual([]);
    expect(priceArgs(rows, ok).p_items).toEqual([{ product_id: 'p1', expected_version: 1, expected_price_hash: 'h1', price_evidence: 'Preisblatt A 2026' }, { product_id: 'p2', expected_version: 1, expected_price_hash: 'h2', price_evidence: 'Preisblatt B 2026' }]);
  });
  it('übergibt gesehene Version und Preisstand und enthält nie einen Betrag oder Status', () => {
    const args = priceArgs([row({ market_version: 4 })], form());
    expect(args).toEqual({ p_items: [{ product_id: 'p1', expected_version: 4, expected_price_hash: 'h1' }], p_price_evidence: 'Preisliste DE 12/2026', p_price_valid_from: '2026-12-24T12:05:00.000Z', p_price_valid_until: '2027-12-31T09:00:00.000Z', p_confirmed: true, p_transfer_confirmed: true });
    expect(JSON.stringify(args)).not.toMatch(/amount|2999|status|granted|public/);
  });
  it('schlägt den engsten gemeinsamen Zeitraum der Marktfreigaben vor', () => {
    expect(suggestWindow([row(), row({ market_valid_from: '2026-12-25T08:00:30+00:00', market_valid_until: '2027-06-30T10:00:59+00:00' })])).toEqual({ from: '2026-12-25T08:01', until: '2027-06-30T10:00' });
    expect(suggestWindow([row({ market_valid_until: null })])).toEqual({ from: '2026-12-24T12:05', until: '' });
  });
  it('zeigt den gespeicherten Preis mit Währung und erfindet keinen Betrag', () => {
    expect(priceText(row())).toMatch(/^2\.999,00\s€ netto · 19 % USt$/);
    expect(priceText(row({ price: eur({ amount: null, eligible: false, reason: 'price_not_fixed' }) }))).toBe('Kein eindeutiger Betrag (EUR)');
    expect(priceText(row({ price: eur({ present: false, amount: null, currency: null, eligible: false }) }))).toBe('Kein deutscher Preis');
    expect(priceProofText(row())).toBe('Nicht bestätigt');
    expect(priceProofText(row({ price_stale: true }))).toMatch(/Veraltet/);
    expect(priceProofText(row({ price_confirmed: true, price_confirmed_at: '2026-12-24T12:30:00+00:00', price_valid_from: '2026-12-24T12:05:00+00:00', price_valid_until: null }))).toMatch(/^Bestätigt 24\.12\.26, 12:30 UTC · gültig 24\.12\.26, 12:05 UTC bis unbefristet$/);
  });
  it('leitet den Exportstand nur aus einem gültig signierten Abgleich ab', () => {
    const live = liveExport(status());
    expect(exportStatus(row(), live)).toEqual({ label: 'Im signierten Abgleich Nr. 5 · mit Preis', tone: 'ok' });
    expect(exportStatus(row({ product_id: 'p2' }), live)).toEqual({ label: 'Exportfähig – noch nicht im signierten Abgleich', tone: 'warn' });
    expect(exportStatus(row({ export_expected: false, export_reason: 'commerce_not_online' }), live).label).toBe('Noch im Abgleich Nr. 5, entfällt beim nächsten Lauf: ALIX Commerce nicht eingeschaltet oder angehalten');
    expect(exportStatus(row({ product_id: 'p3', export_expected: false, export_reason: 'blocked_existing' }), live)).toMatchObject({ tone: 'off' });
    for (const bad of [null, status({ status: 'invalid', signature_ok: false }), status({ status: 'missing', de: [] })]) {
      expect(liveExport(bad).known).toBe(false);
      expect(exportStatus(row(), liveExport(bad)).label).toBe('Exportfähig – Abgleichstand nicht geprüft');
    }
  });
});
