import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import { AlertTriangle, CalendarClock, CheckCircle2, Loader2, Play, Search, ShieldAlert } from 'lucide-react';

type Settings = {
  zoho_stopped_confirmed?: boolean; start_date?: string; start_changed?: number;
  first_run_reviewed?: boolean; auto_enabled?: boolean;
};
type Run = { id: string; mode: string; status: string; scope: { run_date?: string }; stats: any; created_at: string; finished_at: string | null };
type StatusData = { settings: Settings; runs: Run[]; today: string; next_run_day: string; can_run: boolean };
type PreviewItem = { profile_id: string; customer: string; contract: string; amount: number; document_type: string; recipient: string | null; problems: string[] };
type Preview = { run_date: string; count: number; sum: number; without_email: number; overdue_contracts: number; items: PreviewItem[] };
type StartPreview = { start_date: string; contracts: number; by_date: Record<string, number>; other_payday: { customer: string; contract: string; before: string; after: string }[] };

const money = (n: number) => Number(n ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const de = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—');

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('monatslauf', { body });
  if (error) {
    let message = error.message;
    try { const ctx = await (error as any).context?.json?.(); if (ctx?.error) message = typeof ctx.error === 'string' ? ctx.error : JSON.stringify(ctx.error); } catch { /* ignore */ }
    throw new Error(message);
  }
  return data as T;
}

export default function Monatslauf() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [zohoConfirmed, setZohoConfirmed] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);

  const status = useQuery({ queryKey: ['monatslauf', 'status'], queryFn: () => call<StatusData>({ action: 'status' }),
    // Solange ein Lauf arbeitet, den Stand im Protokoll mitlaufen lassen.
    refetchInterval: (q) => ((q.state.data as StatusData | undefined)?.runs ?? []).some((r) => r.status === 'running') ? 5000 : false,
  });
  const s = status.data?.settings ?? {};
  const startDate = params.get('start') ?? s.start_date ?? '2026-12-15';
  const runDate = params.get('lauf') ?? status.data?.next_run_day ?? '';
  const setParam = (key: string, value: string) => setParams((prev) => { const n = new URLSearchParams(prev); n.set(key, value); return n; });

  const startPreview = useQuery({
    queryKey: ['monatslauf', 'start_preview', startDate],
    queryFn: () => call<StartPreview>({ action: 'start_preview', start_date: startDate }),
    enabled: false,
  });
  const preview = useQuery({
    queryKey: ['monatslauf', 'preview', runDate],
    queryFn: () => call<Preview>({ action: 'preview', run_date: runDate }),
    enabled: false,
  });

  const applyStart = useMutation({
    mutationFn: () => call<{ changed: number; contracts: number }>({ action: 'apply_start', start_date: startDate, confirm_zoho_stopped: true }),
    onSuccess: (r) => { toast.success(`Starttermine gesetzt: ${r.changed} von ${r.contracts} Verträgen angepasst.`); qc.invalidateQueries({ queryKey: ['monatslauf'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const execute = useMutation({
    mutationFn: () => call<{ run_id: string; done: boolean; stats: any }>({ action: 'execute', run_date: runDate, expected_count: preview.data?.count ?? -1 }),
    onSuccess: (r) => {
      toast.success(r.done ? `Lauf abgeschlossen: ${r.stats?.created ?? 0} Belege, ${r.stats?.sent ?? 0} versendet.` : 'Lauf gestartet – Belege werden im Hintergrund erstellt und versendet. Der Stand steht unten im Protokoll.');
      qc.invalidateQueries({ queryKey: ['monatslauf'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const resume = useMutation({
    mutationFn: (runId: string) => call({ action: 'resume', run_id: runId }),
    onSuccess: () => { toast.success('Lauf wird fortgesetzt – bereits versendete Belege werden nicht erneut gesendet.'); qc.invalidateQueries({ queryKey: ['monatslauf', 'status'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const setAuto = useMutation({
    mutationFn: (enabled: boolean) => call({ action: 'set_auto', enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['monatslauf', 'status'] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const isSuper = !!status.data?.can_run; // Admin oder Super Admin
  const canExecute = isSuper && !!s.zoho_stopped_confirmed && !!s.start_date && !!runDate && runDate <= (status.data?.today ?? '') && runDate >= s.start_date && !!preview.data;

  if (status.isLoading) return <div className="p-6 flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Monatslauf wird geladen…</div>;
  if (status.isError) return <div className="p-6 text-destructive">Monatslauf konnte nicht geladen werden: {(status.error as Error).message}</div>;

  return (
    <div className="p-6 space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2"><CalendarClock className="h-6 w-6 text-primary" />Monatslauf</h1>
        <p className="text-sm text-muted-foreground">Ratenabrechnungen und Rechnungen mit MwSt am 1. und 15. – ohne Zoho. Nur Alix Deutschland.</p>
      </div>

      {!s.zoho_stopped_confirmed && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 flex gap-3 text-sm">
          <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0" />
          <div>
            <p className="font-medium">Gesperrt: Die wiederkehrenden Rechnungen in Zoho Books sind noch aktiv.</p>
            <p className="text-muted-foreground">Solange das so ist, erstellt und versendet der Monatslauf nichts, damit Kunden keine doppelten Belege erhalten. Vorschauen sind möglich.</p>
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        <StatusTile label="Zoho abgeschaltet" ok={!!s.zoho_stopped_confirmed} />
        <StatusTile label="Starttermine gesetzt" ok={!!s.start_date} detail={s.start_date ? `ab ${de(s.start_date)}` : undefined} />
        <StatusTile label="Erster Lauf geprüft" ok={!!s.first_run_reviewed} />
        <StatusTile label="Automatischer Lauf" ok={!!s.auto_enabled} detail={`nächster Lauftag ${de(status.data?.next_run_day)}`} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>1. Umstieg: Starttermine setzen</CardTitle>
          <CardDescription>„Nächste“ wird je Vertrag auf den nächsten 1. bzw. 15. ab dem Starttag gesetzt. Vergangene Monate werden nicht nachberechnet; andere Zahltage gehen auf den nächstliegenden Lauftag.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="start-date">Starttag</Label>
              <Input id="start-date" type="date" value={startDate} onChange={(e) => setParam('start', e.target.value)} className="w-44" />
            </div>
            <Button variant="outline" onClick={() => startPreview.refetch()} disabled={startPreview.isFetching}>
              {startPreview.isFetching ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Search className="h-4 w-4 mr-2" />}Starttermine prüfen
            </Button>
          </div>
          {startPreview.isError && <p className="text-sm text-destructive">{(startPreview.error as Error).message}</p>}
          {startPreview.data && (
            <div className="space-y-3 text-sm">
              <p>{startPreview.data.contracts} aktive Verträge. Erste Lauftage: {Object.entries(startPreview.data.by_date).sort().map(([d, n]) => `${de(d)}: ${n}`).join(' · ')}</p>
              {startPreview.data.other_payday.length > 0 && (
                <details>
                  <summary className="cursor-pointer">{startPreview.data.other_payday.length} Verträge mit anderem Zahltag werden umgestellt</summary>
                  <Table>
                    <TableHeader><TableRow><TableHead>Kunde</TableHead><TableHead>Vertrag</TableHead><TableHead>Bisher</TableHead><TableHead>Neu</TableHead></TableRow></TableHeader>
                    <TableBody>{startPreview.data.other_payday.map((r, i) => (
                      <TableRow key={i}><TableCell>{r.customer}</TableCell><TableCell>{r.contract}</TableCell><TableCell>{de(r.before)}</TableCell><TableCell>{de(r.after)}</TableCell></TableRow>
                    ))}</TableBody>
                  </Table>
                </details>
              )}
            </div>
          )}
          {isSuper && (
            <div className="flex flex-wrap items-center gap-4 border-t pt-4">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={zohoConfirmed} onCheckedChange={(v) => setZohoConfirmed(v === true)} />
                Ich bestätige: Die wiederkehrenden Rechnungen in Zoho Books sind abgeschaltet.
              </label>
              <Button onClick={() => applyStart.mutate()} disabled={!zohoConfirmed || !startPreview.data || applyStart.isPending}>
                {applyStart.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Starttermine setzen
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. Lauf mit Vorschau</CardTitle>
          <CardDescription>Zeigt Anzahl, Summe und Kunden des Lauftags. Ausführen erstellt die Belege (Rechnungsliste und Offene Posten), versendet je Beleg genau eine E-Mail und schickt die Zusammenfassung an k.trinh@alix-lasers.com. Erneut ausführen versendet nur noch offene Belege.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="run-date">Lauftag</Label>
              <Input id="run-date" type="date" value={runDate} onChange={(e) => setParam('lauf', e.target.value)} className="w-44" />
            </div>
            <Button variant="outline" onClick={() => preview.refetch()} disabled={!runDate || preview.isFetching}>
              {preview.isFetching ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Search className="h-4 w-4 mr-2" />}Vorschau laden
            </Button>
            {isSuper && (
              <Button onClick={() => setConfirmRun(true)} disabled={!canExecute || execute.isPending}>
                {execute.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}Lauf ausführen und versenden
              </Button>
            )}
          </div>
          {isSuper && preview.data && !canExecute && (
            <p className="text-xs text-muted-foreground">Ausführen ist möglich, sobald die Zoho-Abschaltung bestätigt, die Starttermine gesetzt und der Lauftag erreicht ist.</p>
          )}
          {preview.isError && <p className="text-sm text-destructive">{(preview.error as Error).message}</p>}
          {preview.data && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="secondary">{preview.data.count} Belege</Badge>
                <Badge variant="secondary">Summe {money(preview.data.sum)}</Badge>
                {preview.data.without_email > 0 && <Badge variant="destructive">{preview.data.without_email} ohne E-Mail</Badge>}
                {preview.data.overdue_contracts > 0 && <Badge variant="outline">{preview.data.overdue_contracts} Verträge mit „Nächste“ vor diesem Lauftag</Badge>}
              </div>
              <div className="max-h-[480px] overflow-auto rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>Kunde</TableHead><TableHead>Vertrag</TableHead><TableHead>Belegart</TableHead><TableHead className="text-right">Betrag</TableHead><TableHead>E-Mail</TableHead><TableHead>Hinweis</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {preview.data.items.length === 0 && <TableRow><TableCell colSpan={6} className="text-muted-foreground">Keine Verträge an diesem Lauftag fällig.</TableCell></TableRow>}
                    {preview.data.items.map((i) => (
                      <TableRow key={i.profile_id}>
                        <TableCell>{i.customer}</TableCell>
                        <TableCell>{i.contract}</TableCell>
                        <TableCell>{i.document_type === 'rechnung_mwst' ? 'Rechnung mit MwSt' : 'Ratenabrechnung'}</TableCell>
                        <TableCell className="text-right">{money(i.amount)}</TableCell>
                        <TableCell className="text-xs">{i.recipient ?? '—'}</TableCell>
                        <TableCell className="text-xs text-amber-500">{i.problems.join(' · ')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>3. Automatischer Lauf am 1. und 15.</CardTitle>
          <CardDescription>Läuft ohne Bestätigung und versendet direkt. Einschaltbar erst nach bestätigter Zoho-Abschaltung und einem geprüften ersten Lauf.</CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <Switch id="auto" checked={!!s.auto_enabled} disabled={!isSuper || !s.zoho_stopped_confirmed || !s.first_run_reviewed || setAuto.isPending} onCheckedChange={(v) => setAuto.mutate(v)} />
          <Label htmlFor="auto">{s.auto_enabled ? 'Eingeschaltet' : 'Ausgeschaltet'}</Label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Protokoll</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Lauftag</TableHead><TableHead>Art</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Belege</TableHead><TableHead className="text-right">Summe</TableHead><TableHead className="text-right">Versendet</TableHead><TableHead>Fehler</TableHead></TableRow></TableHeader>
            <TableBody>
              {(status.data?.runs ?? []).length === 0 && <TableRow><TableCell colSpan={7} className="text-muted-foreground">Noch kein Monatslauf.</TableCell></TableRow>}
              {(status.data?.runs ?? []).map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{de(r.scope?.run_date)}</TableCell>
                  <TableCell>{r.mode === 'monatslauf_auto' ? 'automatisch' : 'manuell'}</TableCell>
                  <TableCell>
                    {r.status === 'completed' ? 'abgeschlossen' : r.status === 'running' ? 'läuft' : r.status}
                    {r.status === 'running' && isSuper && (
                      <Button variant="outline" size="sm" className="ml-2 h-7" disabled={resume.isPending} onClick={() => resume.mutate(r.id)}>Fortsetzen</Button>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{r.stats?.created ?? 0}</TableCell>
                  <TableCell className="text-right">{money(r.stats?.created_sum ?? 0)}</TableCell>
                  <TableCell className="text-right">{r.stats?.sent ?? 0}</TableCell>
                  <TableCell className="text-xs">
                    {(r.stats?.errors ?? []).length === 0 ? '—' : (
                      <details><summary className="cursor-pointer text-amber-500">{r.stats.errors.length} Fälle</summary>
                        <ul className="mt-1 space-y-0.5">{r.stats.errors.map((e: any, i: number) => <li key={i}>{e.number ?? e.contract} {e.customer}: {e.reason}</li>)}</ul>
                      </details>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AlertDialog open={confirmRun} onOpenChange={setConfirmRun}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-amber-500" />Monatslauf {de(runDate)} ausführen?</AlertDialogTitle>
            <AlertDialogDescription>
              Es werden {preview.data?.count ?? 0} Belege über {money(preview.data?.sum ?? 0)} erstellt und an die Kunden versendet. E-Mails lassen sich nicht zurückholen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={() => execute.mutate()}>Jetzt ausführen</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatusTile({ label, ok, detail }: { label: string; ok: boolean; detail?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-2 text-sm">
        {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <AlertTriangle className="h-4 w-4 text-amber-500" />}
        <span className="font-medium">{label}</span>
      </div>
      <p className="text-xs text-muted-foreground mt-1">{ok ? 'Ja' : 'Nein'}{detail ? ` · ${detail}` : ''}</p>
    </div>
  );
}
