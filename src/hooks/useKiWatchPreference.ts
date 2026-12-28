import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

/** Separate column updates preserve all other menu preferences. */
export function useKiWatchPreference() {
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['ki-watch-preference', user?.id];
  const query = useQuery({
    queryKey: key,
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_ui_preferences')
        .select('ki_watch_enabled').eq('user_id', user!.id).maybeSingle();
      if (error) throw error;
      return data?.ki_watch_enabled ?? true;
    },
  });
  const mutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (!user?.id) throw new Error('Nicht angemeldet');
      const { data, error } = await supabase.from('user_ui_preferences')
        .upsert({ user_id: user.id, ki_watch_enabled: enabled }, { onConflict: 'user_id' })
        .select('ki_watch_enabled').single();
      if (error) throw error;
      return data.ki_watch_enabled;
    },
    onSuccess: (enabled) => client.setQueryData(key, enabled),
    onError: () => toast.error('KI-WATCH-Auswahl konnte nicht gespeichert werden. Bitte erneut versuchen.'),
  });
  return {
    enabled: !!user?.id && query.data === true && !query.isError,
    ready: !!user?.id && query.isSuccess,
    saving: mutation.isPending,
    setEnabled: mutation.mutate,
  };
}