import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Download, Loader2, History, Upload, ShieldCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { canRelease } from '../../../../supabase/functions/bank-single-review/rules';
import { listImports } from '@/lib/bank/api';
import { archiveOriginal } from '@/lib/bank/archiveOriginal';
import { supabase } from '@/integrations/supabase/client';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';

const STATUS: Record<string, string> = { pruefung_erforderlich: 'In Prüfung', freigegeben_manuell: 'Freigegeben – nur von Hand', verarbeitet: 'Verarbeitet', importiert: 'Importiert' };
const fmt = (n: number, cur = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(n || 0);

export default function Importhistorie() {
  const { region } = useAccountingRegion();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filing, setFiling] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<any | null>(null);
  const [note, setNote] = useState('');
  const [releaseBusy, setReleaseBusy] = useState(false);

  useEffect(() => {
    setLoading(true);
    listImports((region as any)).then(setRows).catch(e => toast.error(e.message)).finally(() => setLoading(false));
  }, [region]);

  const fileOriginal = async (imp: any, file?: File) => {
    if (!file || filing) return;
    setFiling(imp.id);
    try {
      const path = await archiveOriginal(imp, file);
      setRows(prev => prev.map(r => r.id === imp.id ? { ...r, file_path: path } : r));
      toast.success('Original im Bankarchiv abgelegt – Zeilen, Buchungen und Mahnungen unverändert.');
    } catch (e: any) { toast.error(e.message); } finally { setFiling(null); }
  };

  const release = async () => {
    if (!releasing || releaseBusy || !canRelease(releasing, note)) return;
    setReleaseBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('bank-single-review', { body: { action: 'release', importId: releasing.id, note } });
      if (error || data?.error || !['released', 'already_released'].includes(data?.state)) {
        // An unconfirmed release is never repeated automatically; the list shows the stored state.
        throw new Error(data?.error ?? 'Freigabe nicht bestätigt – bitte Liste neu laden und Stand prüfen.');
      }
      setRows(prev => prev.map(r => r.id === releasing.id ? { ...r, status: 'freigegeben_manuell' } : r));
      setReleasing(null); setNote('');
      toast.success('Auszug freigegeben – Zuordnung nur von Hand, keine Buchung oder Mahnung ausgelöst.');
    } catch (e: any) { toast.error(e.message); } finally { setReleaseBusy(false); }
  };

  const download = async (path: string, name: string) => {
    const { data, error } = await supabase.storage.from('bank-statements').createSignedUrl(path, 60);
    if (error || !data) return toast.error('Datei nicht verfügbar');
    const a = document.createElement('a');
    a.href = data.signedUrl; a.download = name; a.target = '_blank'; a.click();
  };

  const releaseButton = (r: any) => (
    <Button size="sm" variant="outline" className="ml-2 h-6 px-2 text-xs" disabled={!r.file_path}
                      title={r.file_path ? undefined : 'Zuerst das Original nachreichen'}
                      onClick={() => { setNote(''); setReleasing(r); }}>
                      <ShieldCheck className="w-3.5 h-3.5 mr-1" />Auszug freigeben
                    </Button>
  );
  const uploadLabel = (r: any) => (
    <label className="inline-flex items-center gap-1 cursor-pointer text-primary hover:underline">
                        {filing === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        Original nachreichen
                        <input type="file" className="sr-only" disabled={!!filing} aria-label={`Original nachreichen für ${r.file_name}`}
                          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; fileOriginal(r, f); }} />
                      </label>
  );
  const pending = rows.filter(r => r.status === 'pruefung_erforderlich');

  return (
    <Card>
      <CardHeader><CardTitle className="text-base flex items-center gap-2"><History className="w-4 h-4" />Importhistorie · Buchhaltung {region}</CardTitle></CardHeader>
      {pending.length > 0 && (
        <div className="mx-4 mb-4 space-y-2 rounded-lg border border-border p-3" data-testid="pending-statements">
          <div className="text-sm font-semibold">Auszüge in Prüfung</div>
          {pending.map(r => (
            <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <span className="font-medium">{r.import_number}</span>
              <span className="text-muted-foreground">{r.file_name} · {r.total_transactions ?? 0} Buchungen</span>
              {r.file_path ? <span className="text-muted-foreground">Original abgelegt</span> : <span>1. {uploadLabel(r)}</span>}
              <span>2. {releaseButton(r)}</span>
            </div>
          ))}
        </div>
      )}
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted/40"><tr className="text-left">
            <th className="p-2">Datum</th><th className="p-2">Datei</th><th className="p-2">Format</th>
            <th className="p-2">Bankkonto</th><th className="p-2">Zeitraum</th>
            <th className="p-2 text-right">Buchungen</th><th className="p-2 text-right">Eingänge</th><th className="p-2 text-right">Ausgänge</th>
            <th className="p-2 text-right">Auto-Zuordnung</th><th className="p-2 text-right">Dubletten</th>
            <th className="p-2">Status</th><th className="p-2">Original</th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={12} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>}
            {!loading && !rows.length && <tr><td colSpan={12} className="p-6 text-center text-muted-foreground">Noch keine Importe.</td></tr>}
            {rows.map(r => (
              <tr key={r.id} className="border-t border-border">
                <td className="p-2 whitespace-nowrap">{r.imported_at ? new Date(r.imported_at).toLocaleString('de-DE') : '–'}</td>
                <td className="p-2 max-w-xs truncate" title={r.file_name}>{r.file_name}</td>
                <td className="p-2">{String(r.file_format ?? '').toUpperCase()}</td>
                <td className="p-2">{r.bank_accounts?.bank_name ?? '–'}</td>
                <td className="p-2 whitespace-nowrap">{r.period_from ?? '–'} – {r.period_to ?? '–'}</td>
                <td className="p-2 text-right">{r.total_transactions ?? 0}</td>
                <td className="p-2 text-right text-emerald-500">{fmt(Number(r.total_income ?? 0))}</td>
                <td className="p-2 text-right text-red-500">{fmt(Number(r.total_expenses ?? 0))}</td>
                <td className="p-2 text-right">{r.auto_matched_count ?? 0}</td>
                <td className="p-2 text-right">{r.duplicates_count ?? 0}</td>
                <td className="p-2 whitespace-nowrap">
                  <Badge variant="outline">{STATUS[r.status] ?? r.status}</Badge>
                  {r.status === 'pruefung_erforderlich' && releaseButton(r)}
                </td>
                <td className="p-2">
                  {r.file_path
                    ? <Button size="sm" variant="ghost" onClick={() => download(r.file_path, r.file_name)}><Download className="w-3.5 h-3.5" /></Button>
                    : uploadLabel(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
      <Dialog open={!!releasing} onOpenChange={o => { if (!o && !releaseBusy) setReleasing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Auszug {releasing?.import_number} freigeben</DialogTitle>
            <DialogDescription>
              Die Freigabe beendet die Prüfsperre für {releasing?.total_transactions ?? 0} Bankzeilen. Sie bucht keine Zahlung, legt keinen Fall an und löst keine Mahnung aus.
              Eingänge werden danach ausschließlich von Hand zugeordnet; der nächtliche Inkasso-Abgleich bucht aus diesem Auszug nichts. Die Freigabe kann nicht zurückgenommen werden.
            </DialogDescription>
          </DialogHeader>
          <label className="text-sm font-medium" htmlFor="release-note">Begründung der Freigabe</label>
          <Textarea id="release-note" value={note} maxLength={3000} onChange={e => setNote(e.target.value)} placeholder="z. B. Auszug mit Original abgeglichen, Rückbelastungen geprüft" />
          <DialogFooter>
            <Button variant="outline" disabled={releaseBusy} onClick={() => setReleasing(null)}>Abbrechen</Button>
            <Button disabled={releaseBusy || !releasing || !canRelease(releasing, note)} onClick={release}>
              {releaseBusy && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Verbindlich freigeben
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
