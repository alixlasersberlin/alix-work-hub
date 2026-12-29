import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rows: [] as any[], fail: false, uid: 'u1', reads: 0 }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: db.uid } } } }) },
    from: (table: string) => {
      if (table === 'bank_transactions') db.reads++;
      const data = table === 'bank_transactions' ? db.rows : table === 'tenants' ? [{ id: 't', code: 'DE' }] : [{ id: 'a1', tenant_id: 't', company_id: 'c', active: true }];
      const b: any = { then: (ok: any, no: any) => Promise.resolve(db.fail ? { data: null, error: new Error('Lesefehler') } : { data, error: null }).then(ok, no) };
      for (const m of ['select', 'eq', 'in', 'order', 'range']) b[m] = () => b;
      return b;
    },
  },
}));
const fresh = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('./matching', () => ({ freshSuggestions: fresh.fn, clearSuggestionCache: vi.fn() }));

import { clearProven, ExportCancelled, exportRecords, exportStatusCells, loadAllFiltered, loadProven } from './provenList';
import { csvText, exportFileName, filterSummary, SCOPE_LABEL } from './listExport';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import BankStatusBadge from '@/components/bank/BankStatusBadge';
import { provenStatus } from './paymentScope';

const base = { amount: 100, currency: 'EUR', transaction_type: 'eingang', tenant_id: 't', company_id: 'c', bank_account_id: 'a1', is_duplicate: false, is_return_debit: false, booking_date: '2026-12-01' };
const stored = [
  { ...base, id: 'neg', amount: -351.34, transaction_type: 'ausgang', status: 'sicher', matching_score: 96 },
  { ...base, id: 'geb', amount: 45, status: 'sicher', matching_score: 100 },
  { ...base, id: 'ok', status: 'sicher', matching_score: 90 },
  { ...base, id: 'sug', status: 'vorschlag', matching_score: 80 },
];
const bookedReturn = { ...base, id: 'rls', amount: -351.34, transaction_type: 'ausgang', status: 'verbucht', matching_score: 26, booking_date: '2026-08-03' };
const others = [bookedReturn, { ...base, id: 'ign', status: 'ignoriert', matching_score: 55 }, { ...base, id: 'dup', status: 'dublette', matching_score: 70 },
  { ...base, id: 'off', status: 'offen', matching_score: 12 }, ...Array.from({ length: 9 }, (_, i) => ({ ...base, id: `v${i}`, status: 'verbucht', matching_score: 99 }))];
const everything = [...stored, ...others];

/** Seitenweise Abfrage wie listTransactions, mit Statusfilter. */
const lister = (pool: any[] = everything) => vi.fn(async (st: string[] | undefined, page: number, size: number) => {
  const hit = pool.filter(r => !st || st.includes(r.status));
  return { rows: hit.slice(page * size, (page + 1) * size), count: hit.length };
});

beforeEach(() => {
  clearProven(); db.rows = stored; db.fail = false; db.uid = 'u1'; db.reads = 0;
  fresh.fn.mockReset();
  fresh.fn.mockImplementation(async (r: any) => (r.id === 'ok' ? [{ matching_score: 97 }] : r.id === 'sug' ? [{ matching_score: 80 }] : [{ matching_score: 8 }, { matching_score: 8 }]));
});

describe('Export der Buchungsliste – Umfang, Vollständigkeit und Statusregel', () => {
  it('liefert für „Alle gefilterten Buchungen“ jede Seite, nicht nur die sichtbare', async () => {
    const big = Array.from({ length: 1203 }, (_, i) => ({ ...base, id: `b${i}`, status: 'verbucht', matching_score: 88 }));
    const list = lister(big);
    const progress: number[] = [];
    const set = await loadAllFiltered(list, { region: 'EU', status: '', onProgress: d => progress.push(d) });
    expect(set.rows).toHaveLength(1203);
    expect(list).toHaveBeenCalledTimes(3);
    expect(progress).toEqual([500, 1000, 1203]);
  });

  it('filtert den Gesamtbestand nach geprüftem Status: sicher, Vorschlag, Einzelprüfung', async () => {
    const ids = async (status: string) => (await loadAllFiltered(lister(), { region: 'EU', status })).rows.map(r => r.id);
    expect(await ids('sicher')).toEqual(['ok']);
    expect(await ids('vorschlag')).toEqual(['sug']);
    expect(await ids('einzelpruefung')).toEqual(['neg', 'geb']);
  });

  it('liefert bei fehlgeschlagener Prüfung einen Fehler statt 0 Treffern oder eines Teil-Exports', async () => {
    db.fail = true;
    await expect(loadAllFiltered(lister(), { region: 'EU', status: 'sicher' })).rejects.toThrow();
    const broken = vi.fn(async (_s: any, page: number) => { if (page === 1) throw new Error('canceling statement due to statement timeout'); return { rows: Array.from({ length: 500 }, (_, i) => ({ ...base, id: `x${i}`, status: 'verbucht' })), count: 900 }; });
    await expect(loadAllFiltered(broken as any, { region: 'EU', status: '' })).rejects.toThrow(/timeout/);
  });

  it('bricht auf Wunsch ab, ohne Zeilen zu liefern', async () => {
    let stop = false;
    const list = lister(Array.from({ length: 1200 }, (_, i) => ({ ...base, id: `c${i}`, status: 'verbucht' })));
    await expect(loadAllFiltered(list, { region: 'EU', status: '', onProgress: () => { stop = true; }, cancelled: () => stop })).rejects.toBeInstanceOf(ExportCancelled);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('schreibt in CSV, Excel und PDF denselben Status und nur aktuell belegte Scores', async () => {
    const set = await loadAllFiltered(lister(), { region: 'EU', status: '' });
    const recs = exportRecords(set.rows, set.proven);
    const byId = Object.fromEntries(set.rows.map((r, i) => [r.id, [recs[i].Status, recs[i].Score]]));
    expect(byId.neg).toEqual(['Einzelprüfung', '']);
    expect(byId.geb).toEqual(['Einzelprüfung', '']);
    expect(byId.ok).toEqual(['sicher', 97]);
    expect(byId.sug).toEqual(['vorschlag', 80]);
    // Erledigte und offene Status: unverändert, aber ohne den alten Import-Score
    expect(byId.rls).toEqual(['verbucht', '']);
    expect(byId.ign).toEqual(['ignoriert', '']);
    expect(byId.dup).toEqual(['dublette', '']);
    expect(byId.off).toEqual(['offen', '']);
    set.rows.forEach((r, i) => expect(exportStatusCells(r, set.proven)).toEqual([recs[i].Status, recs[i].Score]));
    const csv = csvText(recs);
    expect(csv.split('\n')).toHaveLength(set.rows.length + 1);
    expect(csv).not.toMatch(/;"(26|96|100|55|70|12|99)"$/m);
  });

  it('nennt Umfang, Zeilenzahl und Tag im Dateinamen und den Filter in Worten', () => {
    expect(exportFileName({ region: 'EU', scope: 'alle', rows: 110, ext: 'csv', day: '2026-12-29' })).toBe('bankbuchungen_EU_alle-gefilterten_110-zeilen_2026-12-29.csv');
    expect(exportFileName({ region: 'EU', scope: 'seite', rows: 50, ext: 'pdf', page: 2, day: '2026-12-29' })).toBe('bankbuchungen_EU_seite-3_50-zeilen_2026-12-29.pdf');
    expect(SCOPE_LABEL.alle).toBe('Alle gefilterten Buchungen');
    expect(filterSummary({ status: 'einzelpruefung', direction: 'eingang', search: 'SO-4065' })).toBe('Status Einzelprüfung · nur Eingänge · Suche „SO-4065“');
    expect(filterSummary({})).toBe('kein Filter');
  });

  it('zeigt bei verbuchter Rücklastschrift keinen alten 26-%-Treffer – weder im Abzeichen noch in Tooltip, Vorlesetext oder Detailkopf', () => {
    expect(provenStatus(bookedReturn, { loading: false, failed: false, blocked: null, matches: [{ matching_score: 26 }] })).toEqual({ status: 'verbucht' });
    for (const status of ['verbucht', 'ignoriert', 'dublette', 'offen', 'zurueckgestellt', 'einzelpruefung']) {
      const el = render(createElement(BankStatusBadge, { status, score: 26 })).container.firstElementChild as HTMLElement;
      for (const text of [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label')]) expect(text).not.toMatch(/26|%/);
    }
    const sure = render(createElement(BankStatusBadge, { status: 'sicher', score: 97 })).container.firstElementChild as HTMLElement;
    expect(sure.getAttribute('aria-label')).toBe('97 % Übereinstimmung');
  });

  it('teilt den Zwischenspeicher nicht über einen Benutzer- oder Mandantenwechsel und verwirft ihn bei „Aktualisieren“', async () => {
    await loadProven('EU'); await loadProven('EU');
    expect(db.reads).toBe(1);
    db.uid = 'u2';
    await loadProven('EU');
    expect(db.reads).toBe(2);
    localStorage.setItem('alixwork.currentTenantCode', 'AT');
    await loadProven('EU');
    expect(db.reads).toBe(3);
    localStorage.removeItem('alixwork.currentTenantCode');
    await loadProven('EU');
    clearProven();
    await loadProven('EU');
    expect(db.reads).toBe(5);
  });
});
