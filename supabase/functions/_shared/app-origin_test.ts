import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { APPROVED_APP_HOSTS, approvedAppOrigin } from './security-v42-mail.ts';

const fallback = `https://${APPROVED_APP_HOSTS[0]}`;
Deno.test('own hosts are kept, without path or query', () => {
  for (const host of APPROVED_APP_HOSTS) assertEquals(approvedAppOrigin(`https://${host}/x?y=1`, fallback), `https://${host}`);
});
Deno.test('foreign, lookalike and non-https hosts fall back to the fixed address', () => {
  for (const value of ['https://evil.example', `https://${APPROVED_APP_HOSTS[0]}.evil.example`, `http://${APPROVED_APP_HOSTS[0]}`, `https://user:pw@${APPROVED_APP_HOSTS[0]}`, `https://${APPROVED_APP_HOSTS[0]}:8443`, 'javascript:alert(1)', '', null, undefined, 7]) {
    assertEquals(approvedAppOrigin(value, fallback), fallback);
  }
});
