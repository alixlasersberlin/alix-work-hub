import { describe, it, expect } from 'vitest';
import { lieferscheinSkipsRelease } from './lieferschein-access';

const roles = (...r: string[]) => (role: string) => r.includes(role);

describe('Lieferschein ohne Freigabeverfahren', () => {
  it('gilt für Admin und Super Admin', () => {
    expect(lieferscheinSkipsRelease(roles('Admin'))).toBe(true);
    expect(lieferscheinSkipsRelease(roles('Super Admin'))).toBe(true);
  });
  it('gilt nicht für andere Rollen', () => {
    expect(lieferscheinSkipsRelease(roles('Order', 'Tourenplanung', 'Buchhaltung Admin'))).toBe(false);
    expect(lieferscheinSkipsRelease(roles())).toBe(false);
  });
});
