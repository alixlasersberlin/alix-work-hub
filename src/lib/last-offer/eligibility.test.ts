import { describe, expect, it } from 'vitest';
import { customersWithOrders, orderProblem, EXISTING_ORDER, UNKNOWN_CUSTOMER } from '../../../supabase/functions/last-offer/eligibility';

function database(rows: { id: string; customer_id: string }[], failure = false) {
  const calls: string[][] = [];
  return { calls, from: (table: string) => {
    expect(table).toBe('orders');
    let ids: string[] = [];
    const q = {
      select: () => q,
      in: (_: string, values: string[]) => { ids = values; calls.push(values); return q; },
      order: () => q,
      range: async (a: number, b: number) => ({ data: failure ? null : rows.filter((r) => ids.includes(r.customer_id)).slice(a, b + 1), error: failure ? { message: 'denied' } : null }),
    };
    return q;
  } };
}

describe('Sonderangebote nur ohne Kundenauftrag', () => {
  it('schließt alle Angebote eines Kunden mit Auftrag aus und lässt andere Kunden zu', async () => {
    const blocked = await customersWithOrders(database([{ id: 'order', customer_id: 'a' }]), ['a', 'b']);
    expect(orderProblem('a', blocked)).toBe(EXISTING_ORDER);
    expect(orderProblem('b', blocked)).toBeNull();
  });
  it('schließt Kunden ohne gesicherte Verknüpfung aus', () => {
    expect(orderProblem(null, new Set())).toBe(UNKNOWN_CUSTOMER);
  });
  it('bricht bei nicht lesbaren Aufträgen ab statt Kunden freizugeben', async () => {
    await expect(customersWithOrders(database([], true), ['a'])).rejects.toThrow('nicht sicher geprüft');
  });
  it('prüft auch Aufträge jenseits der ersten 500 Zeilen', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ id: `${i}`, customer_id: 'a' }));
    rows.push({ id: 'last', customer_id: 'b' });
    const blocked = await customersWithOrders(database(rows), ['a', 'b']);
    expect(orderProblem('b', blocked)).toBe(EXISTING_ORDER);
  });
  it('prüft sämtliche Kunden in kleinen Paketen und fragt ohne IDs nichts ab', async () => {
    const db = database([{ id: 'last', customer_id: '100' }]);
    const blocked = await customersWithOrders(db, Array.from({ length: 101 }, (_, i) => `${i}`));
    expect(blocked.has('100')).toBe(true);
    expect(db.calls.map((ids) => ids.length)).toEqual([100, 1]);
    const empty = database([]);
    expect(await customersWithOrders(empty, [null])).toEqual(new Set());
    expect(empty.calls).toHaveLength(0);
  });
});