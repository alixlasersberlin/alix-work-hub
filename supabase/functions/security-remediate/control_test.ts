import { assert, assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { correctionProposal, controlInventory, approvalIdentity } from './control.ts';
Deno.test('inventory preserves historical 188 findings and current 474 scan records separately from 493 database hints', () => {
  assertEquals(controlInventory.sourceCounts.historicalDeepOpen, 188);
  assertEquals(controlInventory.findings.filter(f => f.source === 'agent_security_v2' && f.status === 'open').length, 467);
  assertEquals(controlInventory.findings.filter(f => f.source === 'supabase_linter').length, 493);
  assertEquals(controlInventory.findings.filter(f => f.status === 'resolved').length, 35);
  assertEquals(controlInventory.deduplicationComplete, false);
  assertEquals(controlInventory.scanStatus, 'incomplete');
  assertEquals(controlInventory.audit.complete, false);
});
for (const id of [
  'deep:lov_finding_209ac9df0e293f49', 'deep:lov_finding_6bdc45abf053d23e',
  'deep:lov_finding_a75e27ec4d54559d', 'deep:lov_finding_cd621b68583af549',
  'deep:lov_finding_dee2f25deaa8bfd7', 'deep:lov_finding_7596267ca3ddaaea',
  'deep:lov_finding_9fcacb28cc4c5d46', 'db:authenticated:public.has_role(check_role text)',
  'audit:SCC-FINAL-001', 'audit:SCC-FINAL-002',
]) {
  Deno.test(`targeted Product Hub correction ${id} preserves identity and closes only with evidence`, () => {
    const f = controlInventory.findings.find(item => item.id === id);
    assert(f);
    assertEquals(f.status, 'resolved');
    assertEquals(f.classification, 'resolved');
    assert((f.evidence ?? []).some(e => e.includes('producthub-zehn-blocker-2026-11-29.md')));
    assertEquals(controlInventory.release.blocked, true);
  });
}
Deno.test('correction approval rejects unknown identities and stale report revisions', () => {
  assertThrows(() => correctionProposal('stale', ['unknown']));
  assertThrows(() => correctionProposal(controlInventory.reportId, ['unknown']));
});
Deno.test('approval cannot include already fixed findings or unreviewed false positives', () => {
  for (const f of controlInventory.findings.filter(f => f.status === 'resolved' || f.potentialFalsePositive).slice(0, 5)) {
    assertThrows(() => correctionProposal(controlInventory.reportId, [f.id]));
  }
});
Deno.test('targeted approval never changes the finding or opens production', () => {
  const f = controlInventory.findings.find(f => f.status === 'open' && !f.potentialFalsePositive);
  assert(f);
  assertEquals(correctionProposal(controlInventory.reportId, [f.id])[0].status, 'open');
  assertEquals(controlInventory.release.blocked, true);
});
Deno.test('unrelated components cannot be approved as a correction package', () => {
  const a = controlInventory.findings.find(f => f.status === 'open' && !f.potentialFalsePositive);
  assert(a);
  const b = controlInventory.findings.find(f => f.status === 'open' && !f.potentialFalsePositive && f.component !== a.component);
  assert(b);
  assertThrows(() => correctionProposal(controlInventory.reportId, [a.id,b.id]));
});
Deno.test('approval identity is stable and bound to report version', async () => {
  assertEquals(await approvalIdentity('v1','item'), await approvalIdentity('v1','item'));
  assert(await approvalIdentity('v1','item') !== await approvalIdentity('v2','item'));
});