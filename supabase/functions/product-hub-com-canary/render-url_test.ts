import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { fetchRenderPage, validateRenderUrl } from './render-url.ts';

const slug = 'alix-blueice-smart-ki';
const page = `https://www.alix-lasers.com/geraete/${slug}`;

Deno.test('COM diagnostic accepts only the exact device on the fixed COM hosts', () => {
  for (const host of ['alix-lasers.com', 'www.alix-lasers.com']) {
    for (const path of ['geraete', 'produkte', 'products']) {
      assertEquals(validateRenderUrl(`https://${host}/${path}/${slug}`, slug).hostname, host);
    }
  }
  for (const raw of [
    'https://example.com/', 'https://127.0.0.1/', 'https://169.254.169.254/latest',
    'https://www.alix-lasers.com.evil.example/', `http://www.alix-lasers.com/geraete/${slug}`,
    `https://u:p@www.alix-lasers.com/geraete/${slug}`, `https://www.alix-lasers.com:8443/geraete/${slug}`,
    'https://www.alix-lasers.com/api/public/product-hub/update',
    'https://www.alix-lasers.com/geraete/alix-alexion-ai', `${page}?url=https://localhost`, `${page}#fragment`,
  ]) assertThrows(() => validateRenderUrl(raw, slug));
});

Deno.test('invalid initial destination is rejected before any network call', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response(''); };
  await assertRejects(() => fetchRenderPage('https://example.com', slug, 'test', fetcher));
  assertEquals(calls, 0);
});

Deno.test('redirects to arbitrary, internal and different product destinations never get fetched', async () => {
  for (const location of ['https://evil.example/', 'https://127.0.0.1/', '/api/private', '/geraete/other-device']) {
    let calls = 0;
    const fetcher: typeof fetch = async (_input, init) => {
      calls++;
      assertEquals(init?.redirect, 'manual');
      return new Response(null, { status: 302, headers: { location } });
    };
    await assertRejects(() => fetchRenderPage(page, slug, 'test', fetcher));
    assertEquals(calls, 1);
  }
});

Deno.test('same-device COM redirect remains supported', async () => {
  const visited: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    visited.push(String(input));
    return visited.length === 1
      ? new Response(null, { status: 307, headers: { location: page } })
      : new Response('COM device');
  };
  const result = await fetchRenderPage(`https://alix-lasers.com/geraete/${slug}`, slug, 'test', fetcher);
  assertEquals(await result.text(), 'COM device');
  assertEquals(visited.length, 2);
});

Deno.test('redirect loops stop after four requests', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response(null, { status: 302, headers: { location: page } }); };
  await assertRejects(() => fetchRenderPage(page, slug, 'test', fetcher));
  assertEquals(calls, 4);
});