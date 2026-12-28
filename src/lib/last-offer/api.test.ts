import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, failOrders: false, orderReads: 0 }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => {
    let filters: ((row: any) => boolean)[] = [];
    const q: any = {
      select: () => q, order: () => q,
      eq: (key: string, value: any) => { filters.push((r) => r[key] === value); return q; },
      in: (key: string, values: any[]) => { filters.push((r) => values.includes(r[key])); return q; },
      range: async (a: number, b: number) => {
        if (table === 'orders') state.orderReads++;
        if (table === 'orders' && state.failOrders) return { data: null, error: { message: 'denied' } };
        return { data: (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(a, b + 1), error: null };
      },
    };
    return q;
  },
} }));
import { loadOriginals, loadReactivations } from './api';

beforeEach(() => {
  state.failOrders = false;
  state.orderReads = 0;
  state.tables = {
    offers: [
      { id: 'blocked', customer_id: 'a', status: 'draft', offer_number: 'ANG-A' },
      { id: 'eligible', customer_id: 'b', status: 'draft', offer_number: 'ANG-B' },
      { id: 'unknown', customer_id: null, status: 'draft', offer_number: 'ANG-C' },
    ],
    orders: [{ id: 'order', customer_id: 'a', status: 'cancelled' }],
    lo_offers: [
      { id: 'lo-a', customer_id: 'a', is_test: false },
      { id: 'lo-b', customer_id: 'b', is_test: false },
    ],
    lo_messages: [
      { id: 'msg-a', lo_offer_id: 'lo-a', is_test: false },
      { id: 'msg-b', lo_offer_id: 'lo-b', is_test: false },
    ],
    lo_test_originals: [{ id: 'test', offer_number: 'TEST-ANG' }],
  };
});

describe('Tatsächliche Sonderangebotslisten', () => {
  it('entfernt Kunden mit jedem bestehenden Auftrag und ungeklärter Kundenidentität', async () => {
    expect((await loadOriginals(false)).map((o) => o.id)).toEqual(['eligible']);
  });
  it('erhält bestehende Sonderangebote und Nachrichten als historischen Nachweis', async () => {
    const result = await loadReactivations(false);
    expect(result.los.map((o) => o.id)).toEqual(['lo-a', 'lo-b']);
    expect(result.messages.map((m) => m.id)).toEqual(['msg-a', 'msg-b']);
  });
  it('erkennt einen nachträglich angelegten Auftrag beim erneuten Laden', async () => {
    expect((await loadOriginals(false)).map((o) => o.id)).toEqual(['eligible']);
    state.tables.orders.push({ id: 'new-order', customer_id: 'b' });
    expect(await loadOriginals(false)).toEqual([]);
  });
  it('gibt bei fehlgeschlagener Prüfung keine ungesicherte Liste frei', async () => {
    state.failOrders = true;
    await expect(loadOriginals(false)).rejects.toThrow('nicht sicher geprüft');
    expect((await loadReactivations(false)).los).toHaveLength(2);
  });
  it('liest im künstlichen Testbereich keine echten Aufträge', async () => {
    state.failOrders = true;
    expect((await loadOriginals(true)).map((o) => o.id)).toEqual(['test']);
    await loadReactivations(true);
    expect(state.orderReads).toBe(0);
  });
});