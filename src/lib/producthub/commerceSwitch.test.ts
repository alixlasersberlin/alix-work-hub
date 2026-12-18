import { describe, it, expect, vi } from 'vitest';
import {
  COMMERCE_SWITCH_FUNCTION, CommerceSwitchError, bulkSwitchTargets, isCommerceOn, runCommerceSwitchBulk,
  setCommerceEnabled, switchCommerce, switchSummary,
} from './commerceSwitch';

const aal2 = async () => 'aal2';

/** Nachbildung der Serverfunktion: sie schreibt genau die Kanalfelder, die der Shop-Katalog aus AlixWork liest. */
function fakeServer(role: { superAdmin: boolean; aal: string }) {
  const rows = new Map<string, { status: string; publish_state: string; hold: boolean }>();
  const log: { product: string; enabled: boolean }[] = [];
  const rpc = vi.fn(async (_name: string, args: { p_product_id: string; p_enabled: boolean }) => {
    if (!role.superAdmin || role.aal !== 'aal2') return { data: null, error: { code: '42501', message: 'verified_super_admin_required' } };
    rows.set(args.p_product_id, args.p_enabled ? { status: 'published', publish_state: 'published', hold: false } : { status: 'not_published', publish_state: 'draft', hold: true });
    log.push({ product: args.p_product_id, enabled: args.p_enabled });
    return { data: { enabled: args.p_enabled }, error: null };
  });
  /** Was der Katalog zeigt: nur Geräte mit Schalter an. */
  const catalog = () => [...rows].filter(([, row]) => isCommerceOn(row)).map(([id]) => id);
  return { rpc, rows, log, catalog };
}

describe('ALIX Commerce Schalter', () => {
  it('ist für neue Geräte ohne Eintrag aus und nur bei veröffentlichtem Kanal ohne Hold an', () => {
    expect(isCommerceOn(undefined)).toBe(false);
    expect(isCommerceOn(null)).toBe(false);
    expect(isCommerceOn({ status: 'published', publish_state: 'published', hold: false })).toBe(true);
    expect(isCommerceOn({ status: 'published', publish_state: 'published', hold: true })).toBe(false);
    expect(isCommerceOn({ status: 'not_published', publish_state: 'draft', hold: true })).toBe(false);
    expect(isCommerceOn({ status: 'published', publish_state: 'draft', hold: false })).toBe(false);
  });

  it('schaltet an und aus mit genau einem Serveraufruf; der Katalog zeigt das Gerät und entfernt es wieder', async () => {
    const server = fakeServer({ superAdmin: true, aal: 'aal2' });
    const deps = { getAal: aal2, set: (id: string, on: boolean) => setCommerceEnabled(server, id, on) };
    expect(server.catalog()).toEqual([]);
    await switchCommerce(deps, 'o2', true);
    expect(server.rpc).toHaveBeenLastCalledWith(COMMERCE_SWITCH_FUNCTION, { p_product_id: 'o2', p_enabled: true });
    expect(server.catalog()).toEqual(['o2']);
    await switchCommerce(deps, 'o2', false);
    expect(server.rpc).toHaveBeenLastCalledWith(COMMERCE_SWITCH_FUNCTION, { p_product_id: 'o2', p_enabled: false });
    expect(server.catalog()).toEqual([]);
    expect(server.log).toEqual([{ product: 'o2', enabled: true }, { product: 'o2', enabled: false }]);
  });

  it('lehnt ohne bestätigten zweiten Faktor ab, ohne den Server aufzurufen', async () => {
    const set = vi.fn();
    await expect(switchCommerce({ getAal: async () => 'aal1', set }, 'o2', true)).rejects.toMatchObject({ code: 'verified_super_admin_required', authProblem: true });
    expect(set).not.toHaveBeenCalled();
  });

  it('zeigt die Ablehnung des Servers für Nutzer ohne Super Admin oder ohne zweiten Faktor und ändert nichts', async () => {
    for (const role of [{ superAdmin: false, aal: 'aal2' }, { superAdmin: true, aal: 'aal1' }]) {
      const server = fakeServer(role);
      // Selbst wenn die Vorprüfung im Browser umgangen wird, entscheidet der Server.
      const error: any = await setCommerceEnabled(server, 'o2', true).catch(e => e);
      expect(error).toBeInstanceOf(CommerceSwitchError);
      expect(error.code).toBe('verified_super_admin_required');
      expect(error.message).toMatch(/nur ein angemeldeter Super Admin/);
      expect(server.catalog()).toEqual([]);
    }
  });

  it('wählt für die Sammelaktion nur Geräte, die noch nicht im Zielzustand sind', () => {
    const products = [{ id: 'b', name: 'Beta', sku: 'B' }, { id: 'a', name: 'Alpha', sku: null }, { id: 'c', name: 'Gamma', sku: 'C' }];
    expect(bulkSwitchTargets(products, new Set(['b']), true).map(i => i.id)).toEqual(['a', 'c']);
    expect(bulkSwitchTargets(products, new Set(['b']), false).map(i => i.id)).toEqual(['b']);
  });

  it('Sammelaktion ruft je Gerät einzeln auf, überspringt abgelehnte Geräte mit Grund und bricht bei Rechteablehnung ab', async () => {
    const items = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), sku: null }));
    const set = vi.fn(async (id: string) => { if (id === 'b') throw new Error('product_not_found'); });
    const report = await runCommerceSwitchBulk(items, true, { getAal: aal2, set });
    expect(set.mock.calls).toEqual([['a', true], ['b', true], ['c', true]]);
    expect(switchSummary(report)).toBe('2 eingeschaltet · 1 übersprungen');
    expect(report.skipped[0]).toMatchObject({ id: 'b', code: 'product_not_found', reason: 'Das Gerät wurde nicht mehr gefunden.' });

    const denied = vi.fn(async () => { throw { code: '42501' }; });
    const stopped = await runCommerceSwitchBulk(items, false, { getAal: aal2, set: denied });
    expect(denied).toHaveBeenCalledTimes(1);
    expect(stopped.stoppedBy).toBe('verified_super_admin_required');
    expect(switchSummary(stopped)).toBe('0 ausgeschaltet · 3 übersprungen');

    const never = vi.fn();
    await expect(runCommerceSwitchBulk(items, true, { getAal: async () => 'aal1', set: never })).rejects.toMatchObject({ code: 'verified_super_admin_required' });
    expect(never).not.toHaveBeenCalled();
  });
  it('meldet keinen Erfolg, wenn der Server den gespeicherten Zustand nicht bestätigt', async () => {
    const client = { rpc: async () => ({ data: null, error: { code: '40000', message: 'state_not_stored' } }) };
    await expect(setCommerceEnabled(client, 'p1', false)).rejects.toMatchObject({ code: 'state_not_stored' });
  });

  it('gibt den vom Server gemeldeten gespeicherten Zustand unverändert zurück', async () => {
    const stored = { product_id: 'p1', channel: 'commerce', enabled: true, previous_enabled: true, changed: false };
    const client = { rpc: async () => ({ data: stored, error: null }) };
    await expect(setCommerceEnabled(client, 'p1', true)).resolves.toEqual(stored);
  });
});
