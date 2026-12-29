import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Unit-Test mit nachgebildeter Datenbank und erfundenen Kennungen – kein Zugriff auf echte Daten. */
const db = vi.hoisted(() => ({ rows: [] as any[], fail: false, calls: [] as { table: string; column?: string; size?: number; range?: [number, number] }[] }));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const call: any = { table };
      db.calls.push(call);
      let result = () => db.rows;
      const api: any = {
        select: () => api, order: () => api,
        in: (column: string, values: string[]) => { call.column = column; call.size = values.length; result = () => db.rows.filter(r => values.includes(r[column])); return api; },
        range: (a: number, b: number) => { call.range = [a, b]; result = () => db.rows.slice(a, b + 1); return api; },
        then: (ok: any, fail: any) => Promise.resolve(db.fail ? { data: null, error: { message: 'permission denied' } } : { data: result(), error: null }).then(ok, fail),
      };
      return api;
    },
  },
}));

import {
  DUPLICATE_BLOCK, DUPLICATE_REGISTRY, DUPLICATE_UNREADABLE, RECURRING_OPERATIONAL, assertNoRegisteredDuplicate,
  duplicatesOfCanonical, loadDuplicateRegistry, registeredDuplicateIds, reviewReasonText,
} from './invoiceDuplicates';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DUP = id(1), CANON = id(2), OTHER = id(3);

beforeEach(() => {
  db.fail = false; db.calls = [];
  db.rows = [{ duplicate_recurring_id: DUP, canonical_invoice_id: CANON, requires_review: true, review_reasons: ['Saldo weicht ab'] }];
});

describe('Dublettenverzeichnis', () => {
  it('nennt Sicht und Verzeichnis fest', () => {
    expect(RECURRING_OPERATIONAL).toBe('zoho_recurring_invoices_operational');
    expect(DUPLICATE_REGISTRY).toBe('invoice_duplicate_registry');
  });

  it('sperrt eine Aktion auf einer registrierten Dublette', async () => {
    await expect(assertNoRegisteredDuplicate([OTHER, DUP])).rejects.toThrow(DUPLICATE_BLOCK);
  });

  it('lässt die führende und jede nicht registrierte Rechnung zu', async () => {
    await expect(assertNoRegisteredDuplicate([CANON, OTHER, null, undefined, ''])).resolves.toBeUndefined();
  });

  it('bricht bei nicht lesbarem Verzeichnis ab statt freizugeben', async () => {
    db.fail = true;
    await expect(assertNoRegisteredDuplicate([OTHER])).rejects.toThrow(DUPLICATE_UNREADABLE);
    await expect(loadDuplicateRegistry()).rejects.toThrow(DUPLICATE_UNREADABLE);
  });

  it('fragt nichts ab, wenn keine Rechnungskennung genannt ist', async () => {
    expect((await registeredDuplicateIds([null, 'INV-1', 'op:1'])).size).toBe(0);
    expect(db.calls).toHaveLength(0);
  });

  it('prüft große Auswahlen vollständig in Blöcken', async () => {
    const many = Array.from({ length: 250 }, (_, i) => id(100 + i));
    db.rows = [{ duplicate_recurring_id: many[249], canonical_invoice_id: CANON }];
    expect([...(await registeredDuplicateIds(many))]).toEqual([many[249]]);
    expect(db.calls.map(c => c.size)).toEqual([100, 100, 50]);
  });

  it('findet die erhaltene Original-Dublette zur führenden Rechnung', async () => {
    const links = await duplicatesOfCanonical([CANON]);
    expect(links.map(l => l.duplicate_recurring_id)).toEqual([DUP]);
    expect(db.calls[0].column).toBe('canonical_invoice_id');
  });

  it('lädt das Verzeichnis seitenweise ohne Kürzung', async () => {
    db.rows = Array.from({ length: 1001 }, (_, i) => ({ duplicate_recurring_id: id(1000 + i), canonical_invoice_id: CANON }));
    expect(await loadDuplicateRegistry()).toHaveLength(1001);
    expect(db.calls.map(c => c.range)).toEqual([[0, 999], [1000, 1999]]);
  });

  it('gibt Prüfgründe lesbar aus', () => {
    expect(reviewReasonText(['Saldo weicht ab', 'Zahlung an beiden'])).toBe('Saldo weicht ab; Zahlung an beiden');
    expect(reviewReasonText({ saldo: 'abweichend' })).toBe('saldo: abweichend');
    expect(reviewReasonText(null)).toBe('');
  });
});
