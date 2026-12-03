import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { tenantForSource } from './parent-tenant.ts';

const de = { id: 'de-id', code: 'DE', zoho_source_system: 'zoho_eu_1' };
const at = { id: 'at-id', code: 'AT', zoho_source_system: 'zoho_eu_2' };

Deno.test('orders created inside AlixWork belong to Germany', () => {
  for (const source of ['internal', 'manual', 'alixsmart', 'pdf_import', 'manual_import', 'shopify:shop.myshopify.com']) {
    assertEquals(tenantForSource([de, at], source)?.id, 'de-id');
  }
});

Deno.test('Zoho sources keep their exact company', () => {
  assertEquals(tenantForSource([de, at], 'zoho_eu_1')?.id, 'de-id');
  assertEquals(tenantForSource([de, at], 'zoho_eu_2')?.id, 'at-id');
});

Deno.test('staff without the owning company stay denied', () => {
  assertEquals(tenantForSource([at], 'internal'), null);
  assertEquals(tenantForSource([at], 'zoho_eu_1'), null);
  assertEquals(tenantForSource([de], 'zoho_eu_2'), null);
  assertEquals(tenantForSource([de], 'zoho_eu_9'), null);
  assertEquals(tenantForSource([de, at], null), null);
  assertEquals(tenantForSource([de, at], ''), null);
});
