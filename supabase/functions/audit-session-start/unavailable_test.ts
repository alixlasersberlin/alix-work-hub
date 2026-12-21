import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { isSchemaCacheUnavailable } from './unavailable.ts';

Deno.test('schema cache initialization failure is retryable', () => {
  assertEquals(isSchemaCacheUnavailable({ code: 'PGRST002' }), true);
  assertEquals(isSchemaCacheUnavailable({ message: 'Could not query the database for the schema cache. Retrying.' }), true);
});

Deno.test('uncertain writes and permission failures must not be classified as schema outages', () => {
  for (const error of [null, { code: '42501' }, { message: 'fetch failed' }, { code: '23505' }, { message: 'timeout' }]) {
    assertEquals(isSchemaCacheUnavailable(error), false);
  }
});