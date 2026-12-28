import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { assertInvoiceReviewAllowed, claimDunning, finishDunning, sendExplicitlyRejected } from './dunning-claim.ts';

const input = { scope: 'return_debit', record: 'r1', level: 2, channel: 'email' as const, automatic: true, invoiceIds: ['a', '', null, 'a'], invoiceNumbers: [' INV-1 ', undefined] };
const client = (data: unknown, error: unknown = null, seen: Record<string, unknown>[] = []) => ({ rpc: async (_n: string, a: Record<string, unknown>) => { seen.push(a); return { data, error }; } });

Deno.test('accepted claim returns the stable send key and passes cleaned invoice references', async () => {
  const seen: Record<string, unknown>[] = [];
  const r = await claimDunning(client({ claimed: true, claim_id: 'c1', idempotency_key: 'dunning-c1' }, null, seen), input);
  assertEquals(r, { claimed: true, id: 'c1', idempotencyKey: 'dunning-c1' });
  assertEquals([seen[0].p_level, seen[0].p_invoice_ids, seen[0].p_invoice_numbers, seen[0].p_automatic], ['2', ['a'], ['INV-1'], true]);
});
Deno.test('recent reminder and open bank review refuse the send with distinct answers', async () => {
  const recent = await claimDunning(client({ claimed: false, reason: 'recent' }), input);
  const held = await claimDunning(client({ claimed: false, reason: 'review_hold' }), input);
  assertEquals([recent.claimed, 'status' in recent && recent.status, held.claimed, 'status' in held && held.status], [false, 409, false, 423]);
});
Deno.test('database error, thrown call, empty answer and incomplete claim fail closed', async () => {
  for (const c of [client(null, 'down'), client(null), client({ claimed: true }), client('yes'), { rpc: () => { throw new Error('x'); } }]) {
    const r = await claimDunning(c as never, input);
    assertEquals([r.claimed, 'status' in r && r.status], [false, 503]);
  }
});
Deno.test('closing a claim reports only a confirmed close', async () => {
  assertEquals(await finishDunning(client(true), 'c1', 'sent'), true);
  assertEquals(await finishDunning(client(false), 'c1', 'sent'), false);
  assertEquals(await finishDunning(client(true, 'down'), 'c1', 'failed'), false);
  assertEquals(await finishDunning({ rpc: () => { throw new Error('x'); } } as never, 'c1', 'failed'), false);
});
Deno.test('only explicit refusals free a reminder; uncertain answers keep it reserved', () => {
  assertEquals([400, 403, 422, 423, 429].map(sendExplicitlyRejected), [true, true, true, true, true]);
  assertEquals([200, 408, 409, 500, 502, 504, undefined, 'x'].map(sendExplicitlyRejected), [false, false, false, false, false, false, false, false]);
});
Deno.test('open bank review blocks; unknown state blocks too', async () => {
  assertEquals((await assertInvoiceReviewAllowed(client(false), ['a'])).allowed, true);
  assertEquals(await assertInvoiceReviewAllowed(client(true), ['a']), { allowed: false, status: 423, message: 'Rechnung ist wegen offener Bank-Einzelprüfung gesperrt; keine Mahnung' });
  assertEquals((await assertInvoiceReviewAllowed(client(null), ['a'])).allowed, false);
  assertEquals((await assertInvoiceReviewAllowed(client(false, 'down'), ['a'])).allowed, false);
});
Deno.test('invoice dunned through another path within 24 hours refuses the send', async () => {
  const r = await claimDunning(client({ claimed: false, reason: 'other_path' }), input);
  assertEquals([r.claimed, 'status' in r && r.status, 'message' in r && /anderen Mahnweg/.test(r.message)], [false, 409, true]);
});
