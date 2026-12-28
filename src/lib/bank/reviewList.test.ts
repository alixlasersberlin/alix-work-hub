import { describe, expect, it } from 'vitest';
import { reviewListMatches } from './reviewList';

const entries = [
  { datum: '2026-08-18', bankbetrag: -683, pruefstatus: 'offen' },
  { datum: '2026-08-19', bankbetrag: '-2000.00', pruefstatus: 'offen' },
  { datum: '2026-07-15', bankbetrag: 396.67, pruefstatus: 'abgeschlossen' },
];

describe('Prüfliste in der Importvorschau', () => {
  it('kennzeichnet nur Zeilen mit gleichem Datum und gleichem Bankbetrag', () => {
    const hit = reviewListMatches([
      { booking_date: '2026-08-18', amount: -683.0 },
      { booking_date: '2026-08-18', amount: 683.0 },
      { booking_date: '2026-08-17', amount: -683.0 },
      { booking_date: '2026-08-19', amount: -2000 },
    ], entries);
    expect([...hit]).toEqual([0, 3]);
  });
  it('kennzeichnet abgeschlossene Prüfzeilen nicht mehr', () => {
    expect(reviewListMatches([{ booking_date: '2026-07-15', amount: 396.67 }], entries).size).toBe(0);
  });
  it('ignoriert Zeilen ohne Datum oder mit ungültigem Betrag', () => {
    expect(reviewListMatches([{ booking_date: null, amount: -683 }, { booking_date: '2026-08-18', amount: Number.NaN }], entries).size).toBe(0);
    expect(reviewListMatches([{ booking_date: '2026-08-18', amount: -683 }], [{ datum: null, bankbetrag: -683 }]).size).toBe(0);
  });
});
