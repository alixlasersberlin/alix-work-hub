import { describe, expect, it, vi } from 'vitest';
import { applyGroupChange, groupNameError, groupOverview, mergeTarget, nextStored, storedGroups } from './productGroups';

const products = [
  { id: 'a', name: 'Alix One', product_group: 'Diodenlaser' },
  { id: 'b', name: 'Alix Two', product_group: ' Diodenlaser ' },
  { id: 'c', name: 'Alix HIFU', product_group: 'HIFU' },
  { id: 'd', name: 'Ohne', product_group: null },
];

describe('Warengruppen', () => {
  it('zählt Geräte je Gruppe und zeigt neu angelegte leere Gruppen', () => {
    expect(groupOverview(products, storedGroups({ groups: ['Plasma', 'hifu', '', 7] }))).toEqual([
      { name: 'Diodenlaser', count: 2 }, { name: 'HIFU', count: 1 }, { name: 'Plasma', count: 0 },
    ]);
  });

  it('lehnt leere, zu lange und doppelte Namen beim Anlegen ab', () => {
    expect(groupNameError('  ', [])).toBeTruthy();
    expect(groupNameError('x'.repeat(121), [])).toBeTruthy();
    expect(groupNameError('hifu', ['HIFU'])).toBe('Diese Warengruppe gibt es bereits.');
    expect(groupNameError('Plasma', ['HIFU'])).toBeNull();
  });

  it('erkennt beim Umbenennen unveränderte Namen und das Zusammenlegen', () => {
    expect(groupNameError('HIFU', ['HIFU', 'Plasma'], 'HIFU')).toBeTruthy();
    expect(groupNameError('Plasma', ['HIFU', 'Plasma'], 'HIFU')).toBeNull();
    expect(mergeTarget('plasma', ['HIFU', 'Plasma'], 'HIFU')).toBe('Plasma');
    expect(mergeTarget('Neu', ['HIFU', 'Plasma'], 'HIFU')).toBeNull();
  });

  it('benennt nur die Geräte der gewählten Gruppe um', async () => {
    const update = vi.fn(async () => undefined);
    const result = await applyGroupChange(products, 'Diodenlaser', 'Diodenlaser Pro', update);
    expect(update.mock.calls).toEqual([['a', { product_group: 'Diodenlaser Pro' }], ['b', { product_group: 'Diodenlaser Pro' }]]);
    expect(result).toEqual({ changed: 2, failed: null, notAttempted: 0 });
  });

  it('löscht eine Gruppe, indem nur das Feld geleert wird', async () => {
    const update = vi.fn(async () => undefined);
    await applyGroupChange(products, 'HIFU', null, update);
    expect(update.mock.calls).toEqual([['c', { product_group: null }]]);
  });

  it('hält beim ersten Fehler an und meldet den Rest als nicht bearbeitet', async () => {
    const update = vi.fn(async () => { throw new Error('keine Berechtigung'); });
    const result = await applyGroupChange(products, 'Diodenlaser', null, update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ changed: 0, failed: { id: 'a', name: 'Alix One', reason: 'keine Berechtigung' }, notAttempted: 1 });
  });

  it('führt die gespeicherte Namensliste ohne Dubletten', () => {
    expect(nextStored(['HIFU', 'Plasma'], { remove: 'hifu', add: 'Akne' })).toEqual(['Akne', 'Plasma']);
    expect(nextStored(['HIFU'], { add: 'hifu' })).toEqual(['HIFU']);
  });
});
