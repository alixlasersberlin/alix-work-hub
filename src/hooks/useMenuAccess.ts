import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAtOnly } from '@/hooks/useAtOnly';
import type { MenuLimits } from '@/lib/start/areas';

/**
 * Rollen plus persönliche Menü-Einschränkungen (Einzelfreigaben, AT-Sicht) – dieselbe
 * Grundlage wie die Seitenleiste. Solange Freigaben laden oder nicht lesbar sind,
 * ist ready=false und alle Bereiche bleiben gesperrt.
 */
export function useMenuAccess() {
  const { roles, loading, user, profile, impersonatedUserId } = useAuth();
  const atOnly = useAtOnly();
  const uid = impersonatedUserId ?? profile?.id ?? user?.id ?? null;
  const q = useQuery({
    queryKey: ['user-menu-grants', uid],
    enabled: !!uid,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_menu_grants' as any).select('path').eq('user_id', uid!);
      if (error) throw error;
      return ((data as any[]) || []).map(r => r.path as string);
    },
  });
  const limits: MenuLimits = useMemo(
    () => ({ grants: q.data && q.data.length > 0 ? new Set(q.data) : null, atOnly: !!atOnly }),
    [q.data, atOnly],
  );
  return { roles, limits, ready: !loading && !!user && q.isSuccess };
}
