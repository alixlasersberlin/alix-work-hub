import { beforeEach, describe, expect, it, vi } from 'vitest';

// Synthetische Bankzeilen; die Abfragen werden wie in der Datenbank gefiltert und gezählt.
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, fail: [] as string[], calls: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      db.calls.push(table);
      let rows = [...(db.tables[table] ?? [])];
      let head = false;
      const b: any = {
        select: (_c: string, o?: any) => { head = !!o?.head; return b; },
        eq: (c: string, v: any) => { rows = rows.filter(r => r[c] === v); return b; },
        in: (c: string, v: any[]) => { rows = rows.filter(r => v.includes(r[c])); return b; },
        gt: (c: string, v: any) => { rows = rows.filter(r => r[c] > v); return b; },
        lt: (c: string, v: any) => { rows = rows.filter(r => r[c] < v); return b; },
        gte: (c: string, v: any) => { rows = rows.filter(r => r[c] >= v); return b; },
        not: (c: string, _op: string, v: any) => { rows = rows.filter(r => r[c] !== v); return b; },
        order: () => b, range: () => b,
        then: (ok: any, no: any) => Promise.resolve(db.fail.includes(table)
          ? { data: null, count: null, error: new Error('canceling statement due to statement timeout') }
          : { data: head ? null : rows, count: rows.length, error: null }).then(ok, no),
      };
      return b;
    },
  },
}));
const fresh = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('./matching', () => ({ freshSuggestions: fresh.fn, clearSuggestionCache: vi.fn() }));

import { berlinMidnightIso, loadBankHubKpi, loadBookedToday, loadProvenKpi, openIncomingTotal, unclearTotal } from './hubKpi';
import { clearProven, filterByProven, loadProven } from './provenList';

const T = 't-de';
const tx = (id: string, o: any = {}) => ({ id, accounting_area: 'EU', amount: 100, currency: 'EUR', transaction_type: 'eingang', status: 'offen',
  tenant_id: T, company_id: 'c', bank_account_id: 'a1', is_duplicate: false, is_return_debit: false, ...o });
const lines = [
  tx('sure', { status: 'sicher', matching_score: 100 }),
  tx('sugg', { status: 'vorschlag', matching_score: 80 }),
  tx('stale45', { status: 'sicher', matching_score: 100, amount: 45 }),
  tx('neg96', { status: 'sicher', matching_score: 96, amount: -351.34, transaction_type: 'ausgang' }),
  tx('open1'), tx('open2'), tx('openChf', { currency: 'CHF' }),
  tx('openOut', { amount: -20, transaction_type: 'ausgang' }),
  tx('openReturn', { is_return_debit: true }), tx('openDup', { is_duplicate: true }),
  tx('openWrongType', { transaction_type: 'ausgang' }),
  tx('booked', { status: 'verbucht' }),
  tx('chOnly', { accounting_area: 'CH', currency: 'CHF' }),
];

beforeEach(() => {
  clearProven(); db.fail = []; db.calls = [];
  db.tables = {
    bank_transactions: lines,
    bank_accounts: [{ id: 'a1', tenant_id: T, company_id: 'c', active: true }],
    tenants: [{ id: T, code: 'DE', zoho_source_system: 'zoho_eu_1', is_active: true }],
    bank_audit_log: [
      { action: 'buchung_verbucht', created_at: '2026-12-29T08:00:00.000Z' },
      { action: 'buchung_verbucht', created_at: '2026-12-28T22:30:00.000Z' }, // 23:30 Berlin am Vortag
      { action: 'zahlung_verbucht', created_at: '2026-12-29T08:00:00.000Z' },
    ],
    op_light_bank_audit: [{ action: 'zugeordnet', created_at: '2026-12-28T23:30:00.000Z' }], // 00:30 Berlin heute
  };
  fresh.fn.mockReset();
  fresh.fn.mockImplementation(async (r: any) => (r.id === 'sure' ? [{ matching_score: 97 }] : r.id === 'sugg' ? [{ matching_score: 80 }] : [{ matching_score: 8 }, { matching_score: 8 }]));
});

describe('Bank-Kennzahlen der Buchhaltungs-Startseiten', () => {
  it('zählt sicher, Vorschlag und Einzelprüfung getrennt und genau wie der Statusfilter der Buchungsliste', async () => {
    const k = await loadBankHubKpi('EU');
    expect(k.proven).toEqual({ sicher: 1, vorschlag: 1, einzelpruefung: 2, verified: true });
    const stored = lines.filter(r => ['sicher', 'vorschlag'].includes(r.status));
    const map = await loadProven('EU');
    for (const s of ['sicher', 'vorschlag', 'einzelpruefung'] as const) expect(filterByProven(stored, map, s)).toHaveLength(k.proven![s]!);
  });

  it('zählt als offene Eingänge nur positive EUR/CHF-Eingänge ohne Rücklastschrift und Dublette, Ausgänge getrennt', async () => {
    const k = await loadBankHubKpi('EU');
    expect(k.openIncoming).toEqual({ EUR: 2, CHF: 1 });
    expect(k.openOutgoing).toBe(1);
    expect(openIncomingTotal(k)).toBe(3);
    expect(unclearTotal(k)).toBe(5);
    expect((await loadBankHubKpi('CH')).openIncoming).toEqual({ EUR: 0, CHF: 1 });
  });

  it('gibt bei Lesefehlern keine Null aus: nichts gilt als sicher, Zahlen sind nicht verfügbar', async () => {
    db.fail = ['tenants'];
    expect(await loadProvenKpi('EU')).toEqual({ sicher: null, vorschlag: null, einzelpruefung: 4, verified: false });
    clearProven(); db.fail = ['bank_transactions'];
    const k = await loadBankHubKpi('EU');
    expect(k.proven).toBeNull();
    expect(k.openIncoming).toEqual({ EUR: null, CHF: null });
    expect(k.openOutgoing).toBeNull();
    expect(unclearTotal(k)).toBeNull();
  });

  it('ruft die alte FIBU-Light-Übersicht nicht auf und liest keine Zeile je Bankbuchung nach', async () => {
    await loadBankHubKpi('EU');
    expect(db.calls.filter(t => t === 'bank_accounts')).toHaveLength(1);
    expect(db.calls.filter(t => t === 'tenants')).toHaveLength(1);
    expect(db.calls.filter(t => t === 'bank_transactions')).toHaveLength(4); // Vorschläge + 2 Währungen + Ausgänge
  });

  it('rechnet „heute“ nach Berliner Zeit, im Winter und im Sommer', async () => {
    expect(berlinMidnightIso(new Date('2026-12-29T06:18:00Z'))).toBe('2026-12-28T23:00:00.000Z');
    expect(berlinMidnightIso(new Date('2026-12-28T23:30:00Z'))).toBe('2026-12-28T23:00:00.000Z');
    expect(berlinMidnightIso(new Date('2026-07-01T10:00:00Z'))).toBe('2026-06-30T22:00:00.000Z');
    expect(await loadBookedToday(new Date('2026-12-29T09:00:00Z'))).toEqual({ bank: 1, fibuLight: 1 });
    db.fail = ['op_light_bank_audit'];
    expect(await loadBookedToday(new Date('2026-12-29T09:00:00Z'))).toEqual({ bank: 1, fibuLight: null });
  });
});
