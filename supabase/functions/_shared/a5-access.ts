import { createClient } from 'npm:@supabase/supabase-js@2';
import { activeMessageAccount } from './message-access.ts';

/** Interactive, exact assigned Super Admin only; no inherited or token roles. */
export async function requireA5SuperAdmin(req: Request, cors: Record<string, string>, factory = createClient) {
  const deny = (status: number) => ({ response: new Response(JSON.stringify({ error: status === 401 ? 'Unauthorized' : 'Forbidden: Super Admin only' }), {
    status, headers: { ...cors, 'Content-Type': 'application/json' },
  }) });
  const token = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return deny(401);
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anon || !key) return deny(503);
  if (token === anon || token === key) return deny(401);
  const caller = factory(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await caller.auth.getUser(token);
  if (error || !data.user) return deny(401);
  const admin = factory(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from('user_profiles')
    .select('is_active,account_status,invitation_status,password_reset_required').eq('id', data.user.id).maybeSingle();
  if (profileError || !activeMessageAccount(profile)) return deny(403);
  const { data: rows, error: roleError } = await admin.from('user_roles').select('roles:role_id(name)').eq('user_id', data.user.id);
  if (roleError || !(rows ?? []).some((row: any) => row.roles?.name === 'Super Admin')) return deny(403);
  return { admin, user: data.user };
}