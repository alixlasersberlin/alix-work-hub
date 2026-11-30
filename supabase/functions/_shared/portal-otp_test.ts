import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { issueCodeChallenge, verifyCodeChallenge } from './portal-otp.ts';

const S = 'test-secret';
Deno.test('code challenge accepts only the sent code for the same order', async () => {
  const c = await issueCodeChallenge('order-a', '123456', 600, S);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '123456', S), true);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '123457', S), false);
  assertEquals(await verifyCodeChallenge(c, 'order-b', '123456', S), false);
});
Deno.test('code challenge expires after ten minutes and rejects forgery', async () => {
  const c = await issueCodeChallenge('order-a', '123456', 600, S, 0);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '123456', S, 599_000), true);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '123456', S, 601_000), false);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '123456', 'other-secret', 0), false);
  assertEquals(await verifyCodeChallenge('9999999999.' + '0'.repeat(64), 'order-a', '123456', S), false);
  assertEquals(await verifyCodeChallenge(c, 'order-a', '12345', S, 0), false);
});
