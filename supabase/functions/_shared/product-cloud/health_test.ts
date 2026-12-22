import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { CLOUD_CHANNELS, CLOUD_LOCALES } from './fields.ts';
import { healthStatus, MAX_HEALTH_AGE_MS, runHealth } from './health.ts';
import { shadowStore } from './r2.ts';
const now = '2026-12-22T02:00:00Z', ms = Date.parse(now);
const encode = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
const report = () => ({ status: 'done', targets: CLOUD_CHANNELS.flatMap((channel) => CLOUD_LOCALES.map((locale) => ({ channel, locale, status: 'unchanged' }))) });

Deno.test('Alarm bei abgelehntem, fehlgeschlagenem, unvollständigem oder ausstehendem Lauf', () => {
  assertEquals(runHealth(report(), now).healthy, true);
  for (const status of ['rejected', 'failed', 'would_write']) {
    const r = report(); r.targets[0].status = status;
    assertEquals(healthStatus(encode(runHealth(r, now)), ms), 503);
  }
  const incomplete = report(); incomplete.targets.pop();
  assertEquals(runHealth(incomplete, now).healthy, false);
  const duplicate = report(); duplicate.targets[0] = duplicate.targets[1];
  assertEquals(runHealth(duplicate, now).healthy, false);
  assertEquals(runHealth({ status: 'media_pending' }, now).healthy, false);
  assertEquals(runHealth({}, now).healthy, false);
});
Deno.test('Zwölf Minuten ohne bestätigten Lauf lösen Alarm aus, fehlende/ungültige Nachweise ebenfalls', () => {
  const raw = encode(runHealth(report(), now));
  assertEquals(healthStatus(raw, ms + MAX_HEALTH_AGE_MS), 200);
  assertEquals(healthStatus(raw, ms + MAX_HEALTH_AGE_MS + 1), 503);
  assertEquals(healthStatus(raw, ms - 1), 503);
  assertEquals(healthStatus(null, ms), 503);
  assertEquals(healthStatus(new Uint8Array([1]), ms), 503);
  assertEquals(healthStatus(encode({ healthy: true, checked_at: 'bad' }), ms), 503);
});
Deno.test('Festgehaltene Vorversion ist gesund; Nachweis enthält keine Geschäftsdaten', () => {
  const r = report(); r.targets[0].status = 'pinned';
  assertEquals(runHealth(r, now), { version: 1, checked_at: now, healthy: true });
});
Deno.test('Betriebsnachweis schreibt ausschließlich shadow/health.json und niemals Produktstände', async () => {
  const keys: string[] = [];
  const store = shadowStore({ accessKeyId: 'test', secretAccessKey: 'test' }, (async (url, init) => {
    keys.push(new URL(String(url)).pathname);
    assertEquals(init?.method, 'PUT');
    return new Response(null, { status: 200 });
  }) as typeof fetch);
  await store.writeHealth(JSON.stringify(runHealth(report(), now)));
  assertEquals(keys, ['/alix-product-cloud/shadow/health.json']);
});