import { describe, it, expect, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { sameStatement } from './archiveOriginal';

describe('Original nachreichen', () => {
  it('nimmt nur eine Datei mit genau denselben Zeilen an', () => {
    expect(sameStatement(['b', 'a', 'a'], ['a', 'b', 'a'])).toBe(true);
  });
  it('lehnt fehlende, zusätzliche, abweichende oder leere Dateien ab', () => {
    expect(sameStatement(['a', 'b'], ['a', 'b', 'c'])).toBe(false);
    expect(sameStatement(['a', 'b', 'c'], ['a', 'b'])).toBe(false);
    expect(sameStatement(['a', 'x'], ['a', 'b'])).toBe(false);
    expect(sameStatement(['a', 'a'], ['a', 'b'])).toBe(false);
    expect(sameStatement([], [])).toBe(false);
  });
});
