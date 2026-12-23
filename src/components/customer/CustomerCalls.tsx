import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Phone, ChevronRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { voiceAdmin } from '@/lib/voice-connect/api';
import { formatBerlin, conversationUrl, STATUS_LABEL, DEPARTMENTS } from '@/lib/voice-connect/callbacks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export default function CustomerCalls({ customerId, search = '', onCount }: { customerId: string; search?: string; onCount?: (count: number) => void }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [concern, setConcern] = useState('');
  const [result, setResult] = useState('');
  const [phone, setPhone] = useState('');
  const key = ['customer-call-notes', customerId];
  const permission = useQuery({ queryKey: ['can-create-internal-note', user?.id], queryFn: async () => {
    const r = await supabase.rpc('can_create_internal_note'); if (r.error) throw r.error; return r.data;
  }, enabled: !!user });
  const notes = useQuery({ queryKey: key, queryFn: async () => {
    const rows: any[] = [];
    for (let offset = 0; ; offset += 200) {
      const r = await supabase.from('customer_notes').select('id,note,metadata,created_at,author_id').eq('customer_id', customerId)
        .contains('metadata', { kind: 'phone_call' }).order('created_at', { ascending: false }).order('id').range(offset, offset + 199);
      if (r.error) throw r.error; rows.push(...r.data); if (r.data.length < 200) break;
    }
    return rows;
  } });
  const voice = useQuery({ queryKey: ['customer-voice-calls', customerId], queryFn: async () => {
    const access = await voiceAdmin<{ allowed: boolean }>({ action: 'callback_access' });
    if (!access.allowed) return { callbacks: [], events: [], unavailable: true };
    return voiceAdmin<{ callbacks: any[]; events: any[]; unavailable?: boolean }>({ action: 'customer_calls', customer_id: customerId });
  }, refetchInterval: 60000, retry: false });
  const save = useMutation({ mutationFn: async () => {
    if (!user || !permission.data || !concern.trim()) throw new Error('not_allowed');
    const r = await supabase.from('customer_notes').insert({ customer_id: customerId, author_id: user.id,
      note: concern.trim(), is_internal: true, metadata: { kind: 'phone_call', phone: phone.trim(), result: result.trim(), called_at: new Date().toISOString() } });
    if (r.error) throw r.error;
  }, onSuccess: () => { setConcern(''); setResult(''); setPhone(''); client.invalidateQueries({ queryKey: key }); } });
  const q = search.trim().toLowerCase();
  const total = (notes.data?.length ?? 0) + (voice.data?.callbacks.length ?? 0);
  useEffect(() => { onCount?.(total); return () => onCount?.(0); }, [total, onCount]);
  const manual = (notes.data ?? []).filter((n) => [n.note, n.metadata?.phone, n.metadata?.result].join(' ').toLowerCase().includes(q));
  const callbacks = (voice.data?.callbacks ?? []).filter((r) => [r.concern, r.phone_e164, DEPARTMENTS[r.department], STATUS_LABEL[r.status]].join(' ').toLowerCase().includes(q));
  return <section className="rounded-xl border border-border bg-card overflow-hidden">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full flex items-center gap-3 px-4 py-4 text-left hover:bg-secondary/30">
      <ChevronRight className={`w-4 h-4 ${open ? 'rotate-90' : ''}`} /><Phone className="w-4 h-4" /><span className="text-base font-semibold">Anrufe</span>
      <span className="ml-auto text-xs">{notes.isLoading || voice.isLoading ? '…' : manual.length + callbacks.length}</span>
    </button>
    {open && <div className="border-t border-border p-4 space-y-4">
      <p className="text-xs text-muted-foreground">Voice Connect zeigt nur bestätigte Kundenzuordnungen Ihrer zugänglichen Abteilungen. Ein Telefontreffer ist keine Identitätsprüfung.</p>
      {voice.isError && <p role="alert">Voice-Connect-Anrufe konnten nicht geladen werden.</p>}
      {voice.data?.unavailable && <p className="text-sm text-muted-foreground">Keine freigegebene Rückruf-Abteilung: Voice-Connect-Anrufe sind für Sie nicht zugänglich.</p>}
      {notes.isError && <p role="alert">Telefonnotizen konnten nicht geladen werden.</p>}
      {(notes.isLoading || voice.isLoading) && <p>Anrufe werden geladen…</p>}
      {!notes.isLoading && !voice.isLoading && !notes.isError && !voice.isError && !manual.length && !callbacks.length && <p className="text-sm text-muted-foreground">Keine zugänglichen Anrufe vorhanden.</p>}
      {callbacks.map((r) => { const event = voice.data?.events.find((e) => e.conversation_id === r.conversation_id); const url = conversationUrl({ conversation_id: r.conversation_id, is_test: false }); return <article key={r.id} className="border border-border rounded-lg p-3 space-y-2">
        <div className="text-sm font-medium">Voice Connect · {DEPARTMENTS[r.department]} · {STATUS_LABEL[r.status]}</div>
        <div className="text-xs text-muted-foreground">{formatBerlin(r.created_at)} Uhr{event?.duration_seconds != null ? ` · ${event.duration_seconds} Sekunden` : ''}</div>
        <p className="whitespace-pre-wrap text-sm">{r.concern || 'Kein Anliegen hinterlegt'}</p>
        <div className="flex flex-wrap gap-4 text-sm"><a href={`tel:${r.phone_e164}`} className="text-primary">{r.phone_e164}</a><Link className="text-primary" to={`/operation/rueckrufzentrale?id=${r.id}`}>Rückruf öffnen</Link>{url && <a className="text-primary" href={url} target="_blank" rel="noopener noreferrer">Bei ElevenLabs öffnen</a>}</div>
      </article>; })}
      {manual.map((n) => <article key={n.id} className="border border-border rounded-lg p-3 space-y-2"><div className="font-medium text-sm">Telefonnotiz · {formatBerlin(n.metadata?.called_at || n.created_at)} Uhr</div><p className="whitespace-pre-wrap text-sm">{n.note}</p>{n.metadata?.phone && <p className="text-sm">Rufnummer: {n.metadata.phone}</p>}{n.metadata?.result && <p className="text-sm whitespace-pre-wrap">Ergebnis: {n.metadata.result}</p>}</article>)}
      {permission.data && <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="border-t border-border pt-4 space-y-3">
        <h3 className="font-semibold">Telefonnotiz erfassen</h3><p className="text-xs text-muted-foreground">Speichert eine interne Notiz mit aktuellem Zeitpunkt und Ihrem Benutzer als Autor. Löst keinen Anruf aus.</p>
        <Label htmlFor="call-phone">Rufnummer (optional)</Label><Input id="call-phone" value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} />
        <Label htmlFor="call-concern">Anliegen</Label><Textarea id="call-concern" required maxLength={4000} value={concern} onChange={(e) => setConcern(e.target.value)} />
        <Label htmlFor="call-result">Ergebnis (optional)</Label><Textarea id="call-result" maxLength={4000} value={result} onChange={(e) => setResult(e.target.value)} />
        {save.isError && <p role="alert">Telefonnotiz konnte nicht gespeichert werden. Ihre Eingabe bleibt erhalten.</p>}{save.isSuccess && <p role="status">Telefonnotiz gespeichert.</p>}
        <Button type="submit" disabled={save.isPending || !concern.trim()}>Telefonnotiz speichern</Button>
      </form>}
    </div>}
  </section>;
}