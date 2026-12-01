import { requireCallerAccess } from './caller-access.ts';
import { machineAuthorized } from './job-auth.ts';

export type FinancialScope = { machine: boolean; tenantIds: string[]; regions: string[] };
export function financialScope(roles: string[], tenants: { id: string }[]): FinancialScope {
  const allRegions = roles.some(role => ['Super Admin', 'Admin', 'Buchhaltung Admin', 'Finance'].includes(role));
  return { machine: false, tenantIds: tenants.map(tenant => tenant.id), regions: allRegions ? ['EU', 'CH']
    : [...(roles.includes('Buchhaltung EU') ? ['EU'] : []), ...(roles.includes('Buchhaltung CH') ? ['CH'] : [])] };
}

export async function requireFinancialJobScope(req: Request, cors: Record<string, string>, roles = ['Super Admin', 'Admin', 'Buchhaltung Admin', 'Buchhaltung EU', 'Buchhaltung CH']) {
  if (req.method !== 'POST') return { response: new Response('Method not allowed', { status: 405, headers: cors }) };
  if (machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) {
    return { scope: { machine: true, tenantIds: [], regions: [] } as FinancialScope };
  }
  const access = await requireCallerAccess(req, cors, roles);
  if ('response' in access) return access;
  return { scope: financialScope(access.roles, access.tenants) };
}

/** Apply both predicates before a privileged read, never after a global limit. */
export function scopedFinancialRead(query: any, scope: FinancialScope, regionField = 'accounting_region'): any {
  if (scope.machine) return query;
  query = query.in('tenant_id', scope.tenantIds);
  if (regionField === 'currency') {
    if (scope.regions.length === 1) return scope.regions[0] === 'CH' ? query.eq('currency', 'CHF') : query.neq('currency', 'CHF');
    if (!scope.regions.length) return query.in('currency', []);
    return query;
  }
  return query.in(regionField, scope.regions);
}