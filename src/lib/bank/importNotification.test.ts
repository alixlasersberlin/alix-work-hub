import { describe, expect, it, vi } from 'vitest';
import { eventId, hasFindings, notificationText, notifyReview, RECIPIENT } from '../../../supabase/functions/bank-import-notify/rules';
import { importReviewSummary } from './importNotification';
import type { ParseResult, ParsedTx } from './types';

const clean = { rows: 96, duplicates: 0, invalid: 0, reviewRows: 0, returnDebits: 0,
  parserWarnings: 0, requiresReview: false, partial: false };
describe('Bankimport-Prüfhinweise ohne Finanzaktionen', () => {
  it('adressiert ausschließlich den bestätigten Empfänger und verwendet festen Text ohne Rohdaten', () => {
    expect(RECIPIENT).toBe('buchhaltung@alix-operation.de');
    expect(notificationText({ ...clean, returnDebits: 26 })).toContain('Rückbelastungen zur Prüfung: 26');
    expect(notificationText(clean)).toContain('keine Zahlung, Gebühr oder Mahnung');
  });
  it.each(['duplicates', 'invalid', 'reviewRows', 'returnDebits', 'parserWarnings'])('meldet neue %s', key => {
    expect(hasFindings({ ...clean, [key]: 1 })).toBe(true);
  });
  it('versendet für eine unauffällige Vorschau nichts und reserviert nichts', async () => {
    const deps = { claim: vi.fn(), send: vi.fn(), finish: vi.fn() };
    expect(await notifyReview('id', clean, deps)).toEqual({ state: 'no_findings' });
    expect(deps.claim).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
  });
  it('reserviert identische Hinweise bei überlappenden Aufrufen nur einmal', async () => {
    const claimed = new Set<string>();
    const deps = { claim: async (id: string) => { if (claimed.has(id)) return false; claimed.add(id); return true; },
      send: vi.fn(async () => ({ accepted: true })), finish: vi.fn(async () => {}) };
    const summary = { ...clean, reviewRows: 18 };
    const results = await Promise.all([notifyReview('same', summary, deps), notifyReview('same', summary, deps)]);
    expect(results.map(r => r.state).sort()).toEqual(['accepted', 'already_attempted']);
    expect(deps.send).toHaveBeenCalledTimes(1);
  });
  it('wiederholt einen unbestätigten Versand nie', async () => {
    let reserved = false;
    const deps = { claim: async () => { const fresh = !reserved; reserved = true; return fresh; },
      send: vi.fn(async () => { throw new Error('timeout'); }), finish: vi.fn(async () => {}) };
    expect((await notifyReview('id', { ...clean, invalid: 1 }, deps)).state).toBe('unconfirmed');
    expect((await notifyReview('id', { ...clean, invalid: 1 }, deps)).state).toBe('already_attempted');
    expect(deps.send).toHaveBeenCalledTimes(1);
  });
  it('bindet die Reservierung an Konto, Datei und neue Hinweise', async () => {
    const a = await eventId('konto-a', 'abc', clean);
    expect(await eventId('konto-a', 'abc', { ...clean })).toBe(a);
    expect(await eventId('konto-b', 'abc', clean)).not.toBe(a);
    expect(await eventId('konto-a', 'def', clean)).not.toBe(a);
    expect(await eventId('konto-a', 'abc', { ...clean, reviewRows: 1 })).not.toBe(a);
  });
  it('übernimmt REJECT und Prüflisten-/Duplikatzähler rein aus der Vorschau', () => {
    const result = { format: 'csv', warnings: [], requiresReview: false } as ParseResult;
    const rows = [{ amount: -464.33, booking_text: 'REJECT', raw_data: {} },
      { amount: 464.33, booking_text: 'REJECT', raw_data: {} }] as ParsedTx[];
    expect(importReviewSummary(result, rows, new Set([0]), new Set([0]), 'Outbank.csv')).toEqual({
      ...clean, rows: 2, duplicates: 1, reviewRows: 1, returnDebits: 1,
    });
    expect(importReviewSummary(result, rows, new Set(), new Set(), 'Teil-Auszug.csv').partial).toBe(true);
  });
});