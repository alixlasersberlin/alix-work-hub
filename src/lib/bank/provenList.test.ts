import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, calls: [] as string[], fail: '' }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      db.calls.push(table);
      const res = () => (db.fail === table ? { data: null, error: new Error('Lesefehler') } : { data: db.tables[table] ?? [], error: null });
      const b: any = { then: (ok: any, no: any) => Promise.resolve(res()).then(ok, no) };
      for (const m of ['select', 'eq', 'in', 'order', 'range']) b[m] = () => b;
      return b;
    },
  },
}));
const fresh = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('./matching', () => ({ freshSuggestions: fresh.fn, clearSuggestionCache: vi.fn() }));

import { clearProven, displayStatus, exportRecords, exportStatusCells, filterByProven, listAllPages, loadProven, proveRows, provenCounts } from './provenList';

const TENANT = 't-de';
const base = { amount: 100, currency: 'EUR', transaction_type: 'eingang', tenant_id: TENANT, company_id: 'c-de', bank_account_id: 'a1', is_duplicate: false, is_return_debit: false };
// Regressionsfälle aus dem Echtbestand, nur als Testdaten
const outgoing = { ...base, id: 'neg', booking_date: '2026-11-02', amount: -351.34, transaction_type: 'ausgang', status: 'sicher', matching_score: 96 };
const fee45 = { ...base, id: 'geb', booking_date: '2026-12-04', amount: 45, status: 'sicher', matching_score: 100, purpose: 'INV-12711 / GEB: 2026-0106' };
const noCompany = { ...base, id: 'nocomp', tenant_id: null, status: 'sicher', matching_score: 100 };
const valid = { ...base, id: 'ok', status: 'sicher', matching_score: 90 };
const suggestion = { ...base, id: 'sug', status: 'vorschlag', matching_score: 80 };
const booked = { ...base, id: 'done', status: 'verbucht', matching_score: 100 };
const open = { ...base, id: 'open', status: 'offen', matching_score: null };
const all = [outgoing, fee45, noCompany, valid, suggestion, booked, open];

const m = (...scores: number[]) => scores.map(s => ({ matching_score: s, review: null }));
function answers(tx: any) {
  if (tx.id === 'geb') return m(8, 8, 6);
  if (tx.id === 'ok') return m(97, 40);
  if (tx.id === 'sug') return m(80);
  return [];
}

beforeEach(() => {
  clearProven();
  db.calls.length = 0; db.fail = '';
  db.tables = {
    bank_accounts: [{ id: 'a1', tenant_id: TENANT, company_id: 'c-de', active: true }],
    tenants: [{ id: TENANT, code: 'DE', zoho_source_system: 'zoho_eu_1' }],
    bank_transactions: all.filter(r => ['sicher', 'vorschlag'].includes(r.status)),
  };
  fresh.fn.mockReset();
  fresh.fn.mockImplementation(async (tx: any) => answers(tx));
});

describe('geprüfter Status für Liste, Filter, Kennzahl und Export', () => {
  it('bewertet die Regressionsfälle wie der Detailkopf', async () => {
    const p = await proveRows(all, 'EU');
    expect(p.get('neg')!.status).toBe('einzelpruefung');
    expect(p.get('neg')!.note).toMatch(/Zahlungsausgang/);
    expect(p.get('neg')!.score).toBeUndefined();
    expect(p.get('geb')).toEqual({ status: 'einzelpruefung', note: expect.stringMatching(/nicht mehr belegt/) });
    expect(p.get('nocomp')!.status).toBe('einzelpruefung');
    expect(p.get('ok')).toEqual({ status: 'sicher', score: 97 });
    expect(p.get('sug')).toEqual({ status: 'vorschlag', score: 80 });
    expect(p.has('done')).toBe(false);
    // Ausgang und fehlende Gesellschaft werden gar nicht erst bewertet
    expect(fresh.fn.mock.calls.map(c => c[0].id).sort()).toEqual(['geb', 'ok', 'sug']);
  });

  it('liest Bankkonten und Gesellschaften je einmal, unabhängig von der Zeilenzahl', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...valid, id: `r${i}` }));
    fresh.fn.mockImplementation(async () => m(97));
    await proveRows(many, 'EU');
    expect(db.calls.sort()).toEqual(['bank_accounts', 'tenants']);
  });

  it('zeigt Einzelprüfung ohne Score, solange die Prüfung lädt, und bei Lesefehlern', async () => {
    expect(displayStatus(valid, null)).toEqual({ status: 'einzelpruefung', note: expect.any(String) });
    fresh.fn.mockRejectedValue(new Error('Zeitüberschreitung'));
    const p = await proveRows([valid], 'EU');
    expect(p.get('ok')!.status).toBe('einzelpruefung');
    db.fail = 'tenants';
    await expect(loadProven('EU')).rejects.toThrow();
  });

  it('lässt verbuchte und offene Buchungen unverändert', async () => {
    const p = await proveRows(all, 'EU');
    expect(displayStatus(booked, p)).toEqual({ status: 'verbucht' });
    expect(displayStatus(open, p).status).toBe('offen');
  });

  it('exportiert nur belegte Status und Scores (CSV/Excel und PDF)', async () => {
    const p = await proveRows(all, 'EU');
    const out = Object.fromEntries(exportRecords(all, p).map((r, i) => [all[i].id, [r.Status, r.Score]]));
    expect(out).toEqual({
      neg: ['Einzelprüfung', ''], geb: ['Einzelprüfung', ''], nocomp: ['Einzelprüfung', ''],
      ok: ['sicher', 97], sug: ['vorschlag', 80], done: ['verbucht', ''], open: ['offen', ''],
    });
    expect(exportStatusCells(fee45, p)).toEqual(['Einzelprüfung', '']);
    expect(exportStatusCells(outgoing, p)).toEqual(['Einzelprüfung', '']);
    expect(exportStatusCells(valid, p)).toEqual(['sicher', 97]);
    // Export während die Prüfung noch lädt: kein alter Score
    expect(exportRecords([valid, fee45], null).map(r => [r.Status, r.Score])).toEqual([['Einzelprüfung', ''], ['Einzelprüfung', '']]);
    expect(JSON.stringify(exportRecords([fee45, outgoing], p))).not.toMatch(/"Score":(100|96)/);
  });

  it('filtert und zählt über den Gesamtbestand mit derselben Regel', async () => {
    const p = await loadProven('EU');
    expect(provenCounts(p)).toEqual({ sicher: 1, vorschlag: 1, einzelpruefung: 3 });
    const stored = all.filter(r => ['sicher', 'vorschlag'].includes(r.status));
    expect(filterByProven(stored, p, 'sicher').map(r => r.id)).toEqual(['ok']);
    expect(filterByProven(stored, p, 'vorschlag').map(r => r.id)).toEqual(['sug']);
    expect(filterByProven(stored, p, 'einzelpruefung').map(r => r.id)).toEqual(['neg', 'geb', 'nocomp']);
    // Prüfung fehlgeschlagen: nichts gilt als sicher, alles ist Einzelprüfung
    expect(filterByProven(stored, null, 'sicher')).toEqual([]);
    expect(filterByProven(stored, null, 'einzelpruefung')).toHaveLength(5);
  });

  it('liest alle Seiten, damit der Filter nicht nur die aktuelle Seite sieht', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}` }));
    const list = vi.fn(async (page: number, size: number) => ({ rows: rows.slice(page * size, (page + 1) * size), count: rows.length }));
    expect((await listAllPages(list, 3)).map(r => r.id)).toEqual(rows.map(r => r.id));
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('prüft den Gesamtbestand je Region nur einmal innerhalb kurzer Zeit', async () => {
    await Promise.all([loadProven('EU'), loadProven('EU')]);
    expect(db.calls.filter(t => t === 'bank_transactions')).toHaveLength(1);
  });
});
