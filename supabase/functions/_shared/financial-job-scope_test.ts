import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { financialScope, scopedFinancialRead } from './financial-job-scope.ts';

function query() {
  const calls: unknown[][] = [];
  const q = { in: (...args: unknown[]) => { calls.push(['in', ...args]); return q; }, eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return q; }, neq: (...args: unknown[]) => { calls.push(['neq', ...args]); return q; } };
  return { q, calls };
}
Deno.test('regional bookkeeping is scoped to assigned tenant and EU', () => {
  const { q, calls } = query();
  scopedFinancialRead(q, financialScope(['Buchhaltung EU'], [{ id: 'tenant-a' }]));
  assertEquals(calls, [['in', 'tenant_id', ['tenant-a']], ['in', 'accounting_region', ['EU']]]);
});
Deno.test('Swiss bookkeeping cannot read EU collection cases', () => {
  const { q, calls } = query();
  scopedFinancialRead(q, financialScope(['Buchhaltung CH'], [{ id: 'tenant-ch' }]), 'currency');
  assertEquals(calls, [['in', 'tenant_id', ['tenant-ch']], ['eq', 'currency', 'CHF']]);
});
Deno.test('administrator scope retains both regions but only assigned tenants', () => {
  assertEquals(financialScope(['Admin'], [{ id: 'a' }]), { machine: false, tenantIds: ['a'], regions: ['EU', 'CH'] });
});
Deno.test('private automatic jobs keep their global scope without staff login', () => {
  const { q, calls } = query();
  assertEquals(scopedFinancialRead(q, { machine: true, tenantIds: [], regions: [] }), q);
  assertEquals(calls, []);
});