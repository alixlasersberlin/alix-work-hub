import { assertEquals } from 'jsr:@std/assert@1';
import { evaluateConnectionTest as e } from './ph-connection-test.ts';
Deno.test('405 alone is reachable, never authenticated', () => {
  const r = e({ status: 405 }, { status: 401 }, { status: 400 }, false);
  assertEquals([r.reachable, r.auth_required, r.signature, r.result], [true, true, 'unsupported', 'auth_required']);
});
Deno.test('unsigned accepted is a security failure', () => assertEquals(e({ status: 405 }, { status: 202 }, { status: 202 }, true).result, 'error'));
Deno.test('wrong key', () => assertEquals(e({ status: 405 }, { status: 401 }, { status: 401 }, false).signature, 'rejected'));
Deno.test('signature without receipt', () => assertEquals(e({ status: 405 }, { status: 401 }, { status: 202 }, false).result, 'signature_ok'));
Deno.test('full acceptance', () => assertEquals(e({ status: 405 }, { status: 401 }, { status: 202 }, true).result, 'accepted'));
Deno.test('unreachable', () => assertEquals(e({ status: null }, { status: null }, { status: null }, false).result, 'error'));

import { evaluateReplay, evaluateReceiverEmergency } from './ph-connection-test.ts';
Deno.test('replay: explicit duplicate with same id and one receipt passes', () => {
  if (!evaluateReplay(200, { duplicate: true, event_id: 'a' }, 'a', 1)) throw new Error('should pass');
});
Deno.test('replay: plain 202 acceptance fails', () => {
  if (evaluateReplay(202, { accepted: true }, 'a', 1)) throw new Error('should fail');
});
Deno.test('replay: second receipt fails even with duplicate flag', () => {
  if (evaluateReplay(200, { duplicate: true, event_id: 'a' }, 'a', 2)) throw new Error('should fail');
});
Deno.test('replay: other event id fails', () => {
  if (evaluateReplay(200, { duplicate: true, event_id: 'b' }, 'a', 1)) throw new Error('should fail');
});
Deno.test('emergency: active and blocked matching server passes', () => {
  if (!evaluateReceiverEmergency({ emergency_stop: { active: true, apply_blocked: true } }, true)) throw new Error('should pass');
});
Deno.test('emergency: active but not blocked fails', () => {
  if (evaluateReceiverEmergency({ emergency_stop: { active: true, apply_blocked: false } }, true)) throw new Error('should fail');
});
Deno.test('emergency: missing or mismatching state fails', () => {
  if (evaluateReceiverEmergency({}, true) || evaluateReceiverEmergency({ emergency_stop: { active: false, apply_blocked: false } }, true)) throw new Error('should fail');
});
