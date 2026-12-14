import { describe, it, expect, vi } from 'vitest';
import { buildCommerceRows, type CommerceData } from './commerceReadiness';
import { submitCommerceDecision, CommerceDecisionError } from './commerceDecision';
import { bulkCandidates, bulkSummary, notReleasableCount, runCommerceBulk } from './commerceBulk';

const base = { product_group: 'Liege', source_product_id: null, price_public: false, de_price: null, updated_at: 'T-master' };
const data: CommerceData = {
  products: [
    { ...base, id: 'a', name: 'Alpha', sku: 'A-1', status: 'published' },
    { ...base, id: 'b', name: 'Beta', sku: 'B-1', status: 'published' },
    { ...base, id: 'c', name: 'Entwurf', sku: 'C-1', status: 'draft' },
    { ...base, id: 'd', name: 'Ohne Compliance', sku: 'D-1', status: 'published' },
    { ...base, id: 'e', name: 'Schon frei', sku: 'E-1', status: 'published' },
  ],
  channels: [
    { product_id: 'a', status: 'not_published', publish_state: 'draft', hold: true, updated_at: 'T-kanal' },
    { product_id: 'e', status: 'published', publish_state: 'published', hold: false, updated_at: 'T-kanal' },
  ],
  compliance: ['a', 'b', 'c', 'e'].map(product_id => ({ product_id, approval_status: 'approved' })),
  variants: [], media: [],
};
const rows = buildCommerceRows(data);
const aal2 = async () => 'aal2';

describe('ALIX Commerce Sammelfreigabe', () => {
  it('wählt nur freigabefähige, noch nicht freie Geräte und für die Sperre nur nicht gesperrte Shop-Einträge', () => {
    expect(bulkCandidates(rows, 'release').map(r => r.product.id)).toEqual(['a', 'b']);
    expect(notReleasableCount(rows)).toBe(2);
    expect(bulkCandidates(rows, 'hold').map(r => r.product.id)).toEqual(['e']);
  });

  it('sendet ohne bestätigten zweiten Faktor oder ohne das eingetippte Wort keinen einzigen Aufruf', async () => {
    const decide = vi.fn();
    await expect(runCommerceBulk(bulkCandidates(rows, 'release'), 'release', 'FREIGEBEN', { decide, getAal: async () => 'aal1' })).rejects.toMatchObject({ code: 'verified_super_admin_required' });
    await expect(runCommerceBulk(bulkCandidates(rows, 'release'), 'release', 'freigeben', { decide, getAal: aal2 })).rejects.toMatchObject({ code: 'confirmation_required' });
    await expect(runCommerceBulk(bulkCandidates(rows, 'hold'), 'hold', 'FREIGEBEN', { decide, getAal: aal2 })).rejects.toMatchObject({ code: 'confirmation_required' });
    expect(decide).not.toHaveBeenCalled();
  });

  it('bricht ab, sobald der Server die Rechteprüfung ablehnt, und gibt danach nichts mehr frei', async () => {
    const decide = vi.fn(async () => { throw { code: '42501', message: 'verified_super_admin_required' }; });
    const report = await runCommerceBulk(bulkCandidates(rows, 'release'), 'release', 'FREIGEBEN', { decide, getAal: aal2 });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(report.done).toEqual([]);
    expect(report.stoppedBy).toBe('verified_super_admin_required');
    expect(report.skipped.map(s => s.code)).toEqual(['verified_super_admin_required', 'not_attempted']);
  });

  it('ruft je Gerät die Einzelprüfung mit dessen angezeigtem Stand auf, überspringt abgelehnte Geräte und berichtet den Grund', async () => {
    const rpc = vi.fn(async (_name: string, args: any) => args.p_product_id === 'b'
      ? { data: null, error: { message: 'compliance_approval_required' } } : { data: { ok: true }, error: null });
    const progress = vi.fn();
    const all = rows.filter(r => ['a', 'b', 'c'].includes(r.product.id)); // c ist lokal nicht freigabefähig
    const report = await runCommerceBulk(all, 'release', 'FREIGEBEN', { decide: (row, action, confirm) => submitCommerceDecision({ rpc }, row, action, confirm), getAal: aal2 }, progress);
    expect(rpc.mock.calls.map(c => [c[0], c[1].p_product_id, c[1].p_action, c[1].p_confirm, c[1].p_expected_updated_at, c[1].p_expected_channel_updated_at])).toEqual([
      ['alix_commerce_channel_review_v2', 'a', 'release', true, 'T-master', 'T-kanal'],
      ['alix_commerce_channel_review_v2', 'b', 'release', true, 'T-master', null],
    ]); // der Entwurf wird nie an den Server geschickt
    expect(report.done.map(d => d.name)).toEqual(['Alpha']);
    expect(report.skipped).toEqual([
      { id: 'b', name: 'Beta', sku: 'B-1', code: 'compliance_approval_required', reason: new CommerceDecisionError('compliance_approval_required').message },
      { id: 'c', name: 'Entwurf', sku: 'C-1', code: 'master_not_published', reason: new CommerceDecisionError('master_not_published').message },
    ]);
    expect(report.stoppedBy).toBeNull();
    expect(bulkSummary(report)).toBe('1 freigegeben · 2 übersprungen');
    expect(progress).toHaveBeenLastCalledWith(3, 3);
  });
});
