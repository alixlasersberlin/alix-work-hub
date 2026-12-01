import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { assignedApprovalStep, signatureSendAllowed } from './document-action-guards.ts';

Deno.test('signature bridge requires the existing server-side send permission', async () => {
  const called: string[] = [];
  const client = (data: unknown, error: unknown = null) => ({ rpc: async (name: string) => { called.push(name); return { data, error }; } });
  assertEquals(await signatureSendAllowed(client(true)), true);
  assertEquals(await signatureSendAllowed(client(false)), false);
  assertEquals(await signatureSendAllowed(client(null)), false);
  assertEquals(await signatureSendAllowed(client(true, 'database failure')), false);
  assertEquals(called, ['sig_can_send', 'sig_can_send', 'sig_can_send', 'sig_can_send']);
});
Deno.test('null and other-person approvers cannot approve a document', () => {
  assertEquals(assignedApprovalStep({ status: 'pending', current_approver: null, current_step: 0 }, 'user-a'), false);
  assertEquals(assignedApprovalStep({ status: 'pending', current_approver: 'user-b', current_step: 0 }, 'user-a'), false);
});
Deno.test('only the pending assigned step remains actionable', () => {
  assertEquals(assignedApprovalStep({ status: 'pending', current_approver: 'user-a', current_step: 0 }, 'user-a'), true);
  assertEquals(assignedApprovalStep({ status: 'approved', current_approver: 'user-a', current_step: 0 }, 'user-a'), false);
  assertEquals(assignedApprovalStep({ status: 'pending', current_approver: 'user-a', current_step: -1 }, 'user-a'), false);
});