import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { canComplete, canConfirmCoverage } from './rules.ts';

Deno.test('coverage confirmation needs a real period, evidence and a reason', () => {
  const ok = { from: '2026-12-01', to: '2026-12-28', evidence: 'Kontoauszug 12/2026 vollständig', note: 'Tag für Tag abgeglichen' };
  assertEquals(canConfirmCoverage(ok), true);
  assertEquals(canConfirmCoverage({ ...ok, from: '2026-12-29' }), false);
  assertEquals(canConfirmCoverage({ ...ok, to: '28.12.2026' }), false);
  assertEquals(canConfirmCoverage({ ...ok, evidence: 'kurz' }), false);
  assertEquals(canConfirmCoverage({ ...ok, note: '   ' }), false);
});
Deno.test('a review notice is closed only with evidence, result and the later-payment check', () => {
  assertEquals(canComplete({ evidence: 'Beleg 1', note: 'geprüft und geklärt', laterPaymentsChecked: true }), true);
  assertEquals(canComplete({ evidence: 'Beleg 1', note: 'geprüft und geklärt', laterPaymentsChecked: false }), false);
});
