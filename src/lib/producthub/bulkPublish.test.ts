import { describe, expect, it } from 'vitest';
import { publishAllProducts, type BulkResult, type BulkPublishPorts } from './bulkPublish';

function setup() {
  const updates: Record<string, unknown>[] = [];
  const pushes: string[] = [];
  const results: BulkResult[] = [];
  const ports: BulkPublishPorts = {
    updateProduct: async (id, patch) => { updates.push({ id, ...patch }); },
    updateChannel: async () => {},
    pushGlobal: async id => { pushes.push(id); },
  };
  return { updates, pushes, results, ports, progress: (_: number, r: BulkResult) => results.push(r) };
}
const products = [{ id: 'a', name: 'Gerät A' }, { id: 'b', name: 'Gerät B' }];
describe('Abgleich All', () => {
  it('Beauty uses the protected direct sender without substituting a COM or DE identity', async () => {
    const s = setup();
    const channels: string[] = [];
    s.ports.pushGlobal = async (id, channel) => { s.pushes.push(id); channels.push(channel); };
    await publishAllProducts(products, [{ code: 'beautyco', name: 'Beauty', is_active: true }, { code: 'us', name: 'US', is_active: true }, { code: 'usa', name: 'USA', is_active: true }], [], s.ports, s.progress);
    expect(s.pushes).toEqual(['a', 'b']);
    expect(channels).toEqual(['beautyco', 'beautyco']);
    expect(s.results.map(r => r.state)).toEqual(['accepted', 'accepted']);
    expect(s.updates.some(p => 'active_de' in p || 'active_usa' in p)).toBe(false);
  });
  it('releases every product to active websites, not inactive ones', async () => {
    const s = setup();
    await publishAllProducts(products, [{ code: 'at', name: 'AT', is_active: true }, { code: 'dubai', name: 'AE', is_active: false }], [], s.ports, s.progress);
    expect(s.updates).toEqual([{ id: 'a', status: 'published', active_at: true }, { id: 'b', status: 'published', active_at: true }]);
    expect(s.results.map(r => r.state)).toEqual(['available', 'available']);
  });
  it('AE requires its own confirmed mapping, never COM/DE identities', async () => {
    const s = setup(); const channels: string[] = [];
    s.ports.pushGlobal = async (id, channel) => { s.pushes.push(id); channels.push(channel); };
    await publishAllProducts(products, [{ code: 'dubai', name: 'AE', is_active: true }], [
      { product_id: 'a', site_code: 'dubai', remote_product_id: 'ae-a', verified_at: '2026-11-21' },
      { product_id: 'b', site_code: 'com', remote_product_id: 'com-b', verified_at: '2026-11-21' },
    ], s.ports, s.progress);
    expect(s.pushes).toEqual(['a']); expect(channels).toEqual(['dubai']);
    expect(s.results.map(r => r.state)).toEqual(['accepted', 'available']);
    expect(s.updates).toEqual([{ id: 'a', status: 'published', active_dubai: true }, { id: 'b', status: 'published', active_dubai: true }]);
  });
  it('AE without a confirmed identity is enabled for pull visibility only, without any push', async () => {
    const s = setup();
    await publishAllProducts([products[0]], [{ code: 'dubai', name: 'AE', is_active: true }], [], s.ports, s.progress);
    expect(s.pushes).toEqual([]);
    expect(s.updates).toEqual([{ id: 'a', status: 'published', active_dubai: true }]);
    expect(s.results[0].state).toBe('available');
  });
  it('COM and DE are enabled for their own pull only, without identity and without any push', async () => {
    const s = setup();
    await publishAllProducts([products[0]], [{ code: 'com', name: 'COM', is_active: true }, { code: 'de', name: 'DE', is_active: true }], [], s.ports, s.progress);
    expect(s.pushes).toEqual([]);
    expect(s.updates).toEqual([{ id: 'a', status: 'published', active_com: true }, { id: 'a', status: 'published', active_de: true }]);
    expect(s.results.map(r => r.state)).toEqual(['available', 'available']);
  });
  it('COM/DE never push even with a confirmed mapping and never report a website receipt', async () => {
    const s = setup();
    await publishAllProducts(products, [{ code: 'com', name: 'COM', is_active: true }, { code: 'de', name: 'DE', is_active: true }],
      products.flatMap(p => ['com', 'de'].map(site_code => ({ product_id: p.id, site_code, remote_product_id: p.id, verified_at: '2026-10-29' }))), s.ports, s.progress);
    expect(s.pushes).toEqual([]);
    expect(s.results.every(r => r.state === 'available')).toBe(true);
    expect(s.updates.every(p => !('price_status' in p) && !('price_public' in p) && !('approval_status' in p))).toBe(true);
  });
  it('does not report failed Beauty sends as accepted and continues without retry', async () => {
    const s = setup();
    s.ports.pushGlobal = async id => { s.pushes.push(id); throw new Error('Übertragung abgelehnt'); };
    await publishAllProducts(products, [{ code: 'beautyco', name: 'Beauty', is_active: true }], [], s.ports, s.progress);
    expect(s.pushes).toEqual(['a', 'b']);
    expect(s.results.map(r => r.state)).toEqual(['error', 'error']);
    expect(s.results.every(r => r.note === 'In AlixWork freigegeben; Übertragung nicht bestätigt: Übertragung abgelehnt')).toBe(true);
  });
  it('ändert den Commerce-Schalter bei einer Webseitenfreigabe nicht', async () => {
    const s = setup();
    await publishAllProducts(products, [{ code: 'commerce', name: 'Commerce', is_active: true }], [], s.ports, s.progress);
    expect(s.updates).toEqual([]);
    expect(s.pushes).toEqual([]);
    expect(s.results).toEqual([]);
  });
});
import { isAePullOnly } from './aePullOnly';
describe('isAePullOnly', () => {
  it('is true only for AE without its own verified identity', () => {
    expect(isAePullOnly('dubai', 'a', [])).toBe(true);
    expect(isAePullOnly('dubai', 'a', [{ product_id: 'a', site_code: 'com', remote_product_id: 'x', verified_at: '2026-11-21' }])).toBe(true);
    expect(isAePullOnly('dubai', 'a', [{ product_id: 'a', site_code: 'dubai', remote_product_id: 'ae-a', verified_at: null }])).toBe(true);
    expect(isAePullOnly('dubai', 'a', [{ product_id: 'a', site_code: 'dubai', remote_product_id: 'ae-a', verified_at: '2026-11-21' }])).toBe(false);
    expect(isAePullOnly('com', 'a', [])).toBe(false);
  });
});
