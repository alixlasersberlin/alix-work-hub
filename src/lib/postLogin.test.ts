import { describe, expect, it, vi, beforeEach } from 'vitest';

const sales = { target: null as string | null };
vi.mock('@/lib/sales/portal-navigation', () => ({ pendingSalesReturn: () => sales.target }));
import { hasPendingWelcome, markPostLogin, postLoginTarget } from './postLogin';

describe('Ziel nach dem Login', () => {
  beforeEach(() => { sales.target = null; sessionStorage.clear(); });
  it('öffnet beim normalen Einstieg den Startbildschirm', () => {
    expect(postLoginTarget()).toBe('/home');
  });
  it('behält ein gemerktes Rücksprungziel', () => {
    sales.target = '/meine-leads/angebot?lead=1';
    expect(postLoginTarget()).toBe('/meine-leads/angebot?lead=1');
  });
  it('erzwingt die frühere Willkommensseite nicht mehr', () => {
    markPostLogin();
    expect(hasPendingWelcome()).toBe(false);
  });
});
