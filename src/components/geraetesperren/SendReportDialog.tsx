import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileDown, Mail, MessageSquare, RefreshCw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ROW_STATUS_LABEL, RUN_STATE_LABEL, sendReportCsv, type RowStatus, type RunState, type SendReport } from '@/lib/geraetesperren/sendReport';
import { loadSendReports } from '@/lib/geraetesperren/sendReportStore';

const ROW_CLASS: Record<RowStatus, string> = {
  sent: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
  failed: 'bg-red-500/15 text-red-500 border-red-500/30',
  skipped: 'bg-muted text-muted-foreground border-border',
  uncertain: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
  not_attempted: 'bg-orange-600/15 text-orange-500 border-orange-600/30',
  pending: 'bg-muted text-muted-foreground border-border',
};
const STATE_CLASS: Record<RunState, string> = {
  complete: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
  stopped: 'bg-red-500/15 text-red-500 border-red-500/30',
  aborted: 'bg-red-500/15 text-red-500 border-red-500/30',
  running: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' }) : '—');

function download(r: SendReport) {
  const url = URL.createObjectURL(new Blob([sendReportCsv(r)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `versandbericht_${r.startedAt.slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SendReportDialog({ open, onOpenChange, focusRunId }: { open: boolean; onOpenChange: (v: boolean) => void; focusRunId?: string | null }) {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['geraetesperren-versandbericht'],
    queryFn: loadSendReports,
    enabled: open,
    refetchInterval: (q) => (q.state.data?.reports.some((r) => r.state === 'running') ? 5000 : false),
  });
  const [openRun, setOpenRun] = useState<string | null>(null);
  useEffect(() => { if (open) setOpenRun(focusRunId ?? null); }, [open, focusRunId]);
  const reports = data?.reports ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Versandbericht</DialogTitle>
          <DialogDescription>
            Jeder Versand an Kunden wird dauerhaft festgehalten. „Gesendet“ bedeutet: vom Versanddienst angenommen – nicht Zustellung oder Lesen beim Kunden.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`w-4 h-4 mr-1 ${isFetching ? 'animate-spin' : ''}`} /> Aktualisieren
          </Button>
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground text-center py-6">Lädt…</p>
        ) : error ? (
          <p className="text-sm text-red-500 py-4">Der Versandbericht konnte nicht geladen werden: {(error as Error).message}</p>
        ) : reports.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">Noch kein Versand festgehalten. Der Bericht beginnt mit dem nächsten Versand.</p>
        ) : (
          <div className="space-y-2">
            {reports.map((r) => {
              const isOpen = openRun === r.runId;
              return (
                <div key={r.runId} className="border border-border rounded-md">
                  <button type="button" className="w-full flex items-center gap-2 p-3 text-left text-sm flex-wrap" onClick={() => setOpenRun(isOpen ? null : r.runId)}>
                    {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    {r.channel === 'sms' ? <MessageSquare className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
                    <span className="font-medium">{when(r.startedAt)}</span>
                    <span className="text-muted-foreground">{data?.names[r.userId ?? ''] || 'Unbekannter Benutzer'}</span>
                    <Badge variant="outline" className={STATE_CLASS[r.state]}>{RUN_STATE_LABEL[r.state]}</Badge>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {r.counts.sent} gesendet · {r.counts.failed} fehlgeschlagen · {r.counts.skipped} übersprungen
                      {r.counts.uncertain + r.counts.not_attempted > 0 && ` · ${r.counts.uncertain + r.counts.not_attempted} offen`}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-border p-3 space-y-3 text-sm">
                      {(r.state === 'aborted' || r.state === 'stopped') && (
                        <p className="text-red-500">
                          {r.state === 'aborted'
                            ? 'Dieser Versand wurde nicht bis zum Ende ausgeführt (z. B. Fenster geschlossen, Seite neu geladen oder Verbindung verloren).'
                            : 'Dieser Versand wurde angehalten, weil ein Ergebnis nicht im Bericht gespeichert werden konnte.'}
                          {' '}Kunden mit „Unbestätigt“ bitte nicht ungeprüft erneut anschreiben.
                        </p>
                      )}
                      <div className="flex items-start gap-3">
                        <div className="flex-1 min-w-0 space-y-1">
                          {r.subject && <div><span className="text-muted-foreground">Betreff:</span> {r.subject}</div>}
                          <div className="text-xs text-muted-foreground">Beginn {when(r.startedAt)} · Ende {when(r.endedAt)}</div>
                          <details>
                            <summary className="cursor-pointer text-muted-foreground">Text anzeigen</summary>
                            <pre className="mt-1 whitespace-pre-wrap text-xs bg-muted/40 rounded p-2 font-sans">{r.text}</pre>
                          </details>
                        </div>
                        <Button variant="outline" size="sm" onClick={() => download(r)}><FileDown className="w-4 h-4 mr-1" /> CSV</Button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-muted/40 text-left">
                            <tr>
                              <th className="p-2">Kunde</th>
                              <th className="p-2">{r.channel === 'sms' ? 'Telefon' : 'E-Mail'}</th>
                              <th className="p-2">Status</th>
                              <th className="p-2">Hinweis</th>
                              <th className="p-2">Zeitpunkt</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.rows.map((x) => (
                              <tr key={x.key} className="border-t border-border align-top">
                                <td className="p-2 font-medium">{x.name}<div className="text-xs font-normal text-muted-foreground">{x.invoices.join(', ')}</div></td>
                                <td className="p-2 break-all">{x.address || '—'}</td>
                                <td className="p-2"><Badge variant="outline" className={ROW_CLASS[x.status]}>{ROW_STATUS_LABEL[x.status]}</Badge></td>
                                <td className="p-2 text-xs text-muted-foreground">{x.detail}</td>
                                <td className="p-2 text-xs whitespace-nowrap">{when(x.at)}</td>
                              </tr>
                            ))}
                            {r.notSelected.map((x) => (
                              <tr key={`n-${x.key}`} className="border-t border-border align-top text-muted-foreground">
                                <td className="p-2">{x.name}</td>
                                <td className="p-2 break-all">{x.address || '—'}</td>
                                <td className="p-2"><Badge variant="outline">Nicht ausgewählt</Badge></td>
                                <td className="p-2 text-xs">Im Versandfenster abgewählt</td>
                                <td className="p-2 text-xs">—</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
