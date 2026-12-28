import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { currentDepositStage, depositClaim, depositNamedBy } from './deposit-claim.ts';

const T1 = '10000000-0000-4000-8000-000000000001', T2 = '20000000-0000-4000-8000-000000000002';
const O1 = 'A0000000-0000-4000-8000-00000000000A', O2 = 'b0000000-0000-4000-8000-00000000000b';
const D1 = 'd0000000-0000-4000-8000-000000000001', D2 = 'd0000000-0000-4000-8000-000000000002';
const stages = [
  { id: 'stage2', enabled: true, days_after_due: 14 },
  { id: 'stage1', enabled: true, days_after_due: 7 },
  { id: 'stage3', enabled: false, days_after_due: 21 },
];
const now = Date.parse('2026-12-28T12:00:00Z');
const dep = { id: D1, order_id: O1, tenant_id: T1, due_date: '2026-12-18', invoice_id: null, linked_invoice_id: null, invoice_number: null, order_number: 'SO-1', deposit_number: 'ANZ-1' };

Deno.test('stage follows the reminder run: latest reached enabled stage, first stage before anything is due', () => {
  assertEquals(currentDepositStage(stages, '2026-12-18', now), 'stage1');
  assertEquals(currentDepositStage(stages, '2026-12-10', now), 'stage2');
  assertEquals(currentDepositStage(stages, '2026-11-01', now), 'stage2'); // disabled stage3 never counts
  assertEquals(currentDepositStage(stages, '2026-12-27', now), 'stage1');
  assertEquals(currentDepositStage(stages, null, now), 'stage1');
});
Deno.test('missing, disabled or unusable stage settings give no stage', () => {
  assertEquals(currentDepositStage(null, '2026-12-18', now), null);
  assertEquals(currentDepositStage([], '2026-12-18', now), null);
  assertEquals(currentDepositStage([{ id: 'stage1', enabled: false, days_after_due: 7 }], '2026-12-18', now), null);
  assertEquals(currentDepositStage([...stages, { id: 'x|y', enabled: true, days_after_due: 1 }], '2026-12-18', now), null);
  assertEquals(currentDepositStage([{ enabled: true, days_after_due: 1 }], '2026-12-18', now), null);
});
Deno.test('collective mail, SMS and reminder run name the same claim for one deposit, without an invoice number', () => {
  const fromScreen = depositClaim(dep, stages, [T1], now);
  const fromRun = { record: (dep.order_id ?? dep.id).toLowerCase(), level: 'stage1' }; // anzahlung-mahn-engine: dep.order_id ?? dep.id, stage.id
  assertEquals([fromScreen?.scope, fromScreen?.record, fromScreen?.level], ['deposit_order', fromRun.record, fromRun.level]);
  assertEquals(fromScreen?.invoiceIds, []);
  assertEquals(fromScreen?.invoiceNumbers, ['AZ-SO-1']);
});
Deno.test('a separate deposit of another order is a separate claim', () => {
  const a = depositClaim(dep, stages, [T1], now), b = depositClaim({ ...dep, id: D2, order_id: O2 }, stages, [T1], now);
  assertEquals(a?.record === b?.record, false);
});
Deno.test('a deposit without an order is identified by its own record', () => {
  assertEquals(depositClaim({ ...dep, order_id: null }, stages, [T1], now)?.record, D1);
});
Deno.test('another tenant, a missing tenant, a broken identity or missing stages are not resolvable', () => {
  assertEquals(depositClaim(dep, stages, [T2], now), null);
  assertEquals(depositClaim({ ...dep, tenant_id: null }, stages, [T1], now), null);
  assertEquals(depositClaim({ ...dep, id: 'ANZ-1' }, stages, [T1], now), null);
  assertEquals(depositClaim({ ...dep, order_id: 'SO-1' }, stages, [T1], now), null);
  assertEquals(depositClaim(dep, null, [T1], now), null);
  assertEquals(depositClaim(null, stages, [T1], now), null);
});
Deno.test('a server job may resolve across tenants; invoice links are carried for the review hold', () => {
  const c = depositClaim({ ...dep, tenant_id: T2, invoice_id: 'i1', linked_invoice_id: 'i2', invoice_number: ' AZ-9 ' }, stages, null, now);
  assertEquals([c?.invoiceIds, c?.invoiceNumbers], [['i1', 'i2'], ['AZ-9', 'AZ-SO-1']]);
});
Deno.test('a reminder must name the deposit by one of its own numbers, never by amount or customer', () => {
  assertEquals([depositNamedBy(dep, 'ANZ-1'), depositNamedBy(dep, ' SO-1 '), depositNamedBy(dep, 'ANZ-2'), depositNamedBy(dep, ''), depositNamedBy(dep, null)], [true, true, false, false, false]);
});

import { resolveDepositClaim } from './deposit-claim.ts';
const C = 'c0000000-0000-4000-8000-000000000001';
function store(opts: { multi?: boolean; legacy?: boolean; orderTenant?: boolean; peerTenant?: boolean; customer?: boolean; error?: boolean } = {}) {
  return { from: (table: string) => {
    const data = table === 'orders' ? { id: O1, customer_id: opts.customer === false ? 'other' : C, source_system: opts.orderTenant === false ? 'zoho_other' : 'zoho_test' }
      : table === 'tenants' ? [{ id: T1, zoho_source_system: 'zoho_test' }, { id: T2, zoho_source_system: 'zoho_other' }]
      : table === 'finance_deposits' ? [{ id: D1, customer_id: C, tenant_id: T1 }, ...(opts.multi ? [{ id: D2, customer_id: C, tenant_id: opts.peerTenant === false ? T2 : T1 }] : [])]
      : table === 'audit_logs' ? (opts.legacy ? [{ id: 'old' }] : []) : null;
    const q: any = { select: () => q, eq: () => q, gte: () => q, limit: () => q, maybeSingle: () => q, then: (f: any) => Promise.resolve({ data, error: opts.error ? 'failure' : null }).then(f) }; return q;
  } };
}
Deno.test('verified order/customer/tenant gives an exact scoped deposit token shared by all paths', async () => {
  const c = await resolveDepositClaim(store(), { ...dep, customer_id: C }, stages, [T1], now);
  assertEquals(c?.record, O1.toLowerCase());
  assertEquals(c?.invoiceIds, [`deposit:${T1}:${D1}`]);
});
Deno.test('two deposits of the same order get distinct tenant-scoped records without order-wide invoice aliases', async () => {
  const a = await resolveDepositClaim(store({ multi: true }), { ...dep, customer_id: C }, stages, [T1], now);
  const b = await resolveDepositClaim(store({ multi: true }), { ...dep, id: D2, customer_id: C }, stages, [T1], now);
  assertEquals([a?.record, b?.record], [`${T1}:${D1}`, `${T1}:${D2}`]);
  assertEquals([a?.invoiceNumbers, b?.invoiceNumbers], [[], []]);
});
Deno.test('ambiguous historical order-only claim, mismatched customer/company/peers or lookup failure refuse', async () => {
  for (const opts of [{ multi: true, legacy: true }, { orderTenant: false }, { customer: false }, { multi: true, peerTenant: false }, { error: true }]) {
    assertEquals(await resolveDepositClaim(store(opts), { ...dep, customer_id: C }, stages, [T1], now), null);
  }
});

Deno.test('friendly OP Light reminder maps to configured Zahlungserinnerung, never the latest escalation', async () => {
  const configured = [{ id: 'stage1', name: 'Zahlungserinnerung', enabled: true, days_after_due: 7 }, { id: 'stage2', name: '1. Mahnung', enabled: true, days_after_due: 14 }];
  const old = { ...dep, customer_id: C, due_date: '2026-11-01' };
  const mail = await resolveDepositClaim(store(), old, configured, [T1], now, 'reminder');
  const run = await resolveDepositClaim(store(), old, configured, [T1], now);
  assertEquals([mail?.record, mail?.level, run?.record, run?.level], [O1.toLowerCase(), 'stage1', O1.toLowerCase(), 'stage2']);
  assertEquals(await resolveDepositClaim(store(), old, stages, [T1], now, 'reminder'), null);
  assertEquals(await resolveDepositClaim(store(), old, [...configured, { ...configured[0], id: 'duplicate' }], [T1], now, 'reminder'), null);
});
