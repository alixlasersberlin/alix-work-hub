import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import ReauthDialog from '@/components/ReauthDialog';
import { CommerceCockpit } from '@/components/producthub/CommerceCockpit';
import { loadCommerceData } from '@/lib/producthub/commerceRead';
import { readSessionAal, submitCommerceDecision, type CommerceAction } from '@/lib/producthub/commerceDecision';
import type { CommerceRow } from '@/lib/producthub/commerceReadiness';

const load = () => loadCommerceData(supabase as any);
const decide = (row: CommerceRow, action: CommerceAction, confirm: boolean) => submitCommerceDecision(supabase as any, row, action, confirm);
const getAal = () => readSessionAal(supabase as any);

/** ALIX Commerce: Freigabeprüfung mit Einzelentscheidung je Produkt, nur für Super Admin (Route zusätzlich geschützt, Server prüft endgültig). */
export default function ProductHubCommerce() {
  const { roles } = useAuth();
  if (!(roles ?? []).includes('Super Admin')) return <p className="p-6 text-sm text-muted-foreground">Diese Ansicht ist dem Super Admin vorbehalten.</p>;
  return <CommerceCockpit load={load} decide={decide} getAal={getAal} MfaDialog={ReauthDialog} />;
}
