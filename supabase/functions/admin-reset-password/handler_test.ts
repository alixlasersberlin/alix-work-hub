import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleResetPassword } from './handler.ts';

const id = '11111111-1111-4111-8111-111111111111';
const request = (body: any) => new Request('https://example.invalid', { method: 'POST', body: JSON.stringify(body) });
const valid = { user_id: id, new_password: 'synthetic-test-password', require_reset: true };
function authorized(error: any = null, postError = false) {
  const writes: any[] = [];
  const admin: any = { auth: { admin: { updateUserById: async (...args: any[]) => { writes.push(args); return { error }; } } },
    from: (table: string) => ({ update: (row: any) => ({ eq: async () => { writes.push({ table, row }); return { error: postError }; } }),
      insert: async (row: any) => { writes.push({ table, row }); return { error: postError }; } }) };
  return { authorize: (async () => ({ admin, user: { id: 'synthetic-caller' } })) as any, writes };
}
Deno.test('A5 password rejects Admin and unauthenticated callers before body parsing or writes', async () => {
  for (const status of [401, 403]) {
    const deny: any = async () => ({ response: new Response('denied', { status }) });
    assertEquals((await handleResetPassword(request(valid), deny)).status, status);
  }
});
Deno.test('A5 password active Super Admin succeeds, audit excludes password', async () => {
  const { authorize, writes } = authorized();
  const response = await handleResetPassword(request(valid), authorize);
  assertEquals(await response.json(), { success: true });
  assertEquals(writes[0], [id, { password: valid.new_password }]);
  assertEquals(writes[1].row, { password_reset_required: true });
  assertEquals(writes[2].row.details, { require_reset: true });
  assertEquals(JSON.stringify(writes[2]).includes(valid.new_password), false);
});
Deno.test('A5 password validates identifier, password and reset flag before writes', async () => {
  for (const body of [{ ...valid, user_id: 'invalid' }, { ...valid, new_password: 'short' }, { ...valid, require_reset: 'yes' }, { ...valid, role: 'Super Admin' }]) {
    const { authorize, writes } = authorized();
    assertEquals((await handleResetPassword(request(body), authorize)).status, 400);
    assertEquals(writes, []);
  }
});
Deno.test('A5 password OPTIONS and GET perform no authorization or writes', async () => {
  const never: any = () => { throw new Error('must not authorize'); };
  assertEquals((await handleResetPassword(new Request('https://example.invalid', { method: 'OPTIONS' }), never)).status, 200);
  assertEquals((await handleResetPassword(new Request('https://example.invalid'), never)).status, 405);
});
Deno.test('A5 password provider failure is unsuccessful and never echoed or retried', async () => {
  const { authorize, writes } = authorized({ message: 'provider error synthetic-test-password' });
  const response = await handleResetPassword(request(valid), authorize);
  assertEquals(await response.json(), { error: 'Das Passwort konnte nicht geändert werden.' });
  assertEquals(writes.length, 1);
});
Deno.test('A5 password incomplete post-processing is explicit with one password write', async () => {
  const { authorize, writes } = authorized(null, true);
  const response = await handleResetPassword(request(valid), authorize);
  assertEquals(response.status, 500);
  assertEquals(writes.filter(Array.isArray).length, 1);
});