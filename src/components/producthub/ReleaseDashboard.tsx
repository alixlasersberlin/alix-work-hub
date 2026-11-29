import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { RELEASE_ROWS, releaseDashboard, type Cell, type Log } from '@/lib/phReleaseDashboard';
import { OPERATING_QUERY } from './ProductionControl';
import { Link } from 'react-router-dom';
import { useSecurityControl } from '@/hooks/useSecurityControl';
import { PILOT_PRODUCT_ID, securityAccepted, stepPassed } from '@/lib/phOneClickPilot';
import { productHubSecurityFindings, productHubSecurityBlockers, AUDIT_LABELS } from '@/lib/securityControl';

const db = supabase as any;
const tone: Record<Cell['state'], string> = { ok: 'text-success', fail: 'text-destructive', none: 'text-muted-foreground', info: 'text-foreground' };

export function ReleaseDashboard({ canWrite, products }: { canWrite: boolean; products: { id: string; name: string }[] }) {
  const qc = useQueryClient();
  const { data: securityReport } = useSecurityControl(canWrite);
  const [confirm, setConfirm] = useState('');
  const [last, setLast] = useState<any>(null);
  const { data } = useQuery({
    queryKey: [...OPERATING_QUERY, 'release-dashboard'],
    queryFn: async () => {
      const [g, l] = await Promise.all([
        db.from('ph_settings').select('value').eq('key', 'ph2_activation').maybeSingle(),
        db.from('ph_sync_log').select('operation,channel_code,status,payload,created_at').in('operation', ['ph2_release_proof', 'ph2_connection_test', 'ph2_emergency_lift', 'ph2_mode_change', 'ph2_emergency_stop']).order('created_at', { ascending: false }).limit(300),
      ]);
      if (g.error || l.error) throw g.error || l.error;
      return { gate: g.data?.value ?? {}, logs: (l.data ?? []) as Log[] };
    },
    refetchInterval: 15000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: OPERATING_QUERY });
  const run = useMutation({
    mutationFn: async (body: Record<string, string>) => {
      const { data: r, error } = await supabase.functions.invoke('ph-release-control', { body });
      if (error) throw new Error((await (error as any).context?.json?.().catch(() => null))?.error ?? error.message);
      return r;
    },
    onSuccess: async r => { setLast(r); await refresh(); r?.passed ? toast.success('Prüfung bestanden') : toast.error(`Prüfung nicht bestanden: ${r?.result ?? r?.error ?? 'siehe Protokoll'}`); },
    onError: async (e: any) => { await refresh(); toast.error(e.message || 'Prüfung fehlgeschlagen'); },
  });
  const lift = useMutation({
    mutationFn: async () => { const { error } = await db.rpc('ph2_lift_emergency_stop', { _confirmation: confirm, _revision: data?.gate?.revision ?? 0 }); if (error) throw error; },
    onSuccess: async () => { setConfirm(''); await refresh(); toast.success('Notstopp aufgehoben; Pilot und Produktivbetrieb bleiben gesperrt'); },
    onError: (e: any) => toast.error(e.message),
  });
  const [pilotConfirm, setPilotConfirm] = useState<Record<string, string>>({});
  const [pilotSteps, setPilotSteps] = useState<{ name: string; passed: boolean; detail: string }[]>([]);
  const [pilotChannel, setPilotChannel] = useState<'de' | 'com' | null>(null);
  const invokeStep = async (body: Record<string, string>) => {
    const { data: r, error } = await supabase.functions.invoke('ph-release-control', { body });
    if (error) throw new Error((await (error as any).context?.json?.().catch(() => null))?.error ?? error.message);
    return r;
  };
  const oneClick = useMutation({
    mutationFn: async (ch: 'de' | 'com') => {
      const CH = ch.toUpperCase();
      const steps: { name: string; passed: boolean; detail: string }[] = [];
      const push = (name: string, passed: boolean, detail: string) => { steps.push({ name, passed, detail }); setPilotSteps([...steps]); };
      setPilotSteps([]);
      const comm = await invokeStep({ action: 'communication_proof', channel: ch });
      push(`Kommunikationsnachweis ${CH}`, stepPassed(comm), comm?.result ?? '');
      if (!stepPassed(comm)) throw new Error(`Kommunikationsnachweis ${CH} nicht bestanden – nichts freigegeben`);
      const sim = await invokeStep({ action: 'apex_dry_run', channel: ch });
      push(`Pilot-Simulation ${CH} (Alix Alexion AI)`, stepPassed(sim), sim?.result ?? '');
      if (!stepPassed(sim)) throw new Error(`Pilot-Simulation ${CH} nicht bestanden – nichts freigegeben`);
      const g1 = await db.from('ph_settings').select('value').eq('key', 'ph2_activation').maybeSingle();
      if (g1.error) throw g1.error;
      if (g1.data?.value?.emergency_stopped !== false) {
        const { error } = await db.rpc('ph2_lift_emergency_stop', { _confirmation: 'NOTSTOPP AUFHEBEN', _revision: g1.data?.value?.revision ?? 0 });
        if (error) throw new Error(`Notstopp nicht aufgehoben: ${error.message}`);
        push('Notstopp aufgehoben', true, '');
      }
      const g2 = await db.from('ph_settings').select('value').eq('key', 'ph2_activation').maybeSingle();
      if (g2.error) throw g2.error;
      const { error } = await db.rpc('ph2_set_operating_mode', { _channel: ch, _mode: 'pilot', _pilot: PILOT_PRODUCT_ID, _confirmation: `FREIGABE ${CH} PILOT`, _revision: g2.data?.value?.revision ?? 0 });
      if (error) throw new Error(`Pilotbetrieb nicht gestartet: ${error.message}`);
      push(`${CH}-Pilot mit Alix Alexion AI gestartet`, true, '');
    },
    onSuccess: async (_r, ch) => { setPilotConfirm({}); await refresh(); toast.success(`${ch.toUpperCase()}-Pilot mit Alix Alexion AI gestartet`); },
    onError: async (e: any) => { await refresh(); toast.error(e.message || 'Pilotstart abgebrochen'); },
  });
  const gate = data?.gate ?? {};
  const name = (c: 'de' | 'com') => products.find(p => p.id === gate?.channels?.[c]?.pilot_product_id)?.name;
  const de = releaseDashboard('de', gate, data?.logs ?? [], name('de'));
  const com = releaseDashboard('com', gate, data?.logs ?? [], name('com'));
  if (securityReport) {
    const blockers = productHubSecurityBlockers(securityReport.findings).length;
    if (blockers || securityReport.scanStatus !== 'complete' || !securityReport.deduplicationComplete) {
      const cell: Cell = { state: 'fail', text: blockers ? `${blockers} bestätigte oder potenziell kritische Product-Hub-Befunde · Freigabe gesperrt` : 'Vollständige Sicherheitsabnahme ausstehend' };
      de['Sicherheitsprüfung'] = cell;
      com['Sicherheitsprüfung'] = cell;
    }
  }
  const accepted = securityAccepted(securityReport ? { scanStatus: securityReport.scanStatus, deduplicationComplete: securityReport.deduplicationComplete, blockers: productHubSecurityBlockers(securityReport.findings).length } : null);
  const pilotRunning = (c: 'de' | 'com') => gate?.channels?.[c]?.mode === 'pilot' && gate?.emergency_stopped === false;
  const audit = (data?.logs ?? []).filter(l => l.operation !== 'ph2_connection_test').slice(0, 15);
  const busy = run.isPending;
  return (
    <Card><CardContent className="space-y-4 p-4">
      <div><h2 className="text-lg font-semibold">Release Control v1.1</h2>
        <p className="text-sm text-muted-foreground">Nur tatsächlich ermittelte Prüfergebnisse. Keine Prüfung schaltet Pilot- oder Produktivbetrieb frei.</p></div>
      {canWrite && <Button variant="outline" size="sm" asChild><Link to="/security-center">Systemsicherheit · Priorisierter Prüfbericht</Link></Button>}
      {canWrite && securityReport && <section className="border-y border-border py-3 space-y-2">
        <h3 className="font-semibold text-sm">Product-Hub-relevante Sicherheitsbefunde</h3>
        <p className="text-sm text-destructive">Bestätigte kritische/hohe und ungeklärte potenziell kritische Risiken blockieren die Pilotabnahme.</p>
        {productHubSecurityFindings(securityReport.findings).filter(f => f.status === 'open').map(f => <details key={f.id} className="text-xs"><summary className="cursor-pointer">{f.priority} · {f.nativeId} · {f.title}</summary><p className="mt-1">{AUDIT_LABELS[f.classification ?? 'unresolved']} · Paket {f.correctionPackage}</p><p className="text-muted-foreground mt-1 break-words">{f.cause}</p><p className="mt-1 text-muted-foreground">{f.review}</p></details>)}
      </section>}
      <h3 className="text-sm font-semibold border-t border-border pt-3">1 · Aktueller Prüfstand</h3>
      <Table>
        <TableHeader><TableRow><TableHead>Prüfung</TableHead><TableHead>alix-lasers.de</TableHead><TableHead>alix-lasers.com</TableHead></TableRow></TableHeader>
        <TableBody>{RELEASE_ROWS.map(r => <TableRow key={r}><TableCell className="font-medium">{r}</TableCell>
          <TableCell className={tone[de[r].state]}>{de[r].text}</TableCell><TableCell className={tone[com[r].state]}>{com[r].text}</TableCell></TableRow>)}</TableBody>
      </Table>
      {canWrite && <h3 className="text-sm font-semibold border-t border-border pt-3">2 · Grundprüfungen</h3>}
      {canWrite && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'bundle_check', channel: 'de' })}>API-Abruf DE prüfen</Button>
        <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'bundle_check', channel: 'com' })}>API-Abruf COM prüfen</Button>
        <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'backup_proof' })}>Vollsicherung prüfen</Button>
        <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'restore_test' })}>Wiederherstellungstest starten</Button>
      </div>}
      {canWrite && <h3 className="text-sm font-semibold border-t border-border pt-3">3 · Prüfungen je Webseite</h3>}
      {canWrite && <div className="grid gap-4 sm:grid-cols-2">
        {(['de', 'com'] as const).map(channel => <div key={channel} className="space-y-2 rounded-md border border-border p-3">
          <h4 className="text-sm font-semibold">alix-lasers.{channel}</h4>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'communication_proof', channel })}>Kommunikationsnachweis erstellen</Button>
            <Button variant="outline" disabled={busy} onClick={() => run.mutate({ action: 'apex_dry_run', channel })}>Pilot simulieren (Alix Alexion AI)</Button>
          </div>
        </div>)}
      </div>}
      {busy && <p className="text-sm text-muted-foreground">Prüfung läuft …</p>}
      {last && <h3 className="text-sm font-semibold border-t border-border pt-3">4 · Ergebnis der letzten Prüfung</h3>}
      {last?.checks && <ul className="text-sm space-y-1">{last.checks.map((c: any) => <li key={c.name} className={c.passed ? 'text-success' : 'text-destructive'}>{c.passed ? '✓' : '✗'} {c.name}: {c.detail}</li>)}</ul>}
      {last?.preview && <div className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">Alix Alexion AI – Vorschau ohne Übernahme</h3>
        <p className="text-sm text-muted-foreground">{last.preview.reason}</p>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(last.preview, null, 2)}</pre>
      </div>}
      {last && <details className="text-sm"><summary className="cursor-pointer">Vollständiges Testprotokoll</summary><pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(last, null, 2)}</pre></details>}
      {canWrite && (['de', 'com'] as const).map(ch => { const CH = ch.toUpperCase(); const code = `PILOT ${CH} STARTEN`; return pilotRunning(ch)
        ? <p key={ch} className="text-sm text-success border-t border-border pt-3">{CH}-Pilot mit Alix Alexion AI läuft.</p>
        : <div key={ch} className="space-y-2 rounded-md border border-primary/40 p-3">
        <h3 className="text-sm font-semibold">{CH}-Pilot mit einem Klick starten (Alix Alexion AI)</h3>
        <p className="text-xs text-muted-foreground">Erneuert Kommunikationsnachweis und Pilot-Simulation für {CH}. Nur wenn alles bestanden ist, werden Notstopp aufgehoben und der {CH}-Pilot gestartet. Bei einem Fehler wird abgebrochen, nichts weiter freigegeben.</p>
        {!accepted && <p className="text-xs text-destructive">Erst verfügbar, wenn die vollständige Sicherheitsabnahme vorliegt.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Bestätigung: <code>{code}</code></span>
          <Input className="max-w-xs" value={pilotConfirm[ch] ?? ''} onChange={e => setPilotConfirm(p => ({ ...p, [ch]: e.target.value }))} aria-label={`Bestätigung ${CH}-Pilot`} disabled={!accepted} />
          <Button disabled={!accepted || pilotConfirm[ch] !== code || oneClick.isPending || busy} onClick={() => { setPilotChannel(ch); oneClick.mutate(ch); }}>{oneClick.isPending && pilotChannel === ch ? 'Läuft …' : `Nachweise erneuern und ${CH}-Pilot starten`}</Button>
        </div>
        {pilotChannel === ch && pilotSteps.length > 0 && <ul className="text-sm space-y-1">{pilotSteps.map(s => <li key={s.name} className={s.passed ? 'text-success' : 'text-destructive'}>{s.passed ? '✓' : '✗'} {s.name}{s.detail ? `: ${s.detail}` : ''}</li>)}</ul>}
      </div>; })}
      {canWrite && gate.emergency_stopped !== false && <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <span className="text-sm">Notstopp manuell aufheben (nur mit Vollsicherung und Wiederherstellungstest). Bestätigung: <code>NOTSTOPP AUFHEBEN</code></span>
        <Input className="max-w-xs" value={confirm} onChange={e => setConfirm(e.target.value)} aria-label="Bestätigung Notstopp" />
        <Button variant="destructive" disabled={confirm !== 'NOTSTOPP AUFHEBEN' || lift.isPending} onClick={() => lift.mutate()}>Notstopp aufheben</Button>
      </div>}
      <details className="border-t border-border pt-3"><summary className="cursor-pointer text-sm font-semibold mb-2">Protokoll der Freigabeprüfungen ({audit.length} neueste Einträge)</summary>
        {audit.length === 0 ? <p className="text-sm text-muted-foreground">Noch keine Einträge</p> :
          <ul className="text-xs space-y-1">{audit.map((l, i) => <li key={i}><details><summary className="cursor-pointer">{new Date(l.created_at).toLocaleString('de-DE')} · {l.operation}{l.channel_code ? ` · ${l.channel_code.toUpperCase()}` : ''}{l.payload?.kind ? ` · ${l.payload.kind}` : ''} · {l.status}</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(l.payload, null, 2)}</pre></details></li>)}</ul>}
      </details>
    </CardContent></Card>
  );
}
