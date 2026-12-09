import { describe, it, expect } from 'vitest';
import { groupOverdue, sumByCurrency, chooseLevel, reminderAmounts, draftStaleReason, formatCurrencyTotals } from './overdue';

const LEVELS = [
  { level: 1, days: 14, fee: 0, interest_pct: 0 },
  { level: 2, days: 28, fee: 5, interest_pct: 0 },
  { level: 3, days: 42, fee: 10, interest_pct: 5 },
];

describe('Überfällige Beträge live', () => {
  it('führt EUR und CHF getrennt und addiert sie nie', () => {
    const groups = groupOverdue([
      { customer_id: 'k1', currency: 'EUR', balance: 100, days_overdue: 20 },
      { customer_id: 'k1', currency: 'EUR', balance: 50.5, days_overdue: 40 },
      { customer_id: 'k1', currency: 'CHF', balance: 70, days_overdue: 10 },
    ]);
    expect(groups).toHaveLength(2);
    const eur = groups.find((g) => g.currency === 'EUR')!;
    const chf = groups.find((g) => g.currency === 'CHF')!;
    expect(eur.amount).toBe(150.5);
    expect(eur.max_days_overdue).toBe(40);
    expect(chf.amount).toBe(70);
    expect(sumByCurrency(groups, (g) => g.amount, (g) => g.currency)).toEqual({ EUR: 150.5, CHF: 70 });
  });

  it('zählt Rechnungen ohne Kundenzuordnung nicht mit', () => {
    expect(groupOverdue([{ customer_id: null, currency: 'EUR', balance: 900, days_overdue: 30 }])).toHaveLength(0);
  });

  it('weist je Währung einen eigenen Betrag aus, keine Gesamtsumme', () => {
    const text = formatCurrencyTotals({ CHF: 500, EUR: 1234 });
    expect(text).toContain('1.234,00');
    expect(text).toContain('500,00');
    expect(text).toContain('CHF');
    expect(text).not.toContain('1.734');
  });

  it('rechnet Mahngebühr und Zinsen auf dem Betrag der jeweiligen Währung', () => {
    // 1.000 × 5 % × 73/365 Tage = 10,00 Zinsen, dazu 10,00 Gebühr
    expect(reminderAmounts(1000, LEVELS[2], 73)).toEqual({ amount: 1000, fee: 10, interest: 10, total: 1020 });
    expect(reminderAmounts(200, LEVELS[1], 30)).toEqual({ amount: 200, fee: 5, interest: 0, total: 205 });
  });

  it('erhöht die Mahnstufe nur und senkt sie nie', () => {
    expect(chooseLevel(LEVELS, 0, 30)?.level).toBe(2);
    expect(chooseLevel(LEVELS, 2, 30)).toBeNull();
    expect(chooseLevel(LEVELS, 0, 5)).toBeNull();
  });

  it('sperrt Entwürfe, deren Betrag nicht mehr dem aktuellen Stand entspricht', () => {
    expect(draftStaleReason({ amount: 500, currency: 'EUR' }, 500)).toBeNull();
    expect(draftStaleReason({ amount: 500, currency: 'EUR' }, 300)).toMatch(/veraltet/);
    expect(draftStaleReason({ amount: 500, currency: 'EUR' }, 0)).toMatch(/keine Rechnung/);
    expect(draftStaleReason({ amount: 500, currency: 'CHF' }, undefined)).toMatch(/CHF/);
  });
});
