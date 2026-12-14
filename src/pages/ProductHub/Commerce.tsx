import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import ReauthDialog from '@/components/ReauthDialog';
import { CommerceCockpit } from '@/components/producthub/CommerceCockpit';
import { loadCommerceData } from '@/lib/producthub/commerceRead';
import { liveSwitchDeps } from '@/lib/producthub/commerceSwitchLive';

const load = () => loadCommerceData(supabase as any);

/** ALIX Commerce: Shop-Schalter je Gerät mit Hinweisen, nur für Super Admin (Route zusätzlich geschützt, Server prüft endgültig). */
export default function ProductHubCommerce() {
  const { roles } = useAuth();
  if (!(roles ?? []).includes('Super Admin')) return <p className="p-6 text-sm text-muted-foreground">Diese Ansicht ist dem Super Admin vorbehalten.</p>;
  return <CommerceCockpit load={load} switchDeps={liveSwitchDeps} MfaDialog={ReauthDialog} />;
}
