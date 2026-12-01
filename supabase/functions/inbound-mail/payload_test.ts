import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { Webhook } from 'npm:standardwebhooks@1.0.0';
import { inboundMailPayload } from './payload.ts';

const credentials = {
  cronSecret: 'test-private-cron',
  serviceKey: 'test-private-service',
  resendSecret: `whsec_${btoa('test-private-mail-secret')}`,
};
const raw = JSON.stringify({ from: 'customer@example.test', to: 'service@alixwork.de', subject: 'Anfrage', text: 'Nachricht' });
const request = (headers: HeadersInit = {}, method = 'POST') => new Request('https://project.example.test/functions/v1/inbound-mail', { method, headers });

Deno.test('pre-28-November flat mail format accepts existing private service key without staff login', () => {
  assertEquals(inboundMailPayload(request({ authorization: 'Bearer test-private-service' }), raw, credentials), JSON.parse(raw));
  assertEquals(inboundMailPayload(request({ apikey: 'test-private-service' }), raw, credentials), JSON.parse(raw));
});
Deno.test('legacy nested mail format accepts existing private cron credential without staff login', () => {
  const nested = JSON.stringify({ data: JSON.parse(raw) });
  assertEquals(inboundMailPayload(request({ 'x-cron-secret': 'test-private-cron' }), nested, credentials), JSON.parse(nested));
});
Deno.test('unsigned public and employee requests cannot create or change tickets', () => {
  const rejectedHeaders: HeadersInit[] = [{}, { apikey: 'public-anon' }, { authorization: 'Bearer employee-jwt' }, { 'x-cron-secret': 'wrong' }];
  for (const headers of rejectedHeaders) {
    assertThrows(() => inboundMailPayload(request(headers), raw, credentials));
  }
  assertThrows(() => inboundMailPayload(request(), raw, { cronSecret: '', serviceKey: '', resendSecret: '' }));
});
Deno.test('Resend still accepts signed deliveries and rejects body tampering', () => {
  const now = new Date();
  const hook = new Webhook(credentials.resendSecret.slice(6));
  const headers = { 'svix-id': 'mail-123', 'svix-timestamp': String(Math.floor(now.getTime() / 1000)), 'svix-signature': hook.sign('mail-123', now, raw) };
  assertEquals(inboundMailPayload(request(headers), raw, credentials), JSON.parse(raw));
  assertThrows(() => inboundMailPayload(request(headers), raw + ' ', credentials));
});
Deno.test('legacy mode rejects malformed JSON and non-POST requests', () => {
  const headers = { authorization: 'Bearer test-private-service' };
  assertThrows(() => inboundMailPayload(request(headers), '{', credentials));
  assertThrows(() => inboundMailPayload(request(headers, 'GET'), raw, credentials));
});