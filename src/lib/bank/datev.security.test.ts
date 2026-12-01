import { describe, expect, it } from 'vitest';
import { buildDatevExtf, DATEV_DEFAULTS } from './datev';

describe('DATEV booking text is spreadsheet-safe', () => {
  it('exports an imported formula-looking purpose as literal text without changing the amount', () => {
    const content = buildDatevExtf([{ amount: 125.5, booking_date: '2026-12-01', purpose: '=1+1', currency: 'EUR' }], DATEV_DEFAULTS);
    const row = content.trim().split('\r\n').at(-1) ?? '';
    expect(row).toContain(`"'=1+1"`);
    expect(row.startsWith('125,50;')).toBe(true);
    expect(row).not.toContain(';"=1+1"');
  });
});