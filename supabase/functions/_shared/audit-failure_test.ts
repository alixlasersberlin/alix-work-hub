import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { AUDIT_UNAVAILABLE, auditFailureText } from './audit-failure.ts';

Deno.test('database errors without a message stay readable', () => {
  assertEquals(auditFailureText({ code: 'PGRST002', details: 'schema cache' }), 'PGRST002 · schema cache');
  assertEquals(auditFailureText({ status: 502 }), '{"status":502}');
  assertEquals(auditFailureText(new Error('boom')), 'boom');
  for (const empty of [null, undefined, {}, '']) assertEquals(auditFailureText(empty), 'unknown');
});

Deno.test('a failed audit write is reported as not stored, never as success', () => {
  assertEquals(AUDIT_UNAVAILABLE.ok, false);
  assertEquals(AUDIT_UNAVAILABLE.retryable, true);
});
