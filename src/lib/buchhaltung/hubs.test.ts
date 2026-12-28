import { describe, expect, it } from 'vitest';
import { navItems } from '@/lib/nav/navItems';
import { leafPaths } from '@/lib/start/areas';
import { HUBS } from './hubs';

describe('Buchhaltung – vier Hauptbereiche', () => {
  it('zeigt genau die vier freigegebenen Kacheln in Reihenfolge', () => {
    expect(HUBS.map(h => [h.title, h.subtitle, h.color])).toEqual([
      ['Offene Rechnungen', 'Forderungen aller Gesellschaften', '#2563eb'],
      ['Zahlungsimport', 'Automatischer Zahlungsabgleich', '#16a34a'],
      ['Mahnwesen', 'Automatische Mahnungen', '#d97706'],
      ['Inkasso', 'Forderungsübergabe und Verfolgung', '#dc2626'],
    ]);
  });

  it('verlinkt ausschließlich bereits bestehende Menüfunktionen', () => {
    const existing = new Set(leafPaths(navItems));
    for (const h of HUBS) for (const g of h.groups) for (const l of g.links) expect(existing.has(l.path), `${h.title}: ${l.path}`).toBe(true);
  });
});
