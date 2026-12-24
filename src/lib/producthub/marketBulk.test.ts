import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { blockReasons, exportHintText, bulkArgs, bulkErrors, emptyBulkForm, filterRows, groupsOf, normalizeRow, reasonText, selectable, syncWithRetry, type BulkRow } from './marketBulk';

const row = (over: Partial<BulkRow> = {}): BulkRow => normalizeRow({ product_id: 'p1', name: 'Gerät A', alix_product_id: 'ALX-1', product_group: 'Diodenlaser', master_status: 'published', commerce_online: true, compliance_present: true, compliance_approved: true, images: 3, price_present: true, price_public_eur: false, market_status: null, market_version: 0, market_valid_from: null, market_valid_until: null, price_confirmed: false, ...over });
const price = (over = {}) => ({ present: true, currency: 'EUR', amount: 100, basis: 'net' as const, vat_rate: 19, country_public: true, global_public: true, eligible: true, reason: null, ...over });
const form = (over = {}) => ({ ...emptyBulkForm(), evidence: 'Synthetischer Nachweis 1', from: '2026-12-24T00:00', confirmed: true, ...over });

describe('Sammelfreigabe Deutschland – Regeln', () => {
  it('lässt nur veröffentlichte Geräte mit eingeschaltetem Commerce zu', () => {
    expect(selectable(row())).toBe(true);
    expect(blockReasons(row({ master_status: 'draft', commerce_online: false, compliance_present: false, compliance_approved: false }))).toEqual(['master_not_published', 'commerce_not_online']);
  });
  it('lässt Geräte ohne genehmigte Prüfung auswählen und setzt keine Compliance-Exportsperre', () => {
    const missing = row({ compliance_present: false, compliance_approved: false }), open = row({ compliance_approved: false });
    expect(selectable(missing)).toBe(true);
    expect(selectable(open)).toBe(true);
    expect(blockReasons(missing)).toEqual([]);
    expect(blockReasons(open)).toEqual([]);
    expect(exportHintText('compliance_missing')).toBe('Wird gespeichert, Übertragung an Commerce/Beauty bleibt gesperrt: Kein Prüfnachweis (Compliance) vorhanden');
    expect(exportHintText(null)).toBe('');
  });
  it('überschreibt weder Sperren/Widerrufe noch bereits erteilte Freigaben', () => {
    expect(blockReasons(row({ market_status: 'blocked' }))).toEqual(['blocked_existing']);
    expect(blockReasons(row({ market_status: 'granted' }))).toEqual(['already_granted']);
    expect(selectable(row({ market_status: 'draft', market_version: 2 }))).toBe(true);
    expect(reasonText('master_not_published,compliance_missing')).toBe('Master nicht veröffentlicht; Kein Prüfnachweis (Compliance) vorhanden');
  });
  it('filtert nach Suche, Produktgruppe, Marktstatus und Freigabefähigkeit', () => {
    const rows = [row(), row({ product_id: 'p2', name: 'Liege B', product_group: 'Liege', market_status: 'blocked' }), row({ product_id: 'p3', name: 'Gerät C', market_status: 'draft' })];
    expect(groupsOf(rows)).toEqual(['Diodenlaser', 'Liege']);
    expect(filterRows(rows, { q: 'liege', group: 'all', market: 'all', eligible: 'all' }).map(r => r.product_id)).toEqual(['p2']);
    expect(filterRows(rows, { q: '', group: 'Diodenlaser', market: 'none', eligible: 'all' }).map(r => r.product_id)).toEqual(['p1']);
    expect(filterRows(rows, { q: '', group: 'all', market: 'all', eligible: 'eligible' }).map(r => r.product_id)).toEqual(['p1', 'p3']);
    expect(filterRows(rows, { q: '', group: 'all', market: 'blocked', eligible: 'blocked' }).map(r => r.product_id)).toEqual(['p2']);
  });
  it('filtert zusätzlich nach Preis, Bildern, Compliance-Information, Exportstand und der Auswahlregel der Aktion', () => {
    const rows = [
      row({ price: price(), price_confirmed: true, images: 2, image_url: 'https://example.invalid/a.png', hero_present: true, compliance_status: 'approved', export_expected: true }),
      row({ product_id: 'p2', price: price(), images: 0, compliance_status: 'pending' }),
      row({ product_id: 'p3', price: price({ eligible: false, reason: 'price_not_public_de' }), images: 4, image_url: 'https://example.invalid/c.png', compliance_status: 'not_approved' }),
      row({ product_id: 'p4', price: price({ present: false, eligible: false, amount: null, reason: 'price_missing' }), images: 1, image_url: 'https://example.invalid/d.png', compliance_status: 'none' }),
    ];
    const ids = (over: object, canSelect?: (r: BulkRow) => boolean) => filterRows(rows, { q: '', group: 'all', market: 'all', eligible: 'all', ...over }, canSelect).map(r => r.product_id);
    expect(ids({ price: 'public' })).toEqual(['p1', 'p2']);
    expect(ids({ price: 'confirmed' })).toEqual(['p1']);
    expect(ids({ price: 'open' })).toEqual(['p2']);
    expect(ids({ price: 'not_public' })).toEqual(['p3']);
    expect(ids({ price: 'missing' })).toEqual(['p4']);
    expect(ids({ images: 'none' })).toEqual(['p2']);
    expect(ids({ images: 'no_hero' })).toEqual(['p2', 'p3', 'p4']);
    expect(ids({ compliance: 'none' })).toEqual(['p4']);
    expect(ids({ compliance: 'not_approved' })).toEqual(['p3']);
    expect(ids({ exported: 'yes' })).toEqual(['p1']);
    expect(ids({ eligible: 'eligible' }, r => r.product_id === 'p3')).toEqual(['p3']);
  });
  it('unterstellt bei fehlenden Angaben nie Freigabe, Bestätigung, Bild oder öffentliche Preise', () => {
    expect(normalizeRow({ product_id: 'x', name: 'Unbekannt' })).toMatchObject({ commerce_state: 'off', compliance_status: 'none', image_url: null, hero_present: false, price_confirmed: false, export_expected: false, export_price_expected: false, market_status: null, price: { present: false, eligible: false, reason: 'price_missing' } });
  });
  it('verlangt Nachweis, Gültigkeit und die ausdrückliche Bestätigung', () => {
    expect(bulkErrors([row()], form())).toEqual([]);
    expect(bulkErrors([], form())).toContain('Kein freigabefähiges Gerät ausgewählt.');
    expect(bulkErrors([row()], form({ evidence: 'kurz' }))[0]).toMatch(/Gemeinsamer Nachweis/);
    expect(bulkErrors([row()], form({ from: '' }))).toContain('Gültigkeitsbeginn (UTC) erforderlich.');
    expect(bulkErrors([row()], form({ until: '2026-12-23T00:00' }))).toContain('Gültigkeitsende muss nach dem Beginn liegen.');
    expect(bulkErrors([row()], form({ confirmed: false }))[0]).toMatch(/Bestätigung erforderlich/);
  });
  it('akzeptiert individuelle Nachweise und meldet fehlende je Gerät', () => {
    const rows = [row(), row({ product_id: 'p2', name: 'Gerät B' })];
    expect(bulkErrors(rows, form({ evidence: '', useIndividual: true, individual: { p1: 'Eigener Nachweis A' } }))[0]).toMatch(/fehlt für: Gerät B/);
    const ok = form({ evidence: '', useIndividual: true, individual: { p1: 'Eigener Nachweis A', p2: 'Eigener Nachweis B' } });
    expect(bulkErrors(rows, ok)).toEqual([]);
    expect(bulkArgs(rows, ok).p_items).toEqual([{ product_id: 'p1', expected_version: 0, evidence: 'Eigener Nachweis A' }, { product_id: 'p2', expected_version: 0, evidence: 'Eigener Nachweis B' }]);
  });
  it('bestätigt Preise nur ausdrücklich, mit eigenem Nachweis und innerhalb der Freigabe', () => {
    const priced = row({ price_public_eur: true });
    const base = { price: true, priceFrom: '2026-12-24T00:00', priceEvidence: 'Preisliste DE 12/2026', priceConfirmed: true };
    expect(bulkErrors([priced], form(base))).toEqual([]);
    expect(bulkErrors([row()], form(base))[0]).toMatch(/Kein ausgewähltes Gerät hat einen eindeutig öffentlichen EUR-Preis/);
    expect(bulkErrors([priced], form({ ...base, priceEvidence: '' }))[0]).toMatch(/Preisnachweis/);
    expect(bulkErrors([priced], form({ ...base, priceConfirmed: false }))[0]).toMatch(/Preisnachweis jeden bestätigten Preis/);
    expect(bulkErrors([priced], form({ ...base, priceFrom: '2026-12-23T00:00' }))).toContain('Preisgültigkeit darf nicht vor der Marktfreigabe beginnen.');
    expect(bulkErrors([priced], form({ ...base, until: '2027-01-01T00:00' }))).toContain('Preisgültigkeit muss spätestens mit der Marktfreigabe enden.');
    const args = bulkArgs([priced], form(base));
    expect(args).toMatchObject({ p_price_confirmed: true, p_price_valid_from: '2026-12-24T00:00:00.000Z', p_price_valid_until: null, p_price_evidence: 'Preisliste DE 12/2026' });
    expect(bulkArgs([priced], form())).toMatchObject({ p_price_confirmed: false, p_price_valid_from: null, p_price_evidence: null, p_confirmed: true, p_valid_from: '2026-12-24T00:00:00.000Z', p_valid_until: null });
  });
  it('übergibt die gesehene Version, damit Zwischenänderungen nicht überschrieben werden', () => {
    expect(bulkArgs([row({ market_status: 'draft', market_version: 4 })], form()).p_items).toEqual([{ product_id: 'p1', expected_version: 4 }]);
  });
  it('gleicht einmal je Sammelvorgang ab und wiederholt höchstens dreimal', async () => {
    const wait = vi.fn(async () => undefined);
    const flaky = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(undefined);
    expect(await syncWithRetry(flaky, 3, wait)).toMatchObject({ ok: true, attempts: 2 });
    expect(flaky).toHaveBeenCalledTimes(2);
    const dead = vi.fn().mockRejectedValue(new Error('Marktabgleich ausstehend'));
    expect(await syncWithRetry(dead, 3, wait)).toEqual({ ok: false, attempts: 3, message: 'Marktabgleich ausstehend' });
    expect(dead).toHaveBeenCalledTimes(3);
  });
});
