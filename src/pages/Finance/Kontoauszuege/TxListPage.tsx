import { isManualEntryWithoutAccount, MANUAL_ENTRY_LABEL } from '@/lib/bank/statementScope';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { FileDown, Loader2, Search, RefreshCw, Trash2 } from 'lucide-react';
import { listBankAccounts, listTransactions, deleteTransactions, type BankAccount } from '@/lib/bank/api';
import { useCanDelete } from '@/hooks/useCanDelete';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import BankStatusBadge from '@/components/bank/BankStatusBadge';
import { clearProven, displayStatus, ExportCancelled, exportRecords, exportStatusCells, isSuggestion, loadAllFiltered, loadProven, PROVEN_FILTERS, type ProvenMap } from '@/lib/bank/provenList';
import { csvText, exportFileName, filterSummary, SCOPE_LABEL, type ExportScope } from '@/lib/bank/listExport';
import TxDetailPanel from '@/components/bank/TxDetailPanel';
import BankLoadErrorPanel from '@/components/bank/BankLoadErrorPanel';
import { describeBankLoadError, type BankLoadError } from '@/lib/bank/loadError';

const fmt = (n: number, cur = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(n || 0);

export default function TxListPage({
  title, statuses, description,
}: { title: string; statuses?: string[]; description?: string }) {
  const { region } = useAccountingRegion();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<'' | 'eingang' | 'ausgang'>('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amountMin, setAmountMin] = useState('');
  const [amountMax, setAmountMax] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<any[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<any | null>(null);
  // Geprüfter Status gespeicherter Vorschläge; null = Prüfung lädt oder ist fehlgeschlagen → Einzelprüfung
  const [proven, setProven] = useState<ProvenMap | null>(null);
  const loadSeq = useRef(0);
  const [scope, setScope] = useState<ExportScope>('alle');
  const [exporting, setExporting] = useState<{ done: number; total: number } | null>(null);
  const cancelExport = useRef(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const canDelete = useCanDelete();
  const pageSize = 50;
  const [loadError, setLoadError] = useState<BankLoadError | null>(null);
  const [accountsError, setAccountsError] = useState<BankLoadError | null>(null);

  useEffect(() => {
    listBankAccounts((region as any))
      .then(a => { setAccounts(a); setAccountsError(null); })
      .catch(e => setAccountsError(describeBankLoadError(e, 'GET /rest/v1/bank_accounts')));
  }, [region]);
  useEffect(() => { setPage(0); }, [region, accountId, search, direction, status, from, to, amountMin, amountMax]);

  const currentQuery = () => ({
    area: region as any,
    bankAccountId: accountId || undefined,
    search: search || undefined,
    direction: direction || undefined,
    from: from || undefined, to: to || undefined,
    amountMin: amountMin ? Number(amountMin) : undefined,
    amountMax: amountMax ? Number(amountMax) : undefined,
  });
  const lister = (query: ReturnType<typeof currentQuery>) => (st: string[] | undefined, p: number, size: number) =>
    listTransactions({ ...query, status: st, page: p, pageSize: size });

  const load = async () => {
    // Jede neue Abfrage macht die vorherige ungültig: deren Ergebnis, Fehler und Ladeende werden verworfen.
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    setChecked([]);
    try {
      const query = currentQuery();
      if (!statuses && PROVEN_FILTERS.includes(status)) {
        // Filter nach geprüftem Status: über den Gesamtbestand der gespeicherten Vorschläge, nicht nur die aktuelle Seite.
        // Ohne erfolgreiche Prüfung gibt es einen Fehler – keine falsche 0 und kein falsches „sicher“.
        const set = await loadAllFiltered(lister(query), { region: region as any, status, statuses });
        if (seq !== loadSeq.current) return;
        setProven(set.proven); setRows(set.rows.slice(page * pageSize, (page + 1) * pageSize)); setCount(set.rows.length);
        return;
      }
      const res = await listTransactions({ ...query, status: status ? [status] : statuses, page, pageSize });
      if (seq !== loadSeq.current) return;
      // Bis die Prüfung vorliegt (und bei Lesefehler) gilt jeder gespeicherte Vorschlag als Einzelprüfung.
      setProven(null);
      setRows(res.rows); setCount(res.count);
      if (res.rows.some((r: any) => isSuggestion(r.status))) {
        loadProven(region as any).then(map => { if (seq === loadSeq.current) setProven(map); }).catch(() => undefined);
      }
    } catch (e: any) {
      if (seq !== loadSeq.current) return;
      setRows([]); setCount(0); setProven(null);
      const err = describeBankLoadError(e, 'GET /rest/v1/bank_transactions');
      setLoadError(err);
      toast.error(`${err.message} (${err.correlationId})`);
    }
    finally { if (seq === loadSeq.current) setLoading(false); }
  };

  const refresh = () => { clearProven(); return load(); };

  useEffect(() => {
    // Filter- oder Seitenwechsel: offenes Detail schließen und einen laufenden Export abbrechen – beides gehört zum alten Stand.
    setSelected(null); cancelExport.current = true;
    load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [region, accountId, search, direction, status, from, to, amountMin, amountMax, page, JSON.stringify(statuses)]);

  // Solange geladen wird oder das Laden fehlgeschlagen ist, gelten Liste, Zähler, Summen, Auswahl und Export als nicht vorhanden.
  const ready = !loading && !loadError;
  const busy = !ready || !!exporting;

  const sums = useMemo(() => ({
    income: rows.filter(r => Number(r.amount) > 0).reduce((s, r) => s + Number(r.amount), 0),
    expense: rows.filter(r => Number(r.amount) < 0).reduce((s, r) => s + Number(r.amount), 0),
  }), [rows]);

  const filterText = () => filterSummary({
    status: status || (statuses?.length ? statuses.join('/') : ''), direction,
    account: accounts.find(a => a.id === accountId)?.account_name ?? '', search, from, to, amountMin, amountMax,
  });

  /** Zeilen des gewählten Umfangs – vollständig oder gar nicht; bei Fehler oder Abbruch entsteht keine Datei. */
  const gather = async (): Promise<{ rows: any[]; proven: ProvenMap | null }> => {
    if (scope === 'seite') {
      const map = proven ?? (rows.some(r => isSuggestion(r.status)) ? await loadProven(region as any).catch(() => null) : null);
      return { rows, proven: map };
    }
    return loadAllFiltered(lister(currentQuery()), {
      region: region as any, status, statuses,
      onProgress: (done, total) => setExporting({ done, total }),
      cancelled: () => cancelExport.current,
    });
  };

  const runExport = async (ext: 'csv' | 'xlsx' | 'pdf') => {
    if (busy) return;
    const filter = filterText();
    cancelExport.current = false;
    setExporting({ done: 0, total: scope === 'alle' ? count : rows.length });
    try {
      const set = await gather();
      if (cancelExport.current) throw new ExportCancelled();
      if (!set.rows.length) { toast.error('Keine Daten zum Export'); return; }
      const name = exportFileName({ region: String(region), scope, rows: set.rows.length, ext, page });
      const info = `${SCOPE_LABEL[scope]} · ${set.rows.length} Buchungen · Filter: ${filter}`;
      if (ext === 'csv') {
        const blob = new Blob(['\uFEFF' + csvText(exportRecords(set.rows, set.proven))], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name; a.click();
        URL.revokeObjectURL(url);
      } else if (ext === 'xlsx') {
        const XLSX = await import('xlsx');
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRecords(set.rows, set.proven)), 'Buchungen');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
          ['Umfang', SCOPE_LABEL[scope]], ['Zeilen', set.rows.length], ['Filter', filter], ['Buchhaltung', String(region)], ['Erstellt', new Date().toLocaleString('de-DE')],
        ]), 'Export-Info');
        XLSX.writeFile(wb, name);
      } else {
        const { default: jsPDF } = await import('jspdf');
        const { default: autoTable } = await import('jspdf-autotable');
        const doc = new jsPDF({ orientation: 'landscape' });
        doc.setFontSize(13);
        doc.text(`${title} · Buchhaltung ${region}`, 14, 14);
        doc.setFontSize(8);
        doc.text(`${info} · erstellt ${new Date().toLocaleString('de-DE')}`.slice(0, 190), 14, 19);
        autoTable(doc, {
          startY: 23, styles: { fontSize: 7 },
          head: [['Datum', 'Name', 'Verwendungszweck', 'Betrag', 'Status', 'Score']],
          body: set.rows.map(r => [r.booking_date ?? '', r.sender_receiver_name ?? '', (r.purpose ?? '').slice(0, 70), fmt(Number(r.amount), r.currency), ...exportStatusCells(r, set.proven)]),
        });
        doc.save(name);
      }
      toast.success(`Export erstellt: ${info} · ${name}`);
    } catch (e: any) {
      if (e instanceof ExportCancelled) toast.info('Export abgebrochen – es wurde keine Datei erstellt.');
      else toast.error(`Export nicht möglich (${e?.message || 'unbekannter Fehler'}). Es wurde keine Datei erstellt, auch kein Teil-Export.`);
    } finally { setExporting(null); }
  };

  const toggle = (id: string) =>
    setChecked(c => c.includes(id) ? c.filter(x => x !== id) : [...c, id]);

  const removeSelected = async () => {
    if (!checked.length) return;
    if (!window.confirm(`${checked.length} Buchung(en) endgültig löschen? Zugehörige Zuordnungen und Rücklastschriften werden ebenfalls entfernt.`)) return;
    setDeleting(true);
    try {
      await deleteTransactions(checked);
      toast.success(`${checked.length} Buchung(en) gelöscht`);
      if (selected && checked.includes(selected.id)) setSelected(null);
      await load();
    } catch (e: any) { toast.error(e.message); }
    finally { setDeleting(false); }
  };

  return (
    <div className="space-y-4">
      {loadError && <BankLoadErrorPanel error={loadError} onRetry={load} />}
      {accountsError && !loadError && <BankLoadErrorPanel error={accountsError} />}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">{title}</CardTitle>
            {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={loading || !!exporting} onClick={refresh}><RefreshCw className="w-3.5 h-3.5 mr-1" />Aktualisieren</Button>
            <select aria-label="Exportumfang" className="h-9 rounded-md border border-border bg-background px-2 text-xs" value={scope} disabled={!!exporting} onChange={e => setScope(e.target.value as ExportScope)}>
              <option value="alle">Export: {SCOPE_LABEL.alle}{ready ? ` (${count})` : ''}</option>
              <option value="seite">Export: {SCOPE_LABEL.seite}{ready ? ` (${rows.length})` : ''}</option>
            </select>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => runExport('csv')}><FileDown className="w-3.5 h-3.5 mr-1" />CSV</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => runExport('xlsx')}><FileDown className="w-3.5 h-3.5 mr-1" />Excel</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => runExport('pdf')}><FileDown className="w-3.5 h-3.5 mr-1" />PDF</Button>
            {canDelete && (
              <Button size="sm" variant="destructive" disabled={!checked.length || deleting || busy} onClick={removeSelected}>
                {deleting ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Trash2 className="w-3.5 h-3.5 mr-1" />}
                Löschen{checked.length ? ` (${checked.length})` : ''}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2 top-3 text-muted-foreground" />
              <Input className="pl-8" placeholder="Suche: Auftragsnr., Rechnungsnr., Kundenname, IBAN, Verwendungszweck" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={accountId} onChange={e => setAccountId(e.target.value)}>
              <option value="">Alle Bankkonten</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.bank_name} · {a.account_name}</option>)}
            </select>
            <select className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={direction} onChange={e => setDirection(e.target.value as any)}>
              <option value="">Eingang &amp; Ausgang</option>
              <option value="eingang">Nur Zahlungseingänge</option>
              <option value="ausgang">Nur Zahlungsausgänge</option>
            </select>
            {!statuses && (
              <select className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">Alle Status</option>
                {['offen', 'sicher', 'vorschlag', 'einzelpruefung', 'verbucht', 'zurueckgestellt', 'ignoriert', 'dublette'].map(s => <option key={s} value={s}>{s === 'einzelpruefung' ? 'Einzelprüfung' : s}</option>)}
              </select>
            )}
            <Input type="date" value={from} onChange={e => setFrom(e.target.value)} />
            <Input type="date" value={to} onChange={e => setTo(e.target.value)} />
            <Input type="number" step="0.01" placeholder="Betrag von" value={amountMin} onChange={e => setAmountMin(e.target.value)} />
            <Input type="number" step="0.01" placeholder="Betrag bis" value={amountMax} onChange={e => setAmountMax(e.target.value)} />
          </div>

          {exporting && (
            <div role="status" data-testid="export-progress" className="flex flex-wrap items-center gap-3 rounded-md border border-border p-2 text-xs">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Export wird vorbereitet ({SCOPE_LABEL[scope]}): {exporting.done} von {exporting.total} Buchungen gelesen …</span>
              <Button size="sm" variant="outline" onClick={() => { cancelExport.current = true; }}>Abbrechen</Button>
            </div>
          )}
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground" data-testid="list-summary">
            {loading && <span>Buchungen werden geladen …</span>}
            {!loading && loadError && <span className="text-destructive">Buchungen konnten nicht geladen werden – es werden keine Zahlen angezeigt.</span>}
            {ready && (
              <>
                <span>{count} Buchungen</span>
                <span className="text-emerald-500">Eingänge (Seite): {fmt(sums.income)}</span>
                <span className="text-red-500">Ausgänge (Seite): {fmt(sums.expense)}</span>
              </>
            )}
          </div>

          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <thead className="bg-muted/40"><tr className="text-left">
                {canDelete && (
                  <th className="p-2 w-8">
                    <input type="checkbox" aria-label="Alle auswählen"
                      disabled={!ready}
                      checked={ready && !!rows.length && checked.length === rows.length}
                      onChange={e => setChecked(e.target.checked ? rows.map(r => r.id) : [])} />
                  </th>
                )}
                <th className="p-2">Datum</th><th className="p-2">Bankkonto</th><th className="p-2">Kundenname</th>
                <th className="p-2">Verwendungszweck</th><th className="p-2 text-right">Betrag</th>
                <th className="p-2">Status</th><th className="p-2">Hinweis</th>
              </tr></thead>
              <tbody>
                {loading && <tr><td colSpan={canDelete ? 8 : 7} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>}
                {!loading && loadError && <tr><td colSpan={canDelete ? 8 : 7} className="p-6 text-center text-destructive">Die Buchungen konnten nicht geladen werden. Bitte „Aktualisieren“ wählen.</td></tr>}
                {ready && !rows.length && <tr><td colSpan={canDelete ? 8 : 7} className="p-6 text-center text-muted-foreground">Keine Buchungen gefunden.</td></tr>}
                {ready && rows.map(r => (
                  <tr key={r.id} className="border-t border-border hover:bg-muted/30 cursor-pointer" onClick={() => setSelected(r)}>
                    {canDelete && (
                      <td className="p-2" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label="Buchung auswählen"
                          checked={checked.includes(r.id)} onChange={() => toggle(r.id)} />
                      </td>
                    )}
                    <td className="p-2 whitespace-nowrap">{r.booking_date}</td>
                    <td className="p-2 whitespace-nowrap">{r.bank_accounts?.bank_name ?? '–'}</td>
                    <td className="p-2">{r.sender_receiver_name ?? '–'}</td>
                    <td className="p-2 max-w-sm truncate" title={r.purpose ?? ''}>{r.purpose ?? '–'}</td>
                    <td className={`p-2 text-right font-medium ${Number(r.amount) < 0 ? 'text-red-500' : 'text-emerald-500'}`}>{fmt(Number(r.amount), r.currency)}</td>
                    <td className="p-2">{(() => { const p = displayStatus(r, proven); return <BankStatusBadge status={p.status} score={p.score} note={p.note} />; })()}</td>
                    <td className="p-2 space-x-1">
                      {r.is_duplicate && <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30">Dublette</Badge>}
                      {r.is_return_debit && <Badge className="bg-red-500/15 text-red-500 border-red-500/30">Rücklastschrift</Badge>}
                      {isManualEntryWithoutAccount(r) && <Badge className="bg-muted text-muted-foreground border-border">{MANUAL_ENTRY_LABEL}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span>{ready ? `Seite ${page + 1} von ${Math.max(1, Math.ceil(count / pageSize))}` : 'Seite –'}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!ready || page === 0} onClick={() => setPage(p => p - 1)}>Zurück</Button>
              <Button size="sm" variant="outline" disabled={!ready || (page + 1) * pageSize >= count} onClick={() => setPage(p => p + 1)}>Weiter</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <TxDetailPanel tx={ready ? selected : null} region={region as any} onClose={() => setSelected(null)} onChanged={refresh} />
    </div>
  );
}
