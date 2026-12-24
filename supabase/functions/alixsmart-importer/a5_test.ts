import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { importUserRoles, handleImporter } from './index.ts';

function context(allowed: boolean) {
  const writes: any[] = [];
  const admin: any = { from: (table: string) => {
    const result = { data: table === 'roles' ? [{ id: 'super', name: 'Super Admin' }, { id: 'order', name: 'Order' }, { id: 'admin', name: 'Admin' }] : table === 'user_profiles' ? { id: 'synthetic-target' } : null, error: null };
    const chain: any = { select: () => chain, eq: () => chain, ilike: () => chain, maybeSingle: async () => result,
      then: (resolve: any) => Promise.resolve(result).then(resolve), upsert: async (row: any) => { writes.push({ table, row }); return { error: null }; } };
    return chain;
  } };
  return { ctx: { admin, userId: 'synthetic-caller', batchId: 'synthetic-batch', schemaCache: new Map<string, string[]>(), authorizeSuperAdmin: async () => allowed }, writes };
}

for (const role of ['superadmin', 'super_admin', ' SUPER_ADMIN ']) {
  Deno.test(`A5 Admin cannot import ${role}, live or dry run`, async () => {
    for (const dry of [false, true]) {
      const { ctx, writes } = context(false);
      assertEquals(await importUserRoles(ctx, [{ id: 'synthetic', role, email: 'person@example.invalid' }], dry), { s: 0, f: 1 });
      assertEquals(writes.filter(w => w.table === 'user_roles'), []);
      assertEquals(writes[0].row.migration_status, 'blocked');
    }
  });
}
Deno.test('A5 Super Admin can import protected role, dry run does not assign', async () => {
  for (const dry of [false, true]) {
    const { ctx, writes } = context(true);
    assertEquals(await importUserRoles(ctx, [{ id: 'synthetic', role: 'superadmin', email: 'person@example.invalid' }], dry), { s: 1, f: 0 });
    assertEquals(writes.filter(w => w.table === 'user_roles').length, dry ? 0 : 1);
  }
});
Deno.test('A5 mixed import preserves Admin and staff assignments without protected writes', async () => {
  const { ctx, writes } = context(false);
  const rows = ['staff', 'superadmin', 'admin'].map((role, id) => ({ id, role, email: 'person@example.invalid' }));
  assertEquals(await importUserRoles(ctx, rows, false), { s: 2, f: 1 });
  assertEquals(writes.filter(w => w.table === 'user_roles').map(w => w.row.role_id), ['order', 'admin']);
});
Deno.test('A5 importer unauthenticated request stops before external access', async () => {
  assertEquals((await handleImporter(new Request('https://example.invalid', { method: 'POST' }))).status, 401);
});