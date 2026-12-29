import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, Server } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { hetznerSummary, type BackupHealth } from '@/lib/backup/hetzner';

export function useBackupHealth(enabled = true) {
  return useQuery({
    queryKey: ['backup-health-hetzner'],
    enabled,
    staleTime: 60_000,
    refetchInterval: (q) => ((q.state.data as BackupHealth | null)?.active ? 30_000 : 5 * 60_000),
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('backup_health');
      if (error) throw error;
      return (data ?? null) as BackupHealth | null;
    },
  });
}

/** Stand der Hetzner-Sicherung: grün nur nach vollständigem Rücklesen innerhalb von 24 Stunden. */
export function HetznerStatusCard() {
  const { data, isLoading, isError } = useBackupHealth();
  if (isLoading) return <div className="rounded-lg border p-4 text-sm text-muted-foreground">Stand der Hetzner-Sicherung wird geladen …</div>;
  const s = hetznerSummary(isError ? null : data);
  const tone = s.tone === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10' : s.tone === 'running' ? 'border-primary/40 bg-primary/10' : 'border-destructive/40 bg-destructive/10';
  const Icon = s.tone === 'ok' ? CheckCircle2 : s.tone === 'running' ? Loader2 : AlertTriangle;
  return (
    <div role="status" data-testid="hetzner-status" className={`flex items-start gap-3 rounded-lg border p-4 text-sm ${tone}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${s.tone === 'ok' ? 'text-emerald-600' : s.tone === 'running' ? 'animate-spin text-primary' : 'text-destructive'}`} />
      <div className="flex-1 space-y-1">
        <div className="flex items-center gap-2 font-medium"><Server className="h-3.5 w-3.5" /> {s.title}</div>
        {s.lines.map((l, i) => <div key={i} className="text-muted-foreground">{l}</div>)}
      </div>
    </div>
  );
}
