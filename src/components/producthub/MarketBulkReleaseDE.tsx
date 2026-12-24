import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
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
  BULK_MAX, MARKET_LABELS, OUTCOME_LABELS, blockReasons, exportHint, exportHintText, bulkApi, bulkArgs, bulkErrors, emptyBulkFilter, emptyBulkForm, filterRows, groupsOf,
  reasonText, selectable, syncWithRetry, type BulkFilter, type BulkForm, type BulkResponse, type BulkRow, type SyncReport,
} from '@/lib/producthub/marketBulk';
import { productStatusLabel } from '@/components/producthub/ProductHubWorkspace';

type Api = typeof bulkApi;
const selectClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm';
const yesNo = (ok: boolean, yes: string, no: string) => <Badge variant={ok ? 'outline' : 'destructive'}>{ok ? yes : no}</Badge>;
const loadError = (message: string) => (message === 'forbidden' ? 'Nur aktive Super Admins mit Deutschland-Zuordnung dürfen Marktfreigaben verwalten.' : `Übersicht nicht verfügbar: ${message}`);

export function MarketBulkReleaseDE({ canManage, api = bulkApi, onDone, retryWait }: { canManage: boolean; api?: Api; onDone?: () => void; retryWait?: (ms: number) => Promise<unknown> }) {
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
  const [step, setStep] = useState<'select' | 'evidence' | 'result'>('select');
  const [filter, setFilter] = useState<BulkFilter>(emptyBulkFilter);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<BulkForm>(emptyBulkForm);
  const [response, setResponse] = useState<BulkResponse | null>(null);
  const [sync, setSync] = useState<SyncReport | 'running' | null>(null);
  const query = useQuery({ queryKey: ['ph-market-bulk-de'], queryFn: api.overview, retry: false });
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const byId = useMemo(() => new Map(rows.map(row => [row.product_id, row])), [rows]);
  const filtered = useMemo(() => filterRows(rows, filter), [rows, filter]);
  const eligibleFiltered = useMemo(() => filtered.filter(selectable), [filtered]);
  const selected = useMemo(() => rows.filter(row => picked.has(row.product_id) && selectable(row)), [rows, picked]);
  const errors = bulkErrors(selected, form);
  const patch = (next: Partial<BulkForm>) => setForm(current => ({ ...current, ...next }));

  const runSync = async () => { setSync('running'); setSync(await syncWithRetry(api.sync, 3, retryWait)); };
  const release = useMutation({
    mutationFn: () => { if (errors.length) throw Error(errors[0]); return api.release(bulkArgs(selected, form)); },
    onSuccess: async result => {
      setResponse(result); setStep('result');
      await Promise.all([client.invalidateQueries({ queryKey: ['ph-market-bulk-de'] }), client.invalidateQueries({ queryKey: ['ph-market-release'] })]);
      if (result.granted > 0) await runSync(); else setSync(null);
      onDone?.();
    },
  });
  const toggle = (row: BulkRow, on: boolean) => setPicked(current => { const next = new Set(current); if (on) next.add(row.product_id); else next.delete(row.product_id); return next; });
  const retryFailed = () => { setPicked(new Set((response?.results ?? []).filter(r => r.outcome === 'failed').map(r => r.product_id))); setForm(current => ({ ...current, confirmed: false, priceConfirmed: false })); setResponse(null); setSync(null); release.reset(); setStep('select'); };

  return <Dialog open onOpenChange={next => { if (!next && !release.isPending) onClose(); }}>
    <DialogContent className="max-h-[92vh] max-w-6xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Sammelfreigabe Deutschland</DialogTitle>
        <DialogDescription>Erteilt die dokumentierte Marktfreigabe für Deutschland (DE) für mehrere Geräte. Website-Veröffentlichung, CE/MDR und Preise ersetzen keinen Nachweis. Sperren, Widerrufe und bereits erteilte Freigaben werden nicht überschrieben; Preise werden nie geändert.</DialogDescription>
      </DialogHeader>

      {query.isPending && <p>Geräte werden geladen …</p>}
      {query.error && <p role="alert">{loadError(query.error.message)}</p>}

      {step === 'select' && !query.isPending && !query.error && <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div><Label htmlFor="bulk-q">Suche</Label><Input id="bulk-q" value={filter.q} placeholder="Name, Kennung, Gruppe" onChange={e => setFilter({ ...filter, q: e.target.value })} /></div>
          <div className="flex flex-col"><Label htmlFor="bulk-group">Produktgruppe</Label><select id="bulk-group" className={selectClass} value={filter.group} onChange={e => setFilter({ ...filter, group: e.target.value })}><option value="all">Alle Gruppen</option>{groupsOf(rows).map(group => <option key={group} value={group}>{group}</option>)}</select></div>
          <div className="flex flex-col"><Label htmlFor="bulk-market">Marktstatus DE</Label><select id="bulk-market" className={selectClass} value={filter.market} onChange={e => setFilter({ ...filter, market: e.target.value as BulkFilter['market'] })}><option value="all">Alle</option><option value="none">Keine Freigabe</option><option value="draft">Entwurf</option><option value="granted">Erteilt</option><option value="blocked">Gesperrt</option></select></div>
          <div className="flex flex-col"><Label htmlFor="bulk-eligible">Freigabefähigkeit</Label><select id="bulk-eligible" className={selectClass} value={filter.eligible} onChange={e => setFilter({ ...filter, eligible: e.target.value as BulkFilter['eligible'] })}><option value="all">Alle</option><option value="eligible">Nur freigabefähige</option><option value="blocked">Nur blockierte</option></select></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" disabled={!eligibleFiltered.length || eligibleFiltered.length > BULK_MAX} onClick={() => setPicked(new Set([...picked, ...eligibleFiltered.map(row => row.product_id)]))}>Alle {eligibleFiltered.length} gefilterten freigabefähigen Geräte auswählen</Button>
          <Button size="sm" variant="ghost" disabled={!picked.size} onClick={() => setPicked(new Set())}>Auswahl aufheben</Button>
          <p className="text-sm" role="status">{selected.length} ausgewählt · {filtered.length} von {rows.length} Geräten angezeigt · {filtered.length - eligibleFiltered.length} blockiert</p>
        </div>
        <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
          <Table>
            <TableHeader><TableRow><TableHead className="w-10" /><TableHead>Gerät</TableHead><TableHead>Produktgruppe</TableHead><TableHead>Status</TableHead><TableHead>Commerce</TableHead><TableHead>Prüfstatus</TableHead><TableHead>Bilder</TableHead><TableHead>DE-Preis</TableHead><TableHead>Marktstatus DE</TableHead><TableHead>Blockierung / Hinweis</TableHead></TableRow></TableHeader>
            <TableBody>
              {!filtered.length && <TableRow><TableCell colSpan={10} className="py-8 text-center text-muted-foreground">Keine Geräte für diese Filter.</TableCell></TableRow>}
              {filtered.map(row => { const reasons = blockReasons(row); return <TableRow key={row.product_id}>
                <TableCell><Checkbox aria-label={`${row.name} auswählen`} disabled={reasons.length > 0} checked={picked.has(row.product_id) && !reasons.length} onCheckedChange={value => toggle(row, value === true)} /></TableCell>
                <TableCell><Link to={`/product-hub/geraete/${row.product_id}?tab=marktfreigaben`} className="text-primary hover:underline">{row.name}</Link><div className="text-xs text-muted-foreground">{row.alix_product_id ?? '—'}</div></TableCell>
                <TableCell className="text-xs">{row.product_group || '—'}</TableCell>
                <TableCell><Badge variant="outline">{productStatusLabel(row.master_status)}</Badge></TableCell>
                <TableCell>{yesNo(row.commerce_online, 'Ein', 'Aus')}</TableCell>
                <TableCell>{yesNo(row.compliance_approved, 'Genehmigt', row.compliance_present ? 'Nicht genehmigt' : 'Fehlt')}</TableCell>
                <TableCell>{row.images}</TableCell>
                <TableCell className="text-xs">{row.price_public_eur ? (row.price_confirmed ? 'Öffentlich (EUR), bestätigt' : 'Öffentlich (EUR)') : row.price_present ? 'Nicht öffentlich/eindeutig → Anfrage' : 'Kein DE-Preis → Anfrage'}</TableCell>
                <TableCell className="text-xs">{row.market_status ? `${MARKET_LABELS[row.market_status]} · V${row.market_version}` : 'Keine Freigabe'}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{reasons.length ? reasonText(reasons.join(',')) : exportHintText(exportHint(row)) || 'Keine'}</TableCell>
              </TableRow>; })}
            </TableBody>
          </Table>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button disabled={!selected.length} onClick={() => setStep('evidence')}>Weiter mit {selected.length} Geräten</Button></DialogFooter>
      </div>}

      {step === 'evidence' && <div className="space-y-4">
        <section aria-label="Vorschau" className="rounded-md border border-border p-3 text-sm">
          <p className="font-medium">{selected.length} Geräte erhalten die Marktfreigabe Deutschland (DE).</p>
          <p className="mt-1 max-h-24 overflow-auto text-muted-foreground">{selected.map(row => row.name).join(' · ')}</p>
          {selected.some(row => exportHint(row)) && <p role="note" className="mt-2 text-destructive">{selected.filter(row => exportHint(row)).length} davon ohne genehmigte Prüfung (Compliance): Die Freigabe wird gespeichert und protokolliert, aber erst nach genehmigter Prüfung an Commerce/Beauty übertragen.</p>}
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

      {step === 'result' && response && <div className="space-y-4">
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
