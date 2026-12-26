import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { unsubscribeProof, validUnsubscribeProof, marketingUnsubscribeUrl } from './marketing-unsubscribe.ts';
const secret = 'synthetic-only-never-production'.repeat(2);
Deno.test('email-only requests cannot unsubscribe', async () => {
  assertEquals(await validUnsubscribeProof('a@example.invalid', undefined, secret), false);
  assertEquals(await validUnsubscribeProof('a@example.invalid', '0'.repeat(64), secret), false);
});
Deno.test('proof is bound to the recipient and purpose', async () => {
  const proof = await unsubscribeProof('A@example.invalid', secret);
  assertEquals(await validUnsubscribeProof('a@example.invalid', proof, secret), true);
  assertEquals(await validUnsubscribeProof('b@example.invalid', proof, secret), false);
  assertEquals(await validUnsubscribeProof('a@example.invalid', proof, secret + 'x'), false);
});
Deno.test('footer links carry a valid proof but not the key', async () => {
  const u = new URL(await marketingUnsubscribeUrl('a@example.invalid', secret));
  assertEquals(u.toString().includes(secret), false);
  assertEquals(await validUnsubscribeProof(u.searchParams.get('email'), u.searchParams.get('proof'), secret), true);
});
