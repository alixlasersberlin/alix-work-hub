import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { tenantForSource } from '../_shared/parent-tenant.ts';

const de = { id: '8e2ae7d9-8c34-46d1-9e6a-180e4871a905', code: 'DE', zoho_source_system: 'zoho_eu_1' };
const at = { id: 'at-id', code: 'AT', zoho_source_system: 'zoho_eu_2' };

Deno.test('Mediapaket manual customer and order resolve to their existing DE company', () => {
  // Both records of the reported package have source_system=manual.
  const customerTenant = tenantForSource([de, at], 'manual');
  const orderTenant = tenantForSource([de, at], 'manual');
  assertEquals(customerTenant?.id, '8e2ae7d9-8c34-46d1-9e6a-180e4871a905');
  assertEquals(orderTenant?.id, '8e2ae7d9-8c34-46d1-9e6a-180e4871a905');
});

Deno.test('Mediapaket manual records do not grant DE access to AT-only staff', () => {
  assertEquals(tenantForSource([at], 'manual'), null);
});

Deno.test('Mediapaket Zoho AT records never fall back to DE', () => {
  assertEquals(tenantForSource([de], 'zoho_eu_2'), null);
  assertEquals(tenantForSource([de, at], 'zoho_eu_2')?.id, 'at-id');
});