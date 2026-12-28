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

Deno.test('unresolvable level or receivable refuses the send for clarification', async () => {
  for (const reason of ['level_unclear', 'claim_unclear']) {
    const r = await claimDunning(client({ claimed: false, reason }), input);
    assertEquals([r.claimed, (r as { reason: string }).reason, (r as { status: number }).status, /klären – nichts versendet/.test((r as { message: string }).message)], [false, reason, 409, true]);
  }
});

// Table stub: answers per table; records the filters it was asked for.
const tables = (rows: Record<string, unknown>, fail = false) => ({
  from: (table: string) => {
    const q: Record<string, unknown> = {};
    const api: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'limit']) api[m] = (...a: unknown[]) => { if (m === 'eq') q[String(a[0])] = a[1]; return api; };
    const answer = () => fail ? { data: null, error: 'down' } : { data: typeof rows[table] === 'function' ? (rows[table] as (q: Record<string, unknown>) => unknown)(q) : rows[table], error: null };
    api.maybeSingle = async () => answer();
    api.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok);
    return api;
  },
});
const U1 = '11111111-1111-4111-8111-111111111111', C1 = '22222222-2222-4222-8222-222222222222';

Deno.test('a screen mail counts as reserved only with an open reservation of the same user', async () => {
  const { hasOpenReservation } = await import('./dunning-claim.ts');
  const opLight = tables({ op_light_dunning_log: (q: Record<string, unknown>) => q.sent_by === U1 && q.send_status === 'claimed' ? { id: C1, recipient_email: ' Kunde@Example.invalid ' } : null });
  assertEquals(await hasOpenReservation(opLight, { sendKey: `op-light-dunning-${C1}`, userId: U1, recipient: 'kunde@example.invalid' }), true);
  assertEquals(await hasOpenReservation(opLight, { sendKey: `op-light-dunning-${C1}`, userId: U1, recipient: 'other@example.invalid' }), false);
  assertEquals(await hasOpenReservation(opLight, { sendKey: `op-light-dunning-${C1}`, userId: C1, recipient: 'kunde@example.invalid' }), false);
  assertEquals(await hasOpenReservation(opLight, { sendKey: 'op-light-dunning-x', userId: U1, recipient: 'kunde@example.invalid' }), false);
  assertEquals(await hasOpenReservation(opLight, { sendKey: crypto.randomUUID(), userId: U1, recipient: 'kunde@example.invalid' }), false);
  assertEquals(await hasOpenReservation(opLight, { sendKey: `op-light-dunning-${C1}`, userId: null, recipient: 'kunde@example.invalid' }), false);
  assertEquals(await hasOpenReservation(tables({}, true), { sendKey: `op-light-dunning-${C1}`, userId: U1, recipient: 'kunde@example.invalid' }), false);
});

Deno.test('a forwarded central claim counts only for its user, its invoices and while unfinished', async () => {
  const { hasOpenReservation } = await import('./dunning-claim.ts');
  const audit = (finished: boolean, user: string | null = U1) => tables({ audit_logs: (q: Record<string, unknown>) => q.action === 'dunning_claim'
    ? { id: C1, user_id: user, details: { invoice_tokens: ['INV-1', 'INV-2'] } } : (finished ? [{ id: 'r' }] : []) });
  assertEquals(await hasOpenReservation(audit(false), { claimId: C1, userId: U1, invoiceNumbers: ['inv-1', ' INV-2 '] }), true);
  assertEquals(await hasOpenReservation(audit(false), { claimId: C1, userId: U1, invoiceNumbers: ['INV-1', 'INV-9'] }), false);
  assertEquals(await hasOpenReservation(audit(false), { claimId: C1, userId: U1, invoiceNumbers: [] }), false);
  assertEquals(await hasOpenReservation(audit(true), { claimId: C1, userId: U1, invoiceNumbers: ['INV-1'] }), false);
  assertEquals(await hasOpenReservation(audit(false, C1), { claimId: C1, userId: U1, invoiceNumbers: ['INV-1'] }), false);
  assertEquals(await hasOpenReservation(audit(false, null), { claimId: C1, userId: U1, invoiceNumbers: ['INV-1'] }), false);
  assertEquals(await hasOpenReservation(audit(false), { claimId: 'not-a-uuid', userId: U1, invoiceNumbers: ['INV-1'] }), false);
});
