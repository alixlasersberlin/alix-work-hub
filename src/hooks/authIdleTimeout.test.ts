import { describe, expect, it } from 'vitest';
import { authIdleMinutes } from './authIdleTimeout';

describe('Automatische Abmeldung nach Inaktivität', () => {
  it.each([false, true])('gibt Super Admin 24 Stunden (mobil: %s)', (mobile) => {
    expect(authIdleMinutes(true, true, mobile) * 60 * 1000).toBe(86_400_000);
  });

  it.each([false, true])('belässt Admin bei 30 Minuten (mobil: %s)', (mobile) => {
    expect(authIdleMinutes(false, true, mobile)).toBe(30);
  });

  it('belässt andere Rollen am Desktop bei 30 Minuten', () => {
    expect(authIdleMinutes(false, false, false)).toBe(30);
  });

  it('belässt andere Rollen mobil bei 15 Minuten', () => {
    expect(authIdleMinutes(false, false, true)).toBe(15);
  });
});