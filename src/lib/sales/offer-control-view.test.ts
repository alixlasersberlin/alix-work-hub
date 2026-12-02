import { describe, expect, it } from 'vitest';
import { employeeStats, filterRows, kpis, toViewRow, type StateRecord } from './offer-control-view';

const NOW = new Date('2026-12-02T10:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const st = (id: string, h: number, extra: Partial<StateRecord> = {}): StateRecord => ({
  offer_id: id, offer_number: id, offer_created_at: ago(h), advisor_name: 'Herr Eitner', employee_id: 'e1', reassigned_to: null,
  responsibility_problem: null, monitoring_active: true, is_legacy: false, legacy_released_at: null, current_stage: 0, escalated_at: null,
  first_contact_at: null, last_contact_at: null, contact_count: 0, callback_at: null, offer_value: 100, currency: 'EUR', closed_at: null, closure_reason: null, ...extra,
});

describe('Angebotsüberwachung Ansicht', () => {
  it('Kacheln zählen Altersgrenzen, Eskalation und fehlenden Kontakt', () => {
    const rows = [st('a', 10), st('b', 30), st('c', 80, { last_contact_at: ago(1) }), st('d', 200, { offer_value: 50, currency: 'CHF' })].map((s) => toViewRow(s, NOW));
    const k = kpis(rows);
    expect([k.open, k.over24, k.over48, k.over72, k.over7d, k.escalated, k.noContact]).toEqual([4, 3, 2, 2, 1, 2, 3]);
    expect(k.openTotals).toEqual({ EUR: 300, CHF: 50 });
  });
  it('Kontakt nach Erreichen der Stufe gilt als erledigt; Rückruf überfällig wird fällig', () => {
    expect(toViewRow(st('a', 30, { last_contact_at: ago(2) }), NOW).contactDue).toBe(false);
    expect(toViewRow(st('a', 30, { last_contact_at: ago(10) }), NOW).contactDue).toBe(true);
    expect(toViewRow(st('a', 5, { callback_at: ago(1) }), NOW).contactDue).toBe(true);
  });
  it('Filter: Neuzuordnung schlägt Berater, älteste zuerst', () => {
    const rows = [st('a', 30), st('b', 90, { reassigned_to: 'e2' }), st('c', 60)].map((s) => toViewRow(s, NOW));
    expect(filterRows(rows, { employee: 'e1' }).map((r) => r.offer_id)).toEqual(['c', 'a']);
    expect(filterRows(rows, { employee: 'e2' }).map((r) => r.offer_id)).toEqual(['b']);
  });
  it('Abschlussquote = angenommen / erstellt; entschiedene Quote getrennt', () => {
    const base = { approval_status: 'approved', accepted_at: null, declined_at: null, outcome: null, total_gross: 1000, advisor: 'Eitner', signed_at: null } as const;
    const offers = [
      { ...base, id: '1', created_at: ago(100), status: 'order', signed_at: ago(52) },
      { ...base, id: '2', created_at: ago(100), status: 'draft', declined_at: ago(1) },
      { ...base, id: '3', created_at: ago(100), status: 'draft' },
      { ...base, id: '4', created_at: ago(100), status: 'draft' },
    ];
    const [s] = employeeStats(offers, [], new Map([['eitner', 'e1']]));
    expect([s.created, s.accepted, s.declined, s.rateOverall, s.rateDecided, s.avgCloseHours]).toEqual([4, 1, 1, 25, 50, 48]);
  });
});
