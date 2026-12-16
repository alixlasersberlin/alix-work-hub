import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

import { nextLostLoginState } from './useLostLoginNotice';

describe('Hinweis bei verlorener Anmeldung', () => {
  it('meldet erst nach zwei aufeinanderfolgenden Prüfungen ohne Anmeldung', () => {
    const first = nextLostLoginState(0, false);
    expect(first.lost).toBe(false);
    expect(nextLostLoginState(first.misses, false).lost).toBe(true);
  });
  it('setzt nach einer gültigen Anmeldung zurück', () => {
    expect(nextLostLoginState(1, true)).toEqual({ misses: 0, lost: false });
  });
});
