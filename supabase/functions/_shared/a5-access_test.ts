import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { requireA5SuperAdmin } from './a5-access.ts';

const active = { is_active: true, account_status: 'active', invitation_status: 'accepted', password_reset_required: false };
const req = (token = 'synthetic-session') => new Request('https://example.invalid', { headers: { authorization: `Bearer ${token}` } });

function factory(profile: any = active, roles = ['Super Admin'], authError = false, readError = false) {
  return (() => ({ auth: { getUser: async () => ({ data: { user: authError ? null : { id: 'synthetic-caller' } }, error: authError }) },
    from: (table: string) => {
      const result = { data: table === 'user_roles' ? roles.map(name => ({ roles: { name } })) : profile, error: readError };
      const chain: any = { select: () => chain, eq: () => chain, maybeSingle: async () => result, then: (resolve: any) => Promise.resolve(result).then(resolve) };
      return chain;
    },
  })) as any;
}

Deno.test('A5 rejects missing authentication without creating clients', async () => {
  const result = await requireA5SuperAdmin(new Request('https://example.invalid'), {}, (() => { throw new Error('must not run'); }) as any);
  assertEquals('response' in result && result.response.status, 401);
});

Deno.test('A5 exact active Super Admin, account failures and role lookup errors', async () => {
  const names = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const previous = names.map(name => Deno.env.get(name));
  try {
    names.forEach((name, i) => Deno.env.set(name, ['https://example.invalid', 'synthetic-anon', 'synthetic-service'][i]));
    for (const roles of [['Admin'], ['Order'], ['superadmin'], []]) {
      const r = await requireA5SuperAdmin(req(), {}, factory(active, roles));
      assertEquals('response' in r && r.response.status, 403);
    }
    for (const profile of [null, { ...active, is_active: false }, { ...active, account_status: 'blocked' }, { ...active, invitation_status: 'pending' }, { ...active, password_reset_required: true }]) {
      const r = await requireA5SuperAdmin(req(), {}, factory(profile));
      assertEquals('response' in r && r.response.status, 403);
    }
    assertEquals('response' in await requireA5SuperAdmin(req(), {}, factory()), false);
    for (const token of ['synthetic-anon', 'synthetic-service']) {
      const r = await requireA5SuperAdmin(req(token), {}, factory());
      assertEquals('response' in r && r.response.status, 401);
    }
    const invalid = await requireA5SuperAdmin(req(), {}, factory(active, ['Super Admin'], true));
    assertEquals('response' in invalid && invalid.response.status, 401);
    const failed = await requireA5SuperAdmin(req(), {}, factory(active, ['Super Admin'], false, true));
    assertEquals('response' in failed && failed.response.status, 403);
  } finally {
    names.forEach((name, i) => previous[i] === undefined ? Deno.env.delete(name) : Deno.env.set(name, previous[i]!));
  }
});