import { describe, it, expect } from 'vitest';
import { loadAllById, loadErrorText } from './v2Preview';

function fakeDb(all: { id: string; operation?: string }[], calls: any[]) {
  return { from: () => {
    const f: any = { op: undefined, after: undefined, n: 0 };
    const q: any = {
      select: () => q, order: () => q,
      limit: (n: number) => { f.n = n; return q; },
      eq: (_c: string, v: string) => { f.op = v; return q; },
      gt: (_c: string, v: string) => { f.after = v; return q; },
      then: (res: any) => {
        calls.push({ ...f });
        const data = all.filter(r => (!f.op || r.operation === f.op) && (!f.after || r.id > f.after)).sort((a, b) => a.id.localeCompare(b.id)).slice(0, f.n);
        return res({ data, error: null });
      },
    };
    return q;
  } };
}

describe('Product Hub 2.0 Laden', () => {
  it('lädt jede Zeile genau einmal und blättert über die letzte ID, nie über einen Versatz', async () => {
    const all = Array.from({ length: 7 }, (_, i) => ({ id: `id-${i}`, operation: i === 3 ? 'other' : 'ph2_signal' }));
    const calls: any[] = [];
    const rows = await loadAllById(fakeDb(all, calls), 'ph_sync_log', 'id', 'ph2_signal', 2);
    expect(rows.map(r => r.id)).toEqual(['id-0', 'id-1', 'id-2', 'id-4', 'id-5', 'id-6']);
    expect(calls.map(c => c.after)).toEqual([undefined, 'id-1', 'id-4', 'id-6']);
  });
  it('gibt einen Ladefehler weiter statt eine unvollständige Liste zu liefern', async () => {
    const db = { from: () => { const q: any = { select: () => q, order: () => q, limit: () => q, then: (r: any) => r({ data: null, error: { code: '57014', message: 'timeout' } }) }; return q; } };
    await expect(loadAllById(db, 't', 'id')).rejects.toMatchObject({ code: '57014' });
  });
  it('nennt die Zeitüberschreitung verständlich', () => expect(loadErrorText({ code: '57014' })).toContain('rechtzeitig'));
});
