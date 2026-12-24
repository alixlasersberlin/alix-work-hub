import { createClient } from 'npm:@supabase/supabase-js@2';
import { activeMessageAccount } from './message-access.ts';
import { tenantForSource } from './parent-tenant.ts';

export type DocumentAccess = { client: any; user: any; roles: string[]; tenants: any[]; unrestricted: boolean };
/** Interactive document boundary. Existing server-only callers opt in explicitly. */
export async function requireDocumentAccess(req: Request, cors: Record<string,string>, required: string[] = [], allowService = false, factory = createClient): Promise<DocumentAccess | { response: Response }> {
  const deny = (status: number) => ({ response: new Response(JSON.stringify({ error: status === 401 ? 'Unauthorized' : 'Forbidden' }), { status, headers: { ...cors, 'Content-Type': 'application/json' } }) });
  const token = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return deny(401);
  const url = Deno.env.get('SUPABASE_URL') ?? '', anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '', key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !anon || !key) return deny(503);
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  if (allowService && token === key) return { client: factory(url, key, options), user: null, roles: [], tenants: [], unrestricted: true };
  if (token === key || token === anon) return deny(401);
  const client = factory(url, anon, { ...options, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: identity, error } = await client.auth.getUser(token);
  if (error || !identity?.user) return deny(401);
  const admin = factory(url, key, options);
  const { data: profile, error: pe } = await admin.from('user_profiles').select('is_active,account_status,invitation_status,password_reset_required').eq('id', identity.user.id).maybeSingle();
  if (pe || !activeMessageAccount(profile)) return deny(403);
  const { data: rows, error: re } = await admin.from('user_roles').select('roles:role_id(name)').eq('user_id', identity.user.id);
  const roles = (rows ?? []).flatMap((r: any) => typeof r.roles?.name === 'string' ? [r.roles.name] : []);
  if (re || !roles.length || (required.length && !required.some(r => roles.includes(r)))) return deny(403);
  const unrestricted = roles.includes('Super Admin');
  const { data: memberships, error: me } = await admin.from('user_tenant_access').select('tenant_id').eq('user_id', identity.user.id);
  if (me || (!unrestricted && !memberships?.length)) return deny(403);
  let tq = admin.from('tenants').select('id,code,zoho_source_system').eq('is_active',true);
  if (!unrestricted) tq = tq.in('id',(memberships ?? []).map((m: any) => m.tenant_id));
  const { data: tenants, error: te } = await tq;
  if (te || (!unrestricted && !tenants?.length)) return deny(403);
  return { client, user: identity.user, roles, tenants: tenants ?? [], unrestricted };
}
export function documentInScope(access: DocumentAccess, tenantId: string | null | undefined): boolean {
  return access.unrestricted || (!!tenantId && access.tenants.some(t => t.id === tenantId));
}
export function scopeDocuments(query: any, access: DocumentAccess): any {
  return access.unrestricted ? query : query.in('tenant_id', access.tenants.map(t => t.id));
}
export function mayManageDocument(access: DocumentAccess, doc: { uploaded_by?: string | null; tenant_id?: string | null }): boolean {
  return documentInScope(access,doc.tenant_id) && (access.roles.some(r => ['Super Admin','Admin','Geschäftsführung','Buchhaltung','Order'].includes(r)) || (!!access.user && doc.uploaded_by === access.user.id));
}
export function validStoredVersion(documentId: string, version: number, file: { storage_bucket?: string; storage_path?: string } | null): file is { storage_bucket: string; storage_path: string; [key: string]: any } {
  if (!file || file.storage_bucket !== 'alixdocs-private' || !Number.isSafeInteger(version) || version < 1) return false;
  const path = file.storage_path ?? '';
  const parts = path.split('/');
  return parts.length === 4 && parts[0] === 'docs' && parts[1] === documentId && parts[2] === `v${version}` && !!parts[3] && !parts.some(p => p === '.' || p === '..') && !/[\\%\x00-\x1f]/.test(path);
}
/** Matching candidates must belong to the document's company, not just a caller's other company. */
export function companyCandidates(query: any, access: DocumentAccess, tenantId: string | null): any {
  const tenant = access.tenants.find(t => t.id === tenantId);
  if (!tenant) return query.eq('source_system','__a1_no_company__');
  return tenant.code === 'DE' ? query.or(`source_system.eq.${tenant.zoho_source_system},source_system.not.like.zoho_*`) : query.eq('source_system',tenant.zoho_source_system);
}
export { tenantForSource };
