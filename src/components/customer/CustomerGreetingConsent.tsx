import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneCall } from 'lucide-react';
import { voiceAdmin } from '@/lib/voice-connect/api';
import { formatBerlin } from '@/lib/voice-connect/callbacks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Consent = {
  active: boolean; can_grant: boolean; can_revoke: boolean; salutation: 'herr' | 'frau' | null; first_name: string; last_name: string;
  consent_note: string; granted_at: string | null; revoked_at: string | null; greeting: string | null;
};

/** Freigabe zur Namensansprache am Telefon: je Kunde, standardmäßig aus, nur über die geschützte Voice-Connect-Funktion. */
export default function CustomerGreetingConsent({ customerId }: { customerId: string }) {
  const client = useQueryClient();
  const key = ['voice-greeting-consent', customerId];
  const consent = useQuery({ queryKey: key, queryFn: () => voiceAdmin<Consent>({ action: 'greeting_consent_get', customer_id: customerId }), retry: false });
  const [salutation, setSalutation] = useState('none');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!consent.data) return;
    setSalutation(consent.data.salutation ?? 'none'); setFirst(consent.data.first_name); setLast(consent.data.last_name); setNote(consent.data.active ? consent.data.consent_note : '');
  }, [consent.data]);
  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) => voiceAdmin<Consent>({ ...body, customer_id: customerId }),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  // Ohne internen Zugang zu ALIX LASERS Deutschland gibt es diese Einstellung nicht.
  if (consent.isLoading || consent.isError || !consent.data) return null;
  const d = consent.data;
  const ready = first.trim().length >= 2 && last.trim().length >= 2 && note.trim().length >= 10;
  return <section className="rounded-xl border border-border bg-card p-6 card-glow mt-6" aria-label="Namensansprache am Telefon">
    <h2 className="text-lg font-display font-bold text-foreground flex items-center gap-2 mb-2"><PhoneCall className="w-5 h-5 text-primary" /> Namensansprache am Telefon</h2>
    <p className="text-sm text-muted-foreground mb-4">
      Nur mit dokumentierter Zustimmung dieser Person begrüßt der Sprachassistent sie beim Anruf mit Namen – und nur, wenn die Rufnummer genau diesem einen Kunden zugeordnet ist. Ohne Freigabe bleibt die Begrüßung neutral.
    </p>
    <p className="text-sm font-medium mb-4">
      Status: {d.active ? `Freigegeben seit ${formatBerlin(d.granted_at!)}` : d.revoked_at ? `Widerrufen am ${formatBerlin(d.revoked_at)}` : 'Nicht freigegeben'}
    </p>
    {d.active && d.greeting && <p className="text-sm rounded-lg bg-secondary/30 p-3 mb-4">„{d.greeting}“</p>}
    {d.active && !d.greeting && <p role="alert" className="text-sm text-destructive mb-4">Der hinterlegte Name ist nicht verwendbar; es wird neutral begrüßt.</p>}
    {d.can_grant ? <div className="grid gap-3 sm:grid-cols-3">
      <div><Label htmlFor="greet-salutation">Anrede</Label>
        <Select value={salutation} onValueChange={setSalutation}>
          <SelectTrigger id="greet-salutation"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="none">Ohne Anrede (Vor- und Nachname)</SelectItem><SelectItem value="herr">Herr</SelectItem><SelectItem value="frau">Frau</SelectItem></SelectContent>
        </Select></div>
      <div><Label htmlFor="greet-first">Vorname</Label><Input id="greet-first" value={first} maxLength={40} onChange={(e) => setFirst(e.target.value)} /></div>
      <div><Label htmlFor="greet-last">Nachname</Label><Input id="greet-last" value={last} maxLength={40} onChange={(e) => setLast(e.target.value)} /></div>
      <div className="sm:col-span-3"><Label htmlFor="greet-note">Nachweis der Zustimmung (wann, wie, gegenüber wem)</Label>
        <Textarea id="greet-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Am 23.12.2026 telefonisch gegenüber … zugestimmt" /></div>
    </div> : !d.active && <p className="text-sm text-muted-foreground">Die Freigabe tragen Admin oder Super Admin ein.</p>}
    {change.isError && <p role="alert" className="text-sm text-destructive mt-3">{(change.error as Error).message}</p>}
    <div className="flex flex-wrap gap-2 mt-4">
      {d.can_grant && <Button disabled={!ready || change.isPending} onClick={() => change.mutate({ action: 'greeting_consent_grant', salutation: salutation === 'none' ? null : salutation, first_name: first, last_name: last, consent_note: note })}>
        {d.active ? 'Freigabe aktualisieren' : 'Freigabe speichern'}</Button>}
      {d.can_revoke && <Button variant="outline" disabled={change.isPending} onClick={() => change.mutate({ action: 'greeting_consent_revoke' })}>Freigabe widerrufen</Button>}
    </div>
  </section>;
}
