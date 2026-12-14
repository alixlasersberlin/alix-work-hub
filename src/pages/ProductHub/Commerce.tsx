import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { CommerceCockpit } from '@/components/producthub/CommerceCockpit';
import { loadCommerceData } from '@/lib/producthub/commerceRead';

const load = () => loadCommerceData(supabase as any);

/** ALIX Commerce: lesende Freigabeprüfung, nur für Super Admin (Route zusätzlich geschützt). */
export default function ProductHubCommerce() {
  const { roles } = useAuth();
  if (!(roles ?? []).includes('Super Admin')) return <p className="p-6 text-sm text-muted-foreground">Diese Ansicht ist dem Super Admin vorbehalten.</p>;
  return <CommerceCockpit load={load} />;
}
