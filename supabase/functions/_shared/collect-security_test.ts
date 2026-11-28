import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { assertCollectActionAllowed, assertInvoiceActionAllowed, assertCustomerActionAllowed, assertFinancialRecipientAllowed, CollectSecurityError, storedCollectRecipient, collectTenantAllowed, collectRegionAllowed } from './collect-security.ts';

Deno.test('permanent incident hold blocks actions regardless of the old December pause', async () => {
  await assertRejects(() => assertCollectActionAllowed({ rpc: async () => ({ data: true, error: null }) }, 'case'), CollectSecurityError, 'Dauerhafter');
});
Deno.test('unknown hold state fails closed', async () => {
  await assertRejects(() => assertCollectActionAllowed({ rpc: async () => ({ data: null, error: null }) }, 'case'), CollectSecurityError, 'nicht geprüft');
});
Deno.test('database failure blocks invoice sends', async () => {
  await assertRejects(() => assertInvoiceActionAllowed({ rpc: async () => ({ data: false, error: 'unavailable' }) }, 'invoice'), CollectSecurityError);
});
Deno.test('held invoice blocks all financial contact', async () => {
  await assertRejects(() => assertInvoiceActionAllowed({ rpc: async () => ({ data: true, error: null }) }, 'invoice'), CollectSecurityError, 'sicherheitsgesperrten');
});
Deno.test('held customer blocks financial reminders', async () => {
  await assertRejects(() => assertCustomerActionAllowed({ rpc: async () => ({ data: true, error: null }) }, 'customer'), CollectSecurityError, 'sicherheitsgesperrten');
});
Deno.test('generic financial sender cannot bypass a held recipient', async () => {
  await assertRejects(() => assertFinancialRecipientAllowed({ rpc: async () => ({ data: true, error: null }) }, 'customer@example.org'), CollectSecurityError, 'Sicherheitsstopp');
});
Deno.test('other cases remain actionable and use exact case identity', async () => {
  let called = '';
  await assertCollectActionAllowed({ rpc: async (name, args) => { called = `${name}:${args.p_case_id}`; return { data: false, error: null }; } }, 'other-case');
  assertEquals(called, 'collect_security_hold_active:other-case');
});
Deno.test('collection mail cannot redirect debt data to a different recipient', () => {
  assertEquals(storedCollectRecipient('attacker@example.org', 'customer@example.org'), null);
});
Deno.test('stored collection recipient remains supported', () => {
  assertEquals(storedCollectRecipient(undefined, 'customer@example.org'), 'customer@example.org');
  assertEquals(storedCollectRecipient('CUSTOMER@example.org', 'customer@example.org'), 'customer@example.org');
});
Deno.test('missing tenant and foreign tenant cannot authorize collection access', () => {
  assertEquals(collectTenantAllowed(null, [{id:'own'}]), false);
  assertEquals(collectTenantAllowed('other', [{id:'own'}]), false);
  assertEquals(collectTenantAllowed('own', [{id:'own'}]), true);
});
Deno.test('regional accounting cannot send across the EU and CH boundary', () => {
  assertEquals(collectRegionAllowed(['Buchhaltung EU'], 'CHF', 'CH'), false);
  assertEquals(collectRegionAllowed(['Buchhaltung CH'], 'EUR', 'DE'), false);
  assertEquals(collectRegionAllowed(['Buchhaltung EU'], 'EUR', 'DE'), true);
});