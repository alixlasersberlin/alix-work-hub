import { useMemo } from 'react';
import { useTenant } from '@/contexts/TenantContext';
import { resolveTenantScope, type TenantScope } from '@/lib/finance/tenantScope';

/** Belegter Gesellschafts-Umfang aus der bestehenden Mandantenauswahl (siehe lib/finance/tenantScope). */
export function useTenantScope(): TenantScope {
  const { current, allowedTenants, tenants, loading } = useTenant();
  return useMemo(() => {
    let storedCode: string | null = null;
    try { storedCode = localStorage.getItem('alixwork.currentTenantCode'); } catch { /* ohne Speicher gilt die aktuelle Auswahl */ }
    return resolveTenantScope({ loading, current, allowedTenants, tenantCount: tenants.length, storedCode });
  }, [loading, current, allowedTenants, tenants.length]);
}
