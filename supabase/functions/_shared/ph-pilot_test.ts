import { assertEquals } from 'jsr:@std/assert@1';
import { pilotAssetsFor, PH_PILOT_SLUG } from './ph-pilot.ts';
Deno.test('pilot is Alix Alexion AI', () => assertEquals(PH_PILOT_SLUG, 'alix-alexion-ai'));
Deno.test('pilot assets follow channel rule and skip entries without file', () => {
  const rows = [{ url: 'a', channels: [] }, { url: 'b', channels: ['com'] }, { url: 'c', channels: ['de'] }, { url: null, channels: [] }];
  assertEquals(pilotAssetsFor(rows, 'com').map(r => r.url), ['a', 'b']);
  assertEquals(pilotAssetsFor(rows, 'de').map(r => r.url), ['a', 'c']);
});
