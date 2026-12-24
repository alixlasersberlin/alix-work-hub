import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  OUTCOME_LABELS, blockReasons, exportHintText, bulkApi, bulkArgs, bulkErrors, emptyBulkFilter, emptyBulkForm, filterRows, normalizeRow,
  reasonText, syncWithRetry, type BulkFilter, type BulkForm, type BulkResponse, type SyncReport,
} from '@/lib/producthub/marketBulk';
import { emptyPriceForm, liveExport, priceApi, priceArgs, priceBlockReasons, priceErrors, type PriceForm, type PriceResponse } from '@/lib/producthub/marketBulkPrice';
import { MarketBulkTable } from '@/components/producthub/MarketBulkTable';
import { MarketSyncStatus } from '@/components/producthub/MarketSyncStatus';
import { PriceEvidenceStep, PriceResultStep } from '@/components/producthub/MarketBulkPriceSteps';

type Api = typeof bulkApi & typeof priceApi;
type Action = 'release' | 'price';
const defaultApi: Api = { ...bulkApi, ...priceApi };
const NOUNS = {
  release: { selectAll: (count: number) => `Alle ${count} gefilterten freigabefähigen Geräte auswählen`, eligible: 'Freigabefähigkeit', next: (count: number) => `Weiter mit ${count} Geräten` },
  price: { selectAll: (count: number) => `Alle ${count} gefilterten bestätigungsfähigen Preise auswählen`, eligible: 'Preis bestätigungsfähig', next: (count: number) => `Weiter mit ${count} Preisen` },
};
const loadError = (message: string) => (message === 'forbidden' ? 'Nur aktive Super Admins mit Deutschland-Zuordnung dürfen Marktfreigaben verwalten.' : `Übersicht nicht verfügbar: ${message}`);

export function MarketBulkReleaseDE({ canManage, api = defaultApi, onDone, retryWait }: { canManage: boolean; api?: Api; onDone?: () => void; retryWait?: (ms: number) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" variant="outline" disabled={!canManage} title={canManage ? undefined : 'Nur aktive Super Admins mit Deutschland-Zuordnung'} onClick={() => setOpen(true)}>
      <ShieldCheck className="mr-2 h-4 w-4" />Sammelfreigabe Deutschland
    </Button>
    {open && canManage && <BulkDialog api={api} onClose={() => setOpen(false)} onDone={onDone} retryWait={retryWait} />}
  </>;
}

function BulkDialog({ api, onClose, onDone, retryWait }: { api: Api; onClose: () => void; onDone?: () => void; retryWait?: (ms: number) => Promise<unknown> }) {
  const client = useQueryClient();
  const [action, setAction] = useState<Action>('release');
  const [step, setStep] = useState<'select' | 'evidence' | 'result'>('select');
  const [filter, setFilter] = useState<BulkFilter>(emptyBulkFilter);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<BulkForm>(emptyBulkForm);
  const [priceForm, setPriceForm] = useState<PriceForm>(emptyPriceForm);
  const [response, setResponse] = useState<BulkResponse | null>(null);
  const [priceResponse, setPriceResponse] = useState<PriceResponse | null>(null);
  const [sync, setSync] = useState<SyncReport | 'running' | null>(null);
  const query = useQuery({ queryKey: ['ph-market-bulk-de'], queryFn: api.overview, retry: false });
  const status = useQuery({ queryKey: ['ph-market-sync-status'], queryFn: () => api.status(), retry: false, enabled: typeof api.status === 'function' });
  const rows = useMemo(() => (query.data ?? []).map(normalizeRow), [query.data]);
  const byId = useMemo(() => new Map(rows.map(row => [row.product_id, row])), [rows]);
  const live = useMemo(() => liveExport(status.error ? null : status.data), [status.data, status.error]);
  const reasonsOf = action === 'release' ? blockReasons : priceBlockReasons;
  const filtered = useMemo(() => filterRows(rows, filter, row => reasonsOf(row).length === 0), [rows, filter, reasonsOf]);
  const selected = useMemo(() => rows.filter(row => picked.has(row.product_id) && reasonsOf(row).length === 0), [rows, picked, reasonsOf]);
  const errors = bulkErrors(selected, form);
  const priceProblems = priceErrors(selected, priceForm);
  const patch = (next: Partial<BulkForm>) => setForm(current => ({ ...current, ...next }));

  // Genau ein gezielter Abgleich je Vorgang (höchstens drei Versuche); danach wird der geprüfte Stand neu gelesen.
  const runSync = async () => { setSync('running'); setSync(await syncWithRetry(api.sync, 3, retryWait)); if (typeof api.status === 'function') await status.refetch(); };
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['ph-market-bulk-de'] }), client.invalidateQueries({ queryKey: ['ph-market-release'] })]);
  const confirm = useMutation({
    mutationFn: () => { if (priceProblems.length) throw Error(priceProblems[0]); return api.confirmPrices(priceArgs(selected, priceForm)); },
    onSuccess: async result => {
      setPriceResponse(result); setStep('result');
      await refresh();
      if (result.confirmed > 0) await runSync(); else setSync(null);
      onDone?.();
    },
  });
  const switchAction = (next: Action) => { if (next === action || release.isPending || confirm.isPending) return; setAction(next); setPicked(new Set()); setStep('select'); setResponse(null); setPriceResponse(null); setSync(null); release.reset(); confirm.reset(); setFilter(current => ({ ...current, eligible: 'all' })); };
  const release = useMutation({
    mutationFn: () => { if (errors.length) throw Error(errors[0]); return api.release(bulkArgs(selected, form)); },
    onSuccess: async result => {
      setResponse(result); setStep('result');
      await refresh();
      if (result.granted > 0) await runSync(); else setSync(null);
      onDone?.();
    },
  });
  const retryFailedPrices = () => { setPicked(new Set((priceResponse?.results ?? []).filter(r => r.outcome === 'failed').map(r => r.product_id))); setPriceForm(current => ({ ...current, confirmed: false, transfer: false })); setPriceResponse(null); setSync(null); confirm.reset(); setStep('select'); };
  const retryFailed = () => { setPicked(new Set((response?.results ?? []).filter(r => r.outcome === 'failed').map(r => r.product_id))); setForm(current => ({ ...current, confirmed: false, priceConfirmed: false })); setResponse(null); setSync(null); release.reset(); setStep('select'); };

  return <Dialog open onOpenChange={next => { if (!next && !release.isPending && !confirm.isPending) onClose(); }}>
    <DialogContent className="max-h-[92vh] max-w-[min(96vw,1500px)] grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Sammelfreigabe Deutschland</DialogTitle>
        <DialogDescription>Erteilt die dokumentierte Marktfreigabe für Deutschland (DE) für mehrere Geräte oder bestätigt bereits gespeicherte deutsche Preise für erteilte Freigaben. Website-Veröffentlichung, CE/MDR und Preise ersetzen keinen Nachweis. Sperren, Widerrufe und bereits erteilte Freigaben werden nicht überschrieben; Preise werden nie geändert.</DialogDescription>
      </DialogHeader>

      <MarketSyncStatus status={status.data} loading={status.isLoading} error={status.error ? status.error.message : null} sync={step === 'result' ? null : sync} onRefresh={() => { void status.refetch(); }} onSync={() => { void runSync(); }} />
      {step === 'select' && <div role="group" aria-label="Sammelaktion" className="flex flex-wrap gap-2">
        <Button size="sm" variant={action === 'release' ? 'default' : 'outline'} aria-pressed={action === 'release'} onClick={() => switchAction('release')}>Marktfreigabe erteilen</Button>
        <Button size="sm" variant={action === 'price' ? 'default' : 'outline'} aria-pressed={action === 'price'} onClick={() => switchAction('price')}>Deutsche Preise bestätigen</Button>
        <p className="basis-full text-sm text-muted-foreground">{action === 'release' ? 'Auswählbar sind Geräte ohne erteilte oder gesperrte Marktfreigabe, deren Master veröffentlicht und deren ALIX Commerce eingeschaltet ist.' : 'Auswählbar sind nur Geräte mit bereits erteilter, gültiger Marktfreigabe und einem gespeicherten, öffentlich gekennzeichneten eindeutigen EUR-Preis ohne aktuelle Bestätigung. Die Marktfreigabe selbst bleibt unverändert.'}</p>
      </div>}

      {query.isPending && <p>Geräte werden geladen …</p>}
      {query.error && <p role="alert">{loadError(query.error.message)}</p>}

      {step === 'select' && !query.isPending && !query.error && <div className="space-y-4">
        <MarketBulkTable rows={rows} filtered={filtered} selectedCount={selected.length} filter={filter} setFilter={setFilter} picked={picked} setPicked={setPicked} reasonsOf={reasonsOf} live={live} noun={NOUNS[action]} />
        <DialogFooter><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button disabled={!selected.length} onClick={() => setStep('evidence')}>{NOUNS[action].next(selected.length)}</Button></DialogFooter>
      </div>}

      {step === 'evidence' && action === 'price' && <PriceEvidenceStep selected={selected} form={priceForm} patch={next => setPriceForm(current => ({ ...current, ...next }))} errors={priceProblems} pending={confirm.isPending} error={confirm.error?.message} onBack={() => setStep('select')} onSubmit={() => confirm.mutate()} />}
      {step === 'result' && action === 'price' && priceResponse && <PriceResultStep response={priceResponse} nameOf={id => byId.get(id)?.name ?? id} sync={sync} onRetrySync={() => { void runSync(); }} onRetryFailed={retryFailedPrices} onClose={onClose} />}

      {step === 'evidence' && action === 'release' && <div className="space-y-4">
        <section aria-label="Vorschau" className="rounded-md border border-border p-3 text-sm">
          <p className="font-medium">{selected.length} Geräte erhalten die Marktfreigabe Deutschland (DE).</p>
          <p className="mt-1 max-h-24 overflow-auto text-muted-foreground">{selected.map(row => row.name).join(' · ')}</p>
          <p role="note" className="mt-2 text-muted-foreground">Die Compliance-Prüfsperre ist abgeschaltet. Dokumentierte Marktfreigabe, Gültigkeit, Master-/Commerce-Sperren und Preisnachweise bleiben erforderlich.</p>
        </section>
        <div><Label htmlFor="bulk-evidence">Gemeinsamer interner Nachweis</Label><Textarea id="bulk-evidence" maxLength={4000} value={form.evidence} onChange={e => patch({ evidence: e.target.value })} /></div>
        <div className="flex items-center gap-2"><Checkbox id="bulk-individual" checked={form.useIndividual} onCheckedChange={value => patch({ useIndividual: value === true })} /><Label htmlFor="bulk-individual">Individuelle Nachweise je Gerät erfassen (leer = gemeinsamer Nachweis)</Label></div>
        {form.useIndividual && <div className="max-h-56 space-y-2 overflow-auto rounded-md border border-border p-3">{selected.map(row => <div key={row.product_id} className="grid gap-2 md:grid-cols-[1fr_2fr]"><Label htmlFor={`bulk-ev-${row.product_id}`} className="text-sm">{row.name}</Label><div className="space-y-2"><Input id={`bulk-ev-${row.product_id}`} aria-label={`Nachweis für ${row.name}`} maxLength={4000} value={form.individual[row.product_id] ?? ''} onChange={e => patch({ individual: { ...form.individual, [row.product_id]: e.target.value } })} />{form.price && row.price_public_eur && <Input aria-label={`Preisnachweis für ${row.name}`} placeholder="Eigener Preisnachweis (optional)" maxLength={4000} value={form.priceIndividual[row.product_id] ?? ''} onChange={e => patch({ priceIndividual: { ...form.priceIndividual, [row.product_id]: e.target.value } })} />}</div></div>)}</div>}
        <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="bulk-from">Gültig von (UTC)</Label><Input id="bulk-from" type="datetime-local" value={form.from} onChange={e => patch({ from: e.target.value })} /></div><div><Label htmlFor="bulk-until">Gültig bis (UTC, optional)</Label><Input id="bulk-until" type="datetime-local" value={form.until} onChange={e => patch({ until: e.target.value })} /></div></div>
        <div className="flex items-start gap-2"><Checkbox id="bulk-confirm" className="mt-1" checked={form.confirmed} onCheckedChange={value => patch({ confirmed: value === true })} /><Label htmlFor="bulk-confirm">Ich bestätige, dass der dokumentierte Nachweis jedes der {selected.length} ausgewählten Geräte abdeckt.</Label></div>

        <section aria-label="Preisbestätigung" className="space-y-3 rounded-md border border-border p-3">
          <div className="flex items-start gap-2"><Checkbox id="bulk-price" className="mt-1" checked={form.price} onCheckedChange={value => patch({ price: value === true, priceConfirmed: false })} /><Label htmlFor="bulk-price">Zusätzlich vorhandene öffentliche EUR-Preise für Deutschland bestätigen (optional)</Label></div>
          <p className="text-sm text-muted-foreground">Keine Preiseingabe und keine Preisänderung. Bestätigt wird nur der gespeicherte, eindeutig öffentliche EUR-Preis; {selected.filter(row => row.price_public_eur).length} der {selected.length} ausgewählten Geräte haben einen solchen Preis. Alle anderen bleiben „Anfrage“. Nichts wird dadurch öffentlich geschaltet.</p>
          {form.price && <>
            <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="bulk-price-from">Preis gültig von (UTC)</Label><Input id="bulk-price-from" type="datetime-local" value={form.priceFrom} onChange={e => patch({ priceFrom: e.target.value })} /></div><div><Label htmlFor="bulk-price-until">Preis gültig bis (UTC, optional)</Label><Input id="bulk-price-until" type="datetime-local" value={form.priceUntil} onChange={e => patch({ priceUntil: e.target.value })} /></div></div>
            <div><Label htmlFor="bulk-price-evidence">Gemeinsamer interner Preisnachweis</Label><Textarea id="bulk-price-evidence" maxLength={4000} value={form.priceEvidence} onChange={e => patch({ priceEvidence: e.target.value })} /></div>
            <div className="flex items-start gap-2"><Checkbox id="bulk-price-confirm" className="mt-1" checked={form.priceConfirmed} onCheckedChange={value => patch({ priceConfirmed: value === true })} /><Label htmlFor="bulk-price-confirm">Ich bestätige, dass der Preisnachweis jeden bestätigten Preis abdeckt.</Label></div>
          </>}
        </section>

        {errors.length > 0 && <ul aria-label="Offene Angaben" className="list-disc space-y-1 pl-5 text-sm text-destructive">{errors.map(error => <li key={error}>{error}</li>)}</ul>}
        {release.error && <p role="alert">Nicht ausgeführt: {reasonText(release.error.message) || release.error.message}</p>}
        <DialogFooter><Button variant="outline" disabled={release.isPending} onClick={() => setStep('select')}>Zurück</Button><Button disabled={errors.length > 0 || release.isPending} onClick={() => release.mutate()}>{release.isPending ? 'Freigabe läuft …' : `${selected.length} Geräte für Deutschland freigeben`}</Button></DialogFooter>
      </div>}

      {step === 'result' && action === 'release' && response && <div className="space-y-4">
        <p role="status" className="text-sm font-medium">{response.granted} freigegeben · {response.unchanged} unverändert · {response.skipped} übersprungen · {response.failed} fehlgeschlagen (von {response.requested})</p>
        {response.granted > 0 && response.failed + response.skipped > 0 && <p className="text-sm">Teilerfolg: Die freigegebenen Geräte sind gespeichert und protokolliert; die übrigen wurden nicht verändert.</p>}
        <p role="status" className="text-sm">{sync === 'running' ? 'Signierter Marktabgleich läuft …' : sync ? (sync.ok ? `${sync.message} (Versuch ${sync.attempts})` : `Gespeichert; Marktabgleich nach ${sync.attempts} Versuchen nicht bestätigt: ${sync.message}`) : 'Kein Marktabgleich nötig, da nichts geändert wurde.'}</p>
        <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
          <Table>
            <TableHeader><TableRow><TableHead>Gerät</TableHead><TableHead>Ergebnis</TableHead><TableHead>Grund</TableHead><TableHead>Preis bestätigt</TableHead></TableRow></TableHeader>
            <TableBody>{response.results.map(result => <TableRow key={result.product_id}>
              <TableCell>{byId.get(result.product_id)?.name ?? result.product_id}</TableCell>
              <TableCell><Badge variant={result.outcome === 'failed' ? 'destructive' : 'outline'}>{OUTCOME_LABELS[result.outcome] ?? result.outcome}</Badge></TableCell>
              <TableCell className="text-xs">{reasonText(result.reason) || exportHintText(result.export_blocked) || '—'}</TableCell>
              <TableCell className="text-xs">{result.price_confirmed ? 'Ja' : 'Nein'}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </div>
        <DialogFooter>
          {sync && sync !== 'running' && !sync.ok && <Button variant="outline" onClick={runSync}>Marktabgleich erneut versuchen</Button>}
          {response.failed > 0 && <Button variant="outline" disabled={sync === 'running'} onClick={retryFailed}>Fehlgeschlagene erneut auswählen</Button>}
          <Button disabled={sync === 'running'} onClick={onClose}>Schließen</Button>
        </DialogFooter>
      </div>}
    </DialogContent>
  </Dialog>;
}
