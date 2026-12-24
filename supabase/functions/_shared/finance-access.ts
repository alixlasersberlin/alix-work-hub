import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireDocumentAccess, type DocumentAccess } from './document-access.ts';
import { machineAuthorized } from './job-auth.ts';
import { tenantForSource } from './parent-tenant.ts';
export type FinanceAccess = DocumentAccess & { machine?: boolean };
export function financeRegions(roles: string[]): string[] {
  if (roles.some(r => ['Super Admin','Admin','Buchhaltung Admin'].includes(r))) return ['EU','CH'];
  return [roles.some(r => ['Finance','Buchhaltung EU'].includes(r)) ? 'EU' : '', roles.includes('Buchhaltung CH') ? 'CH' : ''].filter(Boolean);
}
export function financeInScope(a: FinanceAccess, tenantId: string | null, region: string | null): boolean {
  return a.unrestricted || (!!tenantId && a.tenants.some(t => t.id === tenantId) && !!region && financeRegions(a.roles).includes(region));
}
export async function requireFinanceAccess(req: Request, cors: Record<string,string>, roles: string[], jobs = false, factory = createClient): Promise<FinanceAccess | { response: Response }> {
  if (req.method !== 'POST') return { response: new Response('Method not allowed',{status:405,headers:cors}) };
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (jobs && (machineAuthorized(req,Deno.env.get('CRON_SECRET') ?? '',key) || machineAuthorized(req,Deno.env.get('COLLECT_CRON_SECRET') ?? '',key))) {
    const client = factory(Deno.env.get('SUPABASE_URL')!,key,{auth:{persistSession:false}});
    const {data:tenants,error} = await client.from('tenants').select('id,code,zoho_source_system').eq('is_active',true);
    if (error) return {response:new Response('Unavailable',{status:503,headers:cors})};
    return {client,user:null,roles:[],tenants:tenants ?? [],unrestricted:true,machine:true};
  }
  const a = await requireDocumentAccess(req,cors,roles,false,factory);
  if ('response' in a) return a;
  const regions = financeRegions(a.roles);
  if (!regions.length) return {response:new Response('Forbidden',{status:403,headers:cors})};
  return {...a,tenants:a.tenants.filter(t => a.unrestricted || regions.includes(t.code === 'CH' ? 'CH' : 'EU'))};
}
export async function recordCompany(a: FinanceAccess, row: { order_id?: string | null; customer_id?: string | null }): Promise<string | null> {
  const table = row.order_id ? 'orders' : 'customers', id = row.order_id || row.customer_id;
  if (!id) return null;
  const {data,error} = await a.client.from(table).select('source_system').eq('id',id).maybeSingle();
  return error || !data ? null : tenantForSource(a.tenants,data.source_system)?.id ?? null;
}
export function sameFinanceCompany(left: {tenant_id?: string | null; currency?: string | null}, right: {tenant_id?: string | null; currency?: string | null}): boolean {
  return !!left.tenant_id && left.tenant_id === right.tenant_id && !!left.currency && left.currency === right.currency;
}

export const isNegativeReclaim = (entry: {commission_amount?: unknown; parent_entry_id?: unknown}) => Number(entry.commission_amount) < 0 && typeof entry.parent_entry_id === "string" && !!entry.parent_entry_id;
