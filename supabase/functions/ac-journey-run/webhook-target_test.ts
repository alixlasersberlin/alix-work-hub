import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { webhookTargetAllowed } from './webhook-target.ts';
Deno.test('journey contact data only goes to separately approved destinations', () => {
  assertEquals(webhookTargetAllowed('https://approved.example/receive',''),false);
  assertEquals(webhookTargetAllowed('https://approved.example/receive','https://approved.example/receive'),true);
  assertEquals(webhookTargetAllowed('https://attacker.example/receive','https://approved.example/receive'),false);
  assertEquals(webhookTargetAllowed('https://approved.example/other','https://approved.example/receive'),false);
});
