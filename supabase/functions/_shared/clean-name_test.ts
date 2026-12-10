import { assertEquals } from 'jsr:@std/assert@1';
import { cleanName } from './clean-name.ts';

Deno.test('cleanName entfernt unsichtbare Steuerzeichen aus Namen', () => {
  assertEquals(cleanName('BEAUTYYOU \u202ASanda-Andreea Enache'), 'BEAUTYYOU Sanda-Andreea Enache');
  assertEquals(cleanName('\uFEFFCosmAesthetiC \u202ACaglar De\u202C'), 'CosmAesthetiC Caglar De');
  assertEquals(cleanName('Dr. Evgenia Janša'), 'Dr. Evgenia Janša');
  assertEquals(cleanName('  \u200B '), null);
  assertEquals(cleanName(null), null);
});
