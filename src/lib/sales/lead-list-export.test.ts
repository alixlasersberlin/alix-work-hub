import { describe, expect, it } from 'vitest';
import { leadCsv, selectedVisibleLeads, toggleVisibleLeads } from './lead-list-export';
import type { MyLead } from './my-leads';

const leads: MyLead[] = [{ id: '1', created_at: '2026-12-10', lead_status: 'Neu' }, { id: '2', created_at: '2026-12-10', lead_status: 'Neu' }];
describe('Lead-Auswahl und Export', () => {
  it('exportiert nur einzeln markierte sichtbare Zeilen', () => {
    expect(selectedVisibleLeads(leads, new Set(['2', 'hidden'])).map(l => l.id)).toEqual(['2']);
  });
  it('markiert alle gefilterten Zeilen und hebt ihre Auswahl wieder auf', () => {
    const selected = toggleVisibleLeads(leads, new Set(['1']));
    expect([...selected]).toEqual(['1', '2']);
    expect([...toggleVisibleLeads(leads, selected)]).toEqual([]);
  });
  it('schützt CSV-Zellen gegen Formelausführung und erhält Sonderzeichen', () => {
    const csv = leadCsv([['=1+1', 'Müller; "Haut"', '+49123']]);
    expect(csv).toContain('"\'=1+1";"Müller; ""Haut""";"\'+49123"');
    expect(csv.startsWith('\uFEFF')).toBe(true);
  });
});