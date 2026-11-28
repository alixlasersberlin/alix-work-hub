import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { assertPublicUrl, staticUrlProblem } from './outbound-url.ts';

const fake = (map: Record<string, string[]>) => async (h: string, t: 'A' | 'AAAA') => (t === 'A' ? map[h] ?? [] : []);

Deno.test('rejects internal literals and tricks', () => {
  for (const u of ['http://example.com', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://[::1]/',
    'https://[::ffff:10.0.0.1]/', 'https://localhost/', 'https://u:p@example.com/', 'https://example.com:8080/',
    'https://2130706433/', 'https://intranet/', 'https://db.internal/']) {
    assertEquals(staticUrlProblem(u) !== null, true, u);
  }
  assertEquals(staticUrlProblem('https://hooks.zapier.com/x'), null);
});

Deno.test('rejects hosts resolving to private ranges and unresolvable hosts', async () => {
  await assertRejects(() => assertPublicUrl('https://evil.example/', ['https:'], fake({ 'evil.example': ['10.1.2.3'] })));
  await assertRejects(() => assertPublicUrl('https://nx.example/', ['https:'], fake({})));
  const ok = await assertPublicUrl('https://hooks.example/', ['https:'], fake({ 'hooks.example': ['93.184.216.34'] }));
  assertEquals(ok.hostname, 'hooks.example');
});
