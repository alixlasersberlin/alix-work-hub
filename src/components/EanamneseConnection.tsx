import { useQuery, useMutation } from '@tanstack/react-query';
import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';

type Overview = { notes_enabled: boolean; invoices_enabled: boolean; customers: { number: string; notes: boolean; invoices: boolean }[]; all_customers?: { notes: boolean; invoices: boolean }; production_key_configured: boolean; production_key_id: string; activation_locked: boolean; schedule_active: boolean };
type Result = { ok: boolean; configured: boolean; checks: Record<string, boolean>; refused?: string };
async function request(action: 'overview' | 'production_test') {
  const { data, error } = await supabase.functions.invoke('eanamnese-api/v1/admin', { body: { action } });
  if (error) throw new Error('eAnamnese ist gerade nicht verfügbar oder für Ihr Konto nicht freigegeben.');
  return data;
}

/** Rein lesende Vorbereitung: kein Bedienelement kann die Produktion aktivieren. */
export function EanamneseConnection() {
  const query = useQuery<Overview>({ queryKey: ['eanamnese', 'overview'], queryFn: () => request('overview') });
  const test = useMutation<Result>({ mutationFn: () => request('production_test') });
  const info = query.data;
  return <section aria-label="eAnamnese-Schnittstelle" className="rounded-xl border border-border bg-card p-5 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="text-xl font-semibold">eAnamnese</h2><p className="text-sm text-muted-foreground mt-1">Studio-Verträge · Alix Deutschland</p></div>
      <div className="flex items-center gap-2"><Badge variant="outline">{info && !info.activation_locked ? <ShieldCheck className="mr-1 h-3 w-3" /> : <Lock className="mr-1 h-3 w-3" />}{info ? info.activation_locked ? 'Aktivierung gesperrt' : 'Echtbetrieb freigegeben' : 'Status wird geprüft'}</Badge><Button variant="ghost" size="icon" aria-label="eAnamnese-Status aktualisieren" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className="h-4 w-4" /></Button></div>
    </div>
    {query.isPending && <p className="text-sm text-muted-foreground">eAnamnese-Status wird geladen …</p>}
    {query.isError && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
    {info && <>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex items-center justify-between gap-4 rounded-lg border p-4"><Label htmlFor="ea-notes" className="space-y-1"><span className="block">Kundenvermerke schreiben</span><span className="block text-xs text-muted-foreground">{info.notes_enabled ? 'Eingeschaltet' : 'AUS – keine Änderungen in Kundenakten'}</span></Label><Switch id="ea-notes" checked={info.notes_enabled} disabled /></div>
        <div className="flex items-center justify-between gap-4 rounded-lg border p-4"><Label htmlFor="ea-invoices" className="space-y-1"><span className="block">Rechnungen erstellen und versenden</span><span className="block text-xs text-muted-foreground">{info.invoices_enabled ? 'Eingeschaltet' : 'AUS – keine Rechnungen oder E-Mails'}</span></Label><Switch id="ea-invoices" checked={info.invoices_enabled} disabled /></div>
      </div>
      <dl className="grid gap-4 sm:grid-cols-3 text-sm">
        <div><dt className="text-muted-foreground">Produktionsschlüssel</dt><dd className="mt-1 font-medium">{info.production_key_configured ? 'Geschützt eingerichtet' : 'Noch nicht eingerichtet'}</dd><dd className="text-xs text-muted-foreground">Kennung: {info.production_key_id}</dd></div>
        <div><dt className="text-muted-foreground">Kundenfreigabe</dt><dd className="mt-1 font-medium">{info.all_customers?.notes || info.all_customers?.invoices ? 'Alle Studios freigegeben' : `${info.customers.length} Kunden einzeln`}</dd>{(info.all_customers?.notes || info.all_customers?.invoices) && <dd className="text-xs text-muted-foreground">Die Buchung in eAnamnese entscheidet. Wirksam erst mit eingeschaltetem Schalter.</dd>}</div>
        <div><dt className="text-muted-foreground">Automatische Monatsrechnung</dt><dd className="mt-1 font-medium">{info.schedule_active ? 'Zeitplan eingeschaltet' : 'Kein Zeitplan eingeschaltet'}</dd>{info.schedule_active && <dd className="text-xs text-muted-foreground">Volle Monate am 1.; Teilmonate ab dem ersten kostenpflichtigen Tag. Tägliche Fälligkeitsprüfung, erstmals Januar 2027.</dd>}</div>
      </dl>
      {info.customers.length > 0 && <ul className="text-sm space-y-1">{info.customers.map((c) => <li key={c.number}>{c.number} · Vermerke: {c.notes ? 'freigegeben' : 'gesperrt'} · Rechnungen: {c.invoices ? 'freigegeben' : 'gesperrt'}</li>)}</ul>}
      <p className="text-sm text-muted-foreground">{info.activation_locked ? 'Die Produktion bleibt bis zu Ihrer ausdrücklichen Freigabe gesperrt.' : 'Der Echtbetrieb ist freigegeben; nur gebuchte und eindeutig zugeordnete Studio-Verträge werden verarbeitet.'} Zugeordnet wird ausschließlich über die exakte „Ext. Kunden-ID“ des Studios. Die Sandbox bleibt getrennt; Patienten- und Gesundheitsdaten werden nicht angenommen.</p>
      <Button variant="outline" disabled={!info.production_key_configured || info.notes_enabled || info.invoices_enabled || test.isPending} onClick={() => test.mutate()}><ShieldCheck className="mr-2 h-4 w-4" />{test.isPending ? 'Produktionssperren werden geprüft …' : 'Produktionssperren prüfen'}</Button>
    </>}
    {test.isError && <p role="alert" className="text-sm text-destructive">{test.error.message}</p>}
    {test.data && <div role="status" className="border-t pt-4 space-y-2"><p className="font-medium">{test.data.ok ? 'Alle Produktionssperren bestätigt' : test.data.refused === 'SWITCHES_ON' ? 'Test abgebrochen: Ein Schalter ist eingeschaltet' : !test.data.configured ? 'Produktionsschlüssel noch nicht wirksam eingerichtet' : 'Prüfung nicht vollständig bestanden'}</p><p className="text-sm text-muted-foreground">{Object.values(test.data.checks).filter(Boolean).length} von {Object.keys(test.data.checks).length} Prüfungen bestanden. Es werden keine echten Kundenänderungen, Rechnungen oder E-Mails ausgelöst.</p></div>}
  </section>;
}
