import { useQuery } from '@tanstack/react-query';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { automationLabel, loadFinanceAutomation } from '@/lib/buchhaltung/automationStatus';
import type { HubDef } from '@/lib/buchhaltung/hubs';

/** Stand von Bank-Automatik und Finanzsperre. Bankdaten sind nur für Admin und Super Admin lesbar – sonst wird nichts abgefragt. */
export function useFinanceAutomation() {
  const { roles, ready } = useMenuAccess();
  const enabled = ready && roles.some(r => r === 'Admin' || r === 'Super Admin');
  const q = useQuery({ queryKey: ['finance-automation-status'], queryFn: loadFinanceAutomation, staleTime: 60_000, enabled });
  const loading = !ready || (enabled && q.isLoading);
  const status = q.isSuccess ? q.data : null;
  return {
    status, loading,
    /** Untertitel eines Buchhaltungsbereichs mit belegtem Status statt fester Behauptung. */
    subtitle: (hub: Pick<HubDef, 'subtitle' | 'automation'>) => (hub.automation ? `${hub.subtitle} · ${automationLabel(hub.automation, status, loading)}` : hub.subtitle),
  };
}
