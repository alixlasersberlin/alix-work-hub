import { describe, expect, it } from 'vitest';
import { devicePage, devicePageSize, devicesFirst } from './deviceList';

describe('Geräteliste', () => {
  it('zeigt Geräte vor Zubehör und erhält die Reihenfolge innerhalb der Gruppen', () => {
    const items = [
      { name: '12 Pin Nadelaufsatz', product_group: 'Needling Dr. Pen' },
      { name: 'Alix Apex', product_group: 'Alexandritlaser', categories: ['Alix Lasers EU'] },
      { name: 'Schutzbrille' },
      { name: 'ALIX COOLMOTION 12' },
    ];
    expect(devicesFirst(items)).toEqual([items[1], items[3], items[0], items[2]]);
    expect(items[0].name).toBe('12 Pin Nadelaufsatz');
  });
  it('zeigt höchstens 50 und hält alle übrigen Einträge auf Folgeseiten erreichbar', () => {
    const items = Array.from({ length: 126 }, (_, i) => i);
    expect(devicePage(items, 1).items).toEqual(items.slice(0, 50));
    expect(devicePage(items, 2).items).toEqual(items.slice(50, 100));
    expect(devicePage(items, 3)).toMatchObject({ page: 3, pages: 3, start: 101, end: 126, items: items.slice(100) });
  });
  it('begrenzt ungültige und nach Filterung überhöhte Seiten', () => {
    expect(devicePage([1, 2], 7)).toMatchObject({ page: 1, items: [1, 2] });
    expect(devicePage([1], NaN).page).toBe(1);
    expect(devicePage([], -1)).toMatchObject({ page: 1, pages: 1, start: 0, end: 0, items: [] });
  });
  it.each([30, 50, 100] as const)('zeigt bei Auswahl %i genau diese Seitengröße', size => {
    const items = Array.from({ length: 126 }, (_, i) => i);
    expect(devicePage(items, 1, size).items).toEqual(items.slice(0, size));
    expect(devicePage(items, 2, size).items).toEqual(items.slice(size, size * 2));
  });
  it('zeigt alle Treffer auf einer Seite, auch nach vorheriger Folgeseite', () => {
    const items = Array.from({ length: 376 }, (_, i) => i);
    expect(devicePage(items, 5, 'all')).toMatchObject({ page: 1, pages: 1, start: 1, end: 376, items });
    expect(devicePage([], 1, 'all').items).toEqual([]);
  });
  it('liest nur erlaubte Größen und verwendet standardmäßig 50', () => {
    expect(['30', '50', '100', 'all', null, '999'].map(devicePageSize)).toEqual([30, 50, 100, 'all', 50, 50]);
  });
});