import { describe, expect, it } from 'vitest';
import { buildSendReports, sendReportCsv, type SendEvent } from './sendReport';

const rec = (key: string, address = `${key}@example.com`) => ({ key, name: `Kunde ${key}`, address, invoices: ['RE-1'], total: 100, ref: `ref-${key}` });
const start = (at: string, keys = ['a', 'b', 'c', 'd']): SendEvent => ({
  action: 'versand_start', created_at: at, user_id: 'u1',
  new_data: { run_id: 'r1', channel: 'email', subject: 'S', text: 'T', recipients: keys.map((k) => rec(k, k === 'b' ? '' : undefined)), not_selected: [rec('x')] },
});
const result = (at: string, key: string, status: string, error?: string): SendEvent =>
  ({ action: 'versand_ergebnis', created_at: at, new_data: { run_id: 'r1', key, status, error } });
const T0 = '2026-12-18T03:52:00.000Z';
const later = Date.parse(T0) + 60 * 60 * 1000;

describe('buildSendReports', () => {
  it('zeigt bei vollständigem Lauf gesendet, fehlgeschlagen und übersprungen je Kunde', () => {
    const [r] = buildSendReports([
      start(T0), result('2026-12-18T03:52:02.000Z', 'a', 'sent'), result('2026-12-18T03:52:04.000Z', 'c', 'failed', 'Adresse abgelehnt'),
      result('2026-12-18T03:52:06.000Z', 'd', 'sent'),
      { action: 'versand_ende', created_at: '2026-12-18T03:52:07.000Z', new_data: { run_id: 'r1', reason: 'complete' } },
    ], [], later);
    expect(r.state).toBe('complete');
    expect(r.rows.map((x) => x.status)).toEqual(['sent', 'skipped', 'failed', 'sent']);
    expect(r.rows[2].detail).toBe('Adresse abgelehnt');
    expect(r.counts).toMatchObject({ sent: 2, failed: 1, skipped: 1, uncertain: 0, not_attempted: 0 });
    expect(r.notSelected).toHaveLength(1);
  });

  it('kennzeichnet einen Lauf ohne Abschluss als abgebrochen: erster offener Kunde unbestätigt, die übrigen nicht versucht', () => {
    const [r] = buildSendReports([start(T0), result('2026-12-18T03:52:02.000Z', 'a', 'sent')], [], later);
    expect(r.state).toBe('aborted');
    expect(r.rows.map((x) => x.status)).toEqual(['sent', 'skipped', 'uncertain', 'not_attempted']);
  });

  it('klärt offene Kunden über das Versandprotokoll', () => {
    const [r] = buildSendReports([start(T0), result('2026-12-18T03:52:02.000Z', 'a', 'sent')], [{ source_id: 'ref-c', status: 'sent' }], later);
    expect(r.rows.map((x) => x.status)).toEqual(['sent', 'skipped', 'sent', 'uncertain']);
  });

  it('zeigt einen frischen Lauf ohne Abschluss als laufend und nicht als abgebrochen', () => {
    const [r] = buildSendReports([start(T0)], [], Date.parse(T0) + 20_000);
    expect(r.state).toBe('running');
    expect(r.rows.filter((x) => x.status === 'pending')).toHaveLength(3);
  });

  it('exportiert alle Kunden einschließlich der abgewählten', () => {
    const [r] = buildSendReports([start(T0)], [], later);
    const csv = sendReportCsv(r);
    expect(csv.split('\r\n')).toHaveLength(6);
    expect(csv).toContain('Nicht ausgewählt');
  });
});
