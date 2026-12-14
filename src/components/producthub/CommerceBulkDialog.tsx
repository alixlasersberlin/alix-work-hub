import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toDecisionError, type CommerceAction } from '@/lib/producthub/commerceDecision';
import { BULK_CONFIRM_WORD, bulkSummary, runCommerceBulk, type BulkReport } from '@/lib/producthub/commerceBulk';
import type { CommerceRow } from '@/lib/producthub/commerceReadiness';
import type { CommerceDecide } from './CommerceReviewDialog';

type Props = {
  action: CommerceAction; rows: CommerceRow[]; notReleasable: number; onClose: () => void;
  decide: CommerceDecide; getAal: () => Promise<string | null>; reload: () => Promise<unknown>; onNeedMfa?: () => void;
};

/** Sammelfreigabe / Sammelsperre: zeigt genau die betroffenen Geräte, verlangt das eingetippte Wort und berichtet je Gerät. */
export function CommerceBulkDialog({ action, rows, notReleasable, onClose, decide, getAal, reload, onNeedMfa }: Props) {
  const release = action === 'release', word = BULK_CONFIRM_WORD[action];
  // Die Liste gilt für genau den Stand beim Öffnen; ein Neuladen im Hintergrund ändert sie nicht mehr.
  const [list] = useState(rows);
  const [typed, setTyped] = useState('');
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<BulkReport | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const aal = useQuery({ queryKey: ['ph-commerce-aal', 'bulk', action], queryFn: getAal, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true });
  const busy = progress !== null && !report;
  const mfaOk = aal.data === 'aal2';
  const canRun = list.length > 0 && mfaOk && typed.trim() === word && !busy && !report;
  const run = async () => {
    if (!canRun) return;
    setFailure(null); setProgress([0, list.length]);
    try {
      const result = await runCommerceBulk(list, action, typed, { decide, getAal }, (done, total) => setProgress([done, total]));
      setReport(result);
    } catch (e) {
      const err = toDecisionError(e);
      setFailure(err.message); setProgress(null);
      if (err.authProblem) void aal.refetch();
    } finally { await reload().catch(() => undefined); }
  };
  const doneWord = release ? 'freigegeben' : 'gesperrt';

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" onEscapeKeyDown={e => { if (busy) e.preventDefault(); }} onInteractOutside={e => { if (busy) e.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>{release ? 'Alle freigabebereiten Geräte für den Shop freigeben' : 'Alle Geräte im Shop sperren'}</DialogTitle>
        <DialogDescription>
          {release
            ? 'Jedes Gerät wird einzeln vom Server geprüft und nur bei bestandener Prüfung für den ALIX-Commerce-Shop freigegeben. Es werden keine Zahlungen aktiviert, nichts auf Webseiten veröffentlicht und keine anderen Kanäle verändert.'
            : 'Jedes Gerät wird einzeln im ALIX-Commerce-Shop gesperrt und dort aus der Veröffentlichung genommen. Master, Preise, Webseiten und andere Kanäle bleiben unverändert.'}
        </DialogDescription>
      </DialogHeader>

      {!report && <>
        <p className="text-sm font-medium" data-testid="commerce-bulk-count">{list.length} {list.length === 1 ? 'Gerät ist' : 'Geräte sind'} betroffen</p>
        {release && notReleasable > 0 && <p className="text-sm text-muted-foreground">{notReleasable} weitere Geräte sind nicht freigabebereit und werden nicht angefasst.</p>}
        {list.length > 0
          ? <ul aria-label="Betroffene Geräte" className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
            {list.map(r => <li key={r.product.id} className="flex justify-between gap-3 px-3 py-1.5"><span className="min-w-0 break-words">{r.product.name || 'Ohne Namen'}</span><span className="shrink-0 text-muted-foreground">{r.product.sku || 'ohne Artikelnummer'}</span></li>)}
          </ul>
          : <p className="text-sm text-muted-foreground">{release ? 'Derzeit ist kein Gerät freigabebereit.' : 'Derzeit ist kein Gerät im Shop freigegeben.'}</p>}

        <div className="flex items-start gap-2 text-sm">
          {mfaOk ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
          <div className="min-w-0 space-y-2">
            {aal.isLoading ? <p className="text-muted-foreground">Zweiter Faktor wird geprüft …</p>
              : mfaOk ? <p>Zweiter Faktor in dieser Sitzung bestätigt.</p>
              : <>
                <p>Diese Sitzung ist nicht mit der Authenticator-App bestätigt. Ohne bestätigten zweiten Faktor wird nichts ausgeführt.</p>
                {onNeedMfa && <Button type="button" size="sm" variant="outline" onClick={onNeedMfa}>Mit Authenticator-Code bestätigen</Button>}
              </>}
          </div>
        </div>

        {list.length > 0 && <label className="block space-y-1.5 text-sm">
          <span>Zur Bestätigung bitte <strong>{word}</strong> eintippen:</span>
          <Input value={typed} onChange={e => setTyped(e.target.value)} disabled={busy} autoComplete="off" aria-label="Bestätigungswort" />
        </label>}
        {busy && <p role="status" className="text-sm text-muted-foreground">Gerät {progress![0]} von {progress![1]} wird geprüft …</p>}
        {failure && <p role="alert" className="rounded-md border border-destructive/50 p-3 text-sm text-destructive">{failure}</p>}
      </>}

      {report && <section aria-label="Ergebnisbericht" className="space-y-3 text-sm">
        <p className="font-medium" data-testid="commerce-bulk-result">{bulkSummary(report)}</p>
        {report.stoppedBy && <p role="alert" className="text-destructive">Der Lauf wurde vorzeitig abgebrochen; die übrigen Geräte wurden nicht verändert.</p>}
        {report.done.length > 0 && <div>
          <p className="text-muted-foreground">{report.done.length} {doneWord}:</p>
          <ul className="max-h-32 list-disc overflow-y-auto pl-5">{report.done.map(d => <li key={d.id}>{d.name}</li>)}</ul>
        </div>}
        {report.skipped.length > 0 && <div>
          <p className="text-muted-foreground">{report.skipped.length} übersprungen:</p>
          <ul aria-label="Übersprungene Geräte" className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {report.skipped.map(s => <li key={s.id} className="px-3 py-1.5"><p className="font-medium">{s.name}{s.sku ? ` · ${s.sku}` : ''}</p><p className="text-muted-foreground">{s.reason}</p></li>)}
          </ul>
        </div>}
        <p className="text-xs text-muted-foreground">Jede Entscheidung wurde vom Server einzeln mit Person, Zeitpunkt und Gerät protokolliert.</p>
      </section>}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{report ? 'Schließen' : 'Abbrechen'}</Button>
        {!report && <Button type="button" variant={release ? 'default' : 'destructive'} disabled={!canRun} onClick={() => void run()}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{`${list.length} ${list.length === 1 ? 'Gerät' : 'Geräte'} ${release ? 'freigeben' : 'sperren'}`}
        </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
