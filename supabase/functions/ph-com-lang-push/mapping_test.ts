import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { remoteMappingMatches } from './mapping.ts';
Deno.test('remote target must independently match the hub identity', () => {
  assertEquals(remoteMappingMatches({ mappings: [{ hub_id:'h1', product_id:'r1' }] },'h1','r1'),true);
  assertEquals(remoteMappingMatches({ mappings: [{ hub_id:'h2', product_id:'r1' }] },'h1','r1'),false);
  assertEquals(remoteMappingMatches({ mappings: [{ hub_id:'h1', product_id:'r2' }] },'h1','r1'),false);
  assertEquals(remoteMappingMatches({ mappings: [{ hub_id:'h1', product_id:'r1' }, {hub_id:'h1', product_id:'r1'}] },'h1','r1'),false);
  assertEquals(remoteMappingMatches({ arbitrary: { hub_id:'h1', product_id:'r1' } },'h1','r1'),false);
});
