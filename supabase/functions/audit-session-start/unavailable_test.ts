import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { isOriginUnreachable, isSchemaCacheUnavailable } from './unavailable.ts';

Deno.test('schema cache initialization failure is retryable', () => {
  assertEquals(isSchemaCacheUnavailable({ code: 'PGRST002' }), true);
  assertEquals(isSchemaCacheUnavailable({ message: 'Could not query the database for the schema cache. Retrying.' }), true);
});

Deno.test('uncertain writes and permission failures must not be classified as schema outages', () => {
  for (const error of [null, { code: '42501' }, { message: 'fetch failed' }, { code: '23505' }, { message: 'timeout' }]) {
    assertEquals(isSchemaCacheUnavailable(error), false);
  }
});

Deno.test('an unreachable database origin is retryable; other failures are not', () => {
  assertEquals(isOriginUnreachable({ title: 'Error 522: Connection timed out', status: 522, error_code: 522 }), true);
  assertEquals(isOriginUnreachable({ status: 521 }), true);
  for (const error of [null, { status: 504 }, { status: 500 }, { code: '42501' }, { message: 'timeout' }]) {
    assertEquals(isOriginUnreachable(error), false);
  }
});
