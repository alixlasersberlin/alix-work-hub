import { describe, expect, it } from 'vitest';
import { conversationUrl, filterCalls, filterCallbacks, formatBerlin, priorityOf, sortCallbacks, type Callback } from './callbacks';

const cb = (over: Partial<Callback>): Callback => ({
  id: 'x', conversation_id: 'conv_abc123', caller_name: 'Erika Beispiel', phone_e164: '+493023125007', concern: 'Liefertermin', department: 'lieferungen',
  status: 'new', is_test: false, handled_by: null, handled_at: null, internal_note: null, customer_id: null, customer_name: null, handler_name: null,
  notified_at: null, escalated_at: null, history: [], created_at: '2026-12-23T04:38:00Z', updated_at: '2026-12-23T04:38:00Z', due_at: '2026-12-23T11:00:00Z', overdue: false, ...over,
});
const all = { view: 'alle' as const, department: 'alle', q: '', showTests: false };

describe('Rückrufzentrale', () => {
  it('blendet Testeinträge standardmäßig aus', () => {
    const list = [cb({ id: 'real' }), cb({ id: 'test', is_test: true })];
    expect(filterCallbacks(list, all).map((c) => c.id)).toEqual(['real']);
    expect(filterCallbacks(list, { ...all, showTests: true })).toHaveLength(2);
  });
  it('filtert nach Status, Abteilung und Suche (Name, Anliegen, Rufnummer in jeder Schreibweise)', () => {
    const list = [cb({ id: 'a' }), cb({ id: 'b', status: 'in_progress', department: 'technik', caller_name: 'Max Muster', phone_e164: '+493023125008' }), cb({ id: 'c', status: 'done' })];
    expect(filterCallbacks(list, { ...all, view: 'offen' }).map((c) => c.id)).toEqual(['a', 'b']);
    expect(filterCallbacks(list, { ...all, view: 'erledigt' }).map((c) => c.id)).toEqual(['c']);
    expect(filterCallbacks(list, { ...all, department: 'technik' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCallbacks(list, { ...all, q: 'muster' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCallbacks(list, { ...all, q: '030 23125 008' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCallbacks(list, { ...all, q: 'liefertermin' })).toHaveLength(3);
  });
  it('leitet die Priorität aus der Frist ab und sortiert Dringendes nach oben', () => {
    const now = Date.parse('2026-12-23T10:45:00Z');
    expect(priorityOf(cb({ due_at: '2026-12-23T10:00:00Z' }), now)).toBe('ueberfaellig');
    expect(priorityOf(cb({ due_at: '2026-12-23T11:00:00Z' }), now)).toBe('bald');
    expect(priorityOf(cb({ due_at: '2026-12-23T13:00:00Z' }), now)).toBe('normal');
    expect(priorityOf(cb({ status: 'done', due_at: '2026-12-23T10:00:00Z' }), now)).toBeNull();
    const sorted = sortCallbacks([cb({ id: 'done', status: 'done' }), cb({ id: 'later', due_at: '2026-12-23T13:00:00Z' }), cb({ id: 'first', due_at: '2026-12-23T09:00:00Z' })]);
    expect(sorted.map((c) => c.id)).toEqual(['first', 'later', 'done']);
  });
  it('zeigt Zeiten in Europe/Berlin und verlinkt nur echte Gespräche', () => {
    expect(formatBerlin('2026-12-23T04:38:00Z')).toBe('23.12.2026, 05:38');
    expect(conversationUrl(cb({}))).toBe('https://elevenlabs.io/app/agents/history/conv_abc123');
    expect(conversationUrl(cb({ is_test: true }))).toBeNull();
    expect(conversationUrl(cb({ conversation_id: 'a/../b' }))).toBeNull();
  });
  it('zeigt Anrufe ohne Rückrufwunsch neueste zuerst, ohne Testeinträge und mit Suche über den Kundenvorschlag', () => {
    const call = (id: string, over = {}) => ({ id, conversation_id: `conv_${id}`, created_at: '2026-12-28T04:00:00Z', is_test: false, duration_seconds: null, known: false, customer_id: null, customer_name: null, ...over });
    const list = [call('alt', { created_at: '2026-12-27T09:00:00Z', phone_e164: '+493023125008' }), call('neu', { known: true, customer_name: 'Studio Beispiel' }), call('test', { is_test: true })];
    expect(filterCalls(list, { q: '', showTests: false }).map((c) => c.id)).toEqual(['neu', 'alt']);
    expect(filterCalls(list, { q: '', showTests: true })).toHaveLength(3);
    expect(filterCalls(list, { q: 'beispiel', showTests: false }).map((c) => c.id)).toEqual(['neu']);
    expect(filterCalls(list, { q: '030 23125 008', showTests: false }).map((c) => c.id)).toEqual(['alt']);
  });
});
