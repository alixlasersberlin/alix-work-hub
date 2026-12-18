import { describe, expect, it } from 'vitest';
import { lastSendDates, formatLastSend } from './lastSend';
import type { SendEvent } from './sendReport';

const at = '2026-12-18T03:52:00Z';
const later = '2026-12-18T04:06:00Z';
const start = (channel: string): SendEvent => ({ action: 'versand_start', created_at: at, new_data: { run_id: channel, channel } });
const result = (channel: string, status: string, created_at = at): SendEvent => ({ action: 'versand_ergebnis', created_at, new_data: { run_id: channel, key: 'K-1', status } });

describe('letzter Gerätesperren-Versand', () => {
  it('ermittelt den neuesten bestätigten Versand getrennt je Kanal, unabhängig von der Reihenfolge', () => {
    expect(lastSendDates([result('email', 'sent', later), start('sms'), result('sms', 'sent'), start('email'), result('email', 'sent')], [], [], []))
      .toEqual({ 'K-1': { email: later, sms: at } });
  });
  it('überschreibt erfolgreichen Versand nicht mit Fehlern, übersprungenen oder unbestätigten Versuchen', () => {
    expect(lastSendDates([start('email'), result('email', 'sent'), ...['failed', 'skipped', 'uncertain'].map(s => result('email', s, later))], [], [], []))
      .toEqual({ 'K-1': { email: at } });
  });
  it('berücksichtigt ältere Kunden-E-Mails, aber keine Archivkopien oder fremden Sendungen', () => {
    const mail = { source_id: 'device-lock-K-1-1797566740597', status: 'sent', sent_at: at, metadata: { role: 'primary' } };
    expect(lastSendDates([], [mail, { ...mail, sent_at: later, metadata: { role: 'bcc' } }, { ...mail, source_id: 'invoice-K-2' }], [], []))
      .toEqual({ 'K-1': { email: at } });
  });
  it('ordnet bestätigte SMS über die zugehörige Anfrage dem Kunden zu', () => {
    const request = { action: 'sms_send_requested', record_id: 'lock1', created_at: at, details: { attempt_id: 'a', record_type: 'device_lock', record_ids: ['lock1', 'lock2'] } };
    const accepted = { action: 'sms_send_result', record_id: 'lock1', created_at: later, details: { attempt_id: 'a', status: 'accepted' } };
    expect(lastSendDates([], [], [accepted, request], [{ id: 'lock1', key: 'K-1' }, { id: 'lock2', key: 'K-1' }]))
      .toEqual({ 'K-1': { sms: later } });
    expect(lastSendDates([], [], [request, { ...accepted, details: { attempt_id: 'a', status: 'failed' } }], [{ id: 'lock1', key: 'K-1' }])).toEqual({});
  });
  it('zeigt Datum und Uhrzeit in deutscher Ortszeit und ohne Nachweis einen Strich', () => {
    expect(formatLastSend(at)).toBe('18.12.26, 04:52');
    expect(formatLastSend()).toBe('—');
  });
});