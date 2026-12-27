import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { loCall, loadInboundQueue, loadOptouts } from '@/lib/last-offer/api';
import { CHANNEL_LABEL, type Channel } from '@/lib/last-offer/rules';
import type { LoOffer } from '@/lib/last-offer/view';

/** Antworten, die keinem Sonderangebot eindeutig zugeordnet werden konnten, sowie Abmeldungen je Kanal. */
export function InboundQueue({ test, los, onChanged }: { test: boolean; los: LoOffer[]; onChanged: () => void }) {
  const queue = useQuery({ queryKey: ['lo-inbound', test], queryFn: () => loadInboundQueue(test) });
  const optouts = useQuery({ queryKey: ['lo-optouts', test], queryFn: () => loadOptouts(test) });
  const [pick, setPick] = useState<Record<string, string>>({});
  const handle = async (id: string, offer: string | null) => {
    try { await loCall('inbound_handle', { inbound_id: id, offer_id: offer }); toast.success(offer ? 'Antwort zugeordnet – Wiedervorlage beendet.' : 'Als nicht zugehörig markiert.'); queue.refetch(); onChanged(); } catch (e: any) { toast.error(e.message); }
  };
  const revoke = async (id: string) => {
    const reason = window.prompt('Grund für die Aufhebung der Abmeldung (z. B. neue ausdrückliche Einwilligung mit Datum):');
    if (!reason) return;
    try { await loCall('optout_revoke', { id, reason }); toast.success('Abmeldung aufgehoben.'); optouts.refetch(); } catch (e: any) { toast.error(e.message); }
  };
  const open = los.filter((l) => !l.closed_at);
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section aria-label="Antworten zur manuellen Zuordnung" className="rounded-lg border border-border p-3 text-sm">
        <p className="mb-2 font-medium">Antworten zur manuellen Zuordnung{queue.data?.length ? ` (${queue.data.length})` : ''}</p>
        {queue.isError && <p className="text-xs text-destructive">Warteschlange konnte nicht geladen werden.</p>}
        {queue.data?.length === 0 && <p className="text-xs text-muted-foreground">Keine offenen Antworten. Eindeutig zugeordnete Antworten beenden die Wiedervorlage automatisch.</p>}
        <ul className="space-y-2">
          {(queue.data ?? []).map((q) => {
            const cands = (q.candidates?.length ? open.filter((l) => q.candidates.includes(l.id)) : open);
            return (
              <li key={q.id} className="space-y-1 rounded-md border border-border/60 p-2 text-xs">
                <div className="[overflow-wrap:anywhere]"><span className="font-medium">{CHANNEL_LABEL[q.channel as Channel]}</span> · {q.from_contact} · {new Date(q.received_at).toLocaleString('de-DE')}{q.is_optout ? ' · Abmeldung' : ''}</div>
                {q.preview && <div className="text-muted-foreground [overflow-wrap:anywhere]">„{q.preview}“</div>}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Select value={pick[q.id] ?? ''} onValueChange={(v) => setPick({ ...pick, [q.id]: v })}>
                    <SelectTrigger className="h-8 w-56" aria-label="Sonderangebot wählen"><SelectValue placeholder="Sonderangebot wählen" /></SelectTrigger>
                    <SelectContent>{cands.map((l) => <SelectItem key={l.id} value={l.id}>{l.lo_number} · {l.customer_name}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button size="sm" className="h-8" disabled={!pick[q.id]} onClick={() => handle(q.id, pick[q.id])}>Zuordnen</Button>
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => handle(q.id, null)}>Gehört nicht dazu</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-label="Abmeldungen" className="rounded-lg border border-border p-3 text-sm">
        <p className="mb-2 font-medium">Abmeldungen je Kanal{optouts.data?.length ? ` (${optouts.data.length})` : ''}</p>
        {optouts.data?.length === 0 && <p className="text-xs text-muted-foreground">Keine Abmeldungen. STOP-Antworten, der Abmeldelink und Meldungen der Anbieter sperren den jeweiligen Kanal sofort.</p>}
        <ul className="space-y-1 text-xs">
          {(optouts.data ?? []).map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-1.5"><span className="[overflow-wrap:anywhere]">{CHANNEL_LABEL[o.channel as Channel]} · {o.contact} · {{ reply: 'STOP-Antwort', link: 'Abmeldelink', admin: 'von Hand', provider: 'Anbieter' }[o.source as string] ?? o.source} · {new Date(o.created_at).toLocaleDateString('de-DE')}</span>
              <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => revoke(o.id)}>Aufheben</Button></li>
          ))}
        </ul>
      </section>
    </div>
  );
}
