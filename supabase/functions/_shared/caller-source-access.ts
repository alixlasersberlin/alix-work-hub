import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

/** Use the database's source mapping, including internal/manual customers; never infer from request data. */
export async function callerSourceAllowed(
  caller: Pick<SupabaseClient, 'rpc'>,
  tenants: { code: string }[],
  source: string | null | undefined,
): Promise<boolean> {
  if (!source || !tenants.length) return false;
  const { data, error } = await caller.rpc('source_to_tenant_code', { _source: source });
  return !error && typeof data === 'string' && tenants.some(tenant => tenant.code === data);
}
