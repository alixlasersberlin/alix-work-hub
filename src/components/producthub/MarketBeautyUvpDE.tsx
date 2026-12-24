import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Tag } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BULK_MAX, MARKET_LABELS, bulkApi, syncWithRetry, type SyncReport } from '@/lib/producthub/marketBulk';
import { formatUTC, priceApi, suggestWindow } from '@/lib/producthub/marketBulkPrice';
import {
  BEAUTY_CHANNEL_LABELS, UVP_OUTCOME_LABELS, emptyUvpFilter, emptyUvpForm, filterUvpRows, liveUvp, uvpApi, uvpArgs, uvpBlockReasons, uvpErrors, uvpExportView, uvpProofText,
  uvpExportArgs, uvpReasonText, uvpSetArgs, uvpSetErrors, uvpText, type UvpAction, type UvpFilter, type UvpForm, type UvpResponse, type UvpRow,
} from '@/lib/producthub/marketUvp';
import { MarketSyncStatus } from '@/components/producthub/MarketSyncStatus';

type Api = typeof uvpApi & Pick<typeof bulkApi, 'sync'> & Pick<typeof priceApi, 'status'>;
const defaultApi: Api = { ...uvpApi, sync: bulkApi.sync, status: priceApi.status };
const selectClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm';
const toneClass = { ok: 'text-foreground', warn: 'text-destructive', off: 'text-muted-foreground' } as const;
const loadError = (message: string) => (message === 'forbidden' ? 'Nur aktive Super Admins mit Deutschland-Zuordnung dürfen die UVP-Anzeige verwalten.' : `Übersicht nicht verfügbar: ${message}`);
const ACTION_TEXT: Record<UvpAction, { title: string; confirm: string; submit: string }> = {
  exclude: { title: 'Für den Beauty Shop ausschließen', confirm: 'Ich schließe dieses Gerät ausdrücklich nur für den Beauty Shop Deutschland aus. Der Datensatz, seine Marktfreigabe und ALIX Commerce bleiben unverändert.', submit: 'Ausschluss speichern' },
  clear: { title: 'Bestätigung bzw. Ausschluss zurückziehen', confirm: 'Ich ziehe die UVP-Bestätigung bzw. den Ausschluss für dieses Gerät zurück. Danach wird keine UVP übertragen, bis sie neu bestätigt ist.', submit: 'Zurückziehen' },
};

/** Getrennter Einstieg: bestätigt nur die Anzeige bereits gespeicherter deutscher UVPs im Beauty Shop; Marktfreigaben und Preise bleiben unberührt. */
export function MarketBeautyUvpDE({ canManage, api = defaultApi, retryWait }: { canManage: boolean; api?: Api; retryWait?: (ms: number) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" variant="outline" disabled={!canManage} title={canManage ? undefined : 'Nur aktive Super Admins mit Deutschland-Zuordnung'} onClick={() => setOpen(true)}>
      <Tag className="mr-2 h-4 w-4" />UVP Beauty Shop Deutschland
    </Button>
    {open && canManage && <UvpDialog api={api} onClose={() => setOpen(false)} retryWait={retryWait} />}
  </>;
}

function UvpDialog({ api, onClose, retryWait }: { api: Api; onClose: () => void; retryWait?: (ms: number) => Promise<unknown> }) {
  const client = useQueryClient();
  const [step, setStep] = useState<'select' | 'evidence' | 'result'>('select');
  const [filter, setFilter] = useState<UvpFilter>(emptyUvpFilter);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<UvpForm>(emptyUvpForm);
  const [response, setResponse] = useState<UvpResponse | null>(null);
  const [sync, setSync] = useState<SyncReport | 'running' | null>(null);
  const [target, setTarget] = useState<{ row: UvpRow; action: UvpAction } | null>(null);
  const [switching, setSwitching] = useState(false);
  const [reason, setReason] = useState('');
  const [agreed, setAgreed] = useState(false);
  const query = useQuery({ queryKey: ['ph-market-uvp-de'], queryFn: api.overview, retry: false });
  const status = useQuery({ queryKey: ['ph-market-sync-status'], queryFn: () => api.status(), retry: false });
  const exportState = useQuery({ queryKey: ['ph-market-uvp-export'], queryFn: api.exportState, retry: false });
  const exportOn = exportState.data?.enabled === true;
  const rows = query.data ?? [];
  const byId = useMemo(() => new Map(rows.map(row => [row.product_id, row])), [rows]);
  const live = useMemo(() => liveUvp(status.error ? null : status.data), [status.data, status.error]);
  const filtered = useMemo(() => filterUvpRows(rows, filter), [rows, filter]);
  const eligible = filtered.filter(row => uvpBlockReasons(row).length === 0);
  const selected = useMemo(() => rows.filter(row => picked.has(row.product_id) && uvpBlockReasons(row).length === 0), [rows, picked]);
  const errors = uvpErrors(selected, form);
  const setErrors = uvpSetErrors(reason, agreed);
  const window = suggestWindow(selected);
  const patch = (next: Partial<UvpForm>) => setForm(current => ({ ...current, ...next }));
  const toggle = (row: UvpRow, on: boolean) => { const next = new Set(picked); if (on) next.add(row.product_id); else next.delete(row.product_id); setPicked(next); };

  // Genau ein gezielter Abgleich je Vorgang (höchstens drei Versuche); danach wird der geprüfte Stand neu gelesen.
  const runSync = async () => { setSync('running'); setSync(await syncWithRetry(api.sync, 3, retryWait)); await status.refetch(); };
  const refresh = () => client.invalidateQueries({ queryKey: ['ph-market-uvp-de'] });
  const confirm = useMutation({
    mutationFn: () => { if (errors.length) throw Error(errors[0]); return api.confirmUvp(uvpArgs(selected, form)); },
    onSuccess: async result => { setResponse(result); setStep('result'); await refresh(); if (result.confirmed > 0 && exportOn) await runSync(); else setSync(null); },
  });
  const change = useMutation({
    mutationFn: () => { if (!target) throw Error('invalid_uvp_action'); if (setErrors.length) throw Error(setErrors[0]); return api.setUvp(uvpSetArgs(target.row, target.action, reason, agreed)); },
    onSuccess: async () => { const released = target?.row.market_status === 'granted'; setTarget(null); setReason(''); setAgreed(false); setPicked(new Set()); await refresh(); if (released && exportOn) await runSync(); },
  });
  const flip = useMutation({
    mutationFn: () => { if (!exportState.data) throw Error('Schalterstand nicht geladen'); if (setErrors.length) throw Error(setErrors[0]); return api.setExport(uvpExportArgs(exportState.data, !exportState.data.enabled, reason, agreed)); },
    onSuccess: async () => { setSwitching(false); setReason(''); setAgreed(false); await exportState.refetch(); await runSync(); },
  });
  const openAction = (row: UvpRow, action: UvpAction) => { change.reset(); setSwitching(false); setReason(''); setAgreed(false); setTarget({ row, action }); };
  const openSwitch = () => { flip.reset(); setTarget(null); setReason(''); setAgreed(false); setSwitching(true); };
  const retryFailed = () => { setPicked(new Set((response?.results ?? []).filter(r => r.outcome === 'failed').map(r => r.product_id))); patch({ confirmed: false, display: false }); setResponse(null); setSync(null); confirm.reset(); setStep('select'); };
  const busy = confirm.isPending || change.isPending || flip.isPending;

  return <Dialog open onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <DialogContent className="max-h-[92vh] max-w-[min(96vw,1400px)] grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>UVP-Anzeige im Beauty Shop Deutschland</DialogTitle>
        <DialogDescription>Bestätigt die bereits gespeicherte deutsche UVP als unverbindliche Preisempfehlung zur Anzeige im Beauty Shop. Die UVP ist kein Verkaufs- oder Mindestpreis. Es wird kein Preis geändert, keine Preisanzeige einer anderen Webseite eingeschaltet und keine Marktfreigabe verändert; der Checkout bleibt gesperrt.</DialogDescription>
      </DialogHeader>

      <MarketSyncStatus status={status.data} loading={status.isLoading} error={status.error ? status.error.message : null} sync={step === 'result' ? null : sync} onRefresh={() => { void status.refetch(); }} onSync={() => { void runSync(); }} />
      {query.isPending && <p>Geräte werden geladen …</p>}
      {query.error && <p role="alert">{loadError(query.error.message)}</p>}

      {step === 'select' && !query.isPending && !query.error && <div className="space-y-4">
        <section aria-label="Übertragung an die Shops" className="space-y-2 rounded-md border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status">{exportState.isPending ? 'Schalterstand wird geladen …' : exportState.error ? 'Schalterstand nicht abrufbar – es wird nichts übertragen angenommen.' : exportOn ? `Übertragung der UVP an Commerce/Beauty: eingeschaltet (seit ${formatUTC(exportState.data?.updated_at)})` : 'Übertragung der UVP an Commerce/Beauty: ausgeschaltet – der signierte Abgleich bleibt unverändert.'}</p>
            <Button size="sm" variant="outline" disabled={!exportState.data || flip.isPending} onClick={openSwitch}>{exportOn ? 'Übertragung ausschalten' : 'Übertragung einschalten'}</Button>
          </div>
          <p className="text-xs text-muted-foreground">Erst einschalten, wenn Commerce und Beauty das zusätzliche UVP-Feld verarbeiten. Bis dahin können UVPs bereits bestätigt werden, verlassen ALIX Work aber nicht.</p>
          {switching && <div className="space-y-3 border-t border-border pt-3">
            <div><Label htmlFor="uvp-switch-reason">Begründung</Label><Textarea id="uvp-switch-reason" maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} /></div>
            <div className="flex items-start gap-2"><Checkbox id="uvp-switch-confirm" className="mt-1" checked={agreed} onCheckedChange={value => setAgreed(value === true)} /><Label htmlFor="uvp-switch-confirm">{exportOn ? 'Ich schalte die Übertragung der UVP und der Beauty-Ausschlüsse aus; der nächste Abgleich enthält diese Felder nicht mehr.' : 'Ich bestätige, dass Commerce und Beauty das zusätzliche UVP-Feld verarbeiten, und schalte die Übertragung bestätigter UVPs und Beauty-Ausschlüsse ein.'}</Label></div>
            {flip.error && <p role="alert">Nicht ausgeführt: {uvpReasonText(flip.error.message) || flip.error.message}</p>}
            <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={flip.isPending} onClick={() => setSwitching(false)}>Abbrechen</Button><Button disabled={setErrors.length > 0 || flip.isPending} onClick={() => flip.mutate()}>{flip.isPending ? 'Wird gespeichert …' : exportOn ? 'Jetzt ausschalten' : 'Jetzt einschalten'}</Button></div>
          </div>}
        </section>
        <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
          <div><Label htmlFor="uvp-q">Suche</Label><Input id="uvp-q" value={filter.q} placeholder="Name, SKU, Kennung, Gruppe" onChange={e => setFilter({ ...filter, q: e.target.value })} /></div>
          <div className="flex flex-col"><Label htmlFor="uvp-state">Anzeigen</Label><select id="uvp-state" className={selectClass} value={filter.state} onChange={e => setFilter({ ...filter, state: e.target.value as UvpFilter['state'] })}>
            <option value="released">Geräte mit erteilter Marktfreigabe</option><option value="selectable">Nur bestätigungsfähige UVPs</option><option value="open">UVP vorhanden, Bestätigung offen</option>
            <option value="confirmed">UVP bestätigt</option><option value="missing">Ohne übertragbare UVP</option><option value="excluded">Für Beauty Shop ausgeschlossen</option><option value="all">Alle Geräte</option>
          </select></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" disabled={!eligible.length || eligible.length > BULK_MAX} onClick={() => setPicked(new Set([...picked, ...eligible.map(row => row.product_id)]))}>Alle {eligible.length} gefilterten bestätigungsfähigen UVPs auswählen</Button>
          <Button size="sm" variant="ghost" disabled={!picked.size} onClick={() => setPicked(new Set())}>Auswahl aufheben</Button>
          <p className="text-sm" role="status">{selected.length} ausgewählt · {filtered.length} von {rows.length} Geräten angezeigt · {filtered.length - eligible.length} nicht auswählbar</p>
        </div>

        {target && <section aria-label={ACTION_TEXT[target.action].title} className="space-y-3 rounded-md border border-border p-3">
          <h3 className="font-medium">{ACTION_TEXT[target.action].title}: {target.row.name}</h3>
          <p className="text-sm text-muted-foreground">SKU: {target.row.sku || 'keine'} · Kennung: {target.row.alix_product_id ?? '—'} · Adresse: {target.row.slug ?? '—'}. Es wird nichts gelöscht oder zusammengeführt.</p>
          <div><Label htmlFor="uvp-reason">Begründung</Label><Textarea id="uvp-reason" maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div className="flex items-start gap-2"><Checkbox id="uvp-action-confirm" className="mt-1" checked={agreed} onCheckedChange={value => setAgreed(value === true)} /><Label htmlFor="uvp-action-confirm">{ACTION_TEXT[target.action].confirm}</Label></div>
          {change.error && <p role="alert">Nicht ausgeführt: {uvpReasonText(change.error.message) || change.error.message}</p>}
          <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={change.isPending} onClick={() => setTarget(null)}>Abbrechen</Button><Button disabled={setErrors.length > 0 || change.isPending} onClick={() => change.mutate()}>{change.isPending ? 'Wird gespeichert …' : ACTION_TEXT[target.action].submit}</Button></div>
        </section>}

        <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
          <Table>
            <TableHeader><TableRow>
              <TableHead className="w-10" /><TableHead>Gerät</TableHead><TableHead>Marktfreigabe DE</TableHead><TableHead>Deutsche UVP</TableHead><TableHead>UVP-Bestätigung</TableHead>
              <TableHead>Beauty Shop</TableHead><TableHead>Signierter Abgleich</TableHead><TableHead>Blocker</TableHead><TableHead>Aktion</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {!filtered.length && <TableRow><TableCell colSpan={9} className="py-8 text-center text-muted-foreground">Keine Geräte für diese Filter.</TableCell></TableRow>}
              {filtered.map(row => { const reasons = uvpBlockReasons(row), view = uvpExportView(row, live, exportOn); return <TableRow key={row.product_id}>
                <TableCell><Checkbox aria-label={`${row.name} auswählen`} disabled={reasons.length > 0} checked={picked.has(row.product_id) && !reasons.length} onCheckedChange={value => toggle(row, value === true)} /></TableCell>
                <TableCell><Link to={`/product-hub/geraete/${row.product_id}?tab=marktfreigaben`} className="text-primary hover:underline">{row.name}</Link><div className="text-xs text-muted-foreground">SKU: {row.sku || <span className="text-destructive">keine</span>} · {row.alix_product_id ?? '—'}{row.slug ? ` · ${row.slug}` : ''}</div></TableCell>
                <TableCell className="text-xs">{row.market_status ? <>{MARKET_LABELS[row.market_status]}<div className="text-muted-foreground">{formatUTC(row.market_valid_from)} bis {row.market_valid_until ? formatUTC(row.market_valid_until) : 'unbefristet'}</div></> : 'Keine Freigabe'}</TableCell>
                <TableCell className="text-xs">{uvpText(row)}{!row.uvp.eligible && <div className="text-muted-foreground">{uvpReasonText(row.uvp.reason)}</div>}{row.uvp.eligible && row.uvp.tiered && <div className="text-destructive">Abweichende Leistungsvarianten hinterlegt – übertragen wird nur diese eine UVP</div>}</TableCell>
                <TableCell className={`text-xs ${row.uvp_stale ? 'text-destructive' : ''}`}>{uvpProofText(row)}{row.uvp_note && <div className="text-muted-foreground">Begründung: {row.uvp_note}</div>}</TableCell>
                <TableCell><div className="flex flex-col items-start gap-1">{row.beauty_excluded ? <Badge variant="destructive">Ausgeschlossen</Badge> : <Badge variant="outline">Nicht ausgeschlossen</Badge>}<span className="text-xs text-muted-foreground">{row.beauty_channel ? BEAUTY_CHANNEL_LABELS[row.beauty_channel] : 'Kein Beauty-Kanal'}</span></div></TableCell>
                <TableCell className={`text-xs ${toneClass[view.tone]}`}>{view.label}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{reasons.length ? uvpReasonText(reasons.join(',')) : 'Keine'}</TableCell>
                <TableCell><div className="flex flex-col items-start gap-1">
                  {!row.beauty_excluded && <Button size="sm" variant="ghost" aria-label={`${row.name} für Beauty Shop ausschließen`} onClick={() => openAction(row, 'exclude')}>Ausschließen</Button>}
                  {(row.beauty_excluded || row.uvp_status === 'confirmed') && <Button size="sm" variant="ghost" aria-label={`${row.name}: ${row.beauty_excluded ? 'Ausschluss aufheben' : 'Bestätigung zurückziehen'}`} onClick={() => openAction(row, 'clear')}>{row.beauty_excluded ? 'Ausschluss aufheben' : 'Zurückziehen'}</Button>}
                </div></TableCell>
              </TableRow>; })}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">Geräte ohne übertragbare UVP zeigt der Shop als „Preis auf Anfrage“. Übertragen wird ausschließlich die UVP mit Währung, Netto-/Brutto-Angabe und Steuersatz – nie Mindest-, Einkaufs- oder Verkaufspreise.</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button disabled={!selected.length} onClick={() => setStep('evidence')}>Weiter mit {selected.length} UVPs</Button></DialogFooter>
      </div>}

      {step === 'evidence' && <div className="space-y-4">
        <section aria-label="Vorschau" className="rounded-md border border-border p-3 text-sm">
          <p className="font-medium">{selected.length} Geräte mit erteilter Marktfreigabe erhalten eine UVP-Bestätigung für den Beauty Shop Deutschland.</p>
          <ul className="mt-1 max-h-32 space-y-1 overflow-auto text-muted-foreground">{selected.map(row => <li key={row.product_id}>{row.name} (SKU {row.sku || 'keine'}): {uvpText(row)}</li>)}</ul>
          <p role="note" className="mt-2 text-muted-foreground">Marktfreigaben, Preise und alle Einstellungen zur öffentlichen Preisanzeige bleiben unverändert. Ändert sich die UVP später, verfällt die Bestätigung automatisch.</p>
        </section>
        <div><Label htmlFor="uvp-evidence">Gemeinsamer interner Nachweis</Label><Textarea id="uvp-evidence" maxLength={4000} value={form.evidence} onChange={e => patch({ evidence: e.target.value })} /></div>
        <div className="flex items-center gap-2"><Checkbox id="uvp-individual" checked={form.useIndividual} onCheckedChange={value => patch({ useIndividual: value === true })} /><Label htmlFor="uvp-individual">Individuelle Nachweise je Gerät erfassen (leer = gemeinsamer Nachweis)</Label></div>
        {form.useIndividual && <div className="max-h-56 space-y-2 overflow-auto rounded-md border border-border p-3">{selected.map(row => <div key={row.product_id} className="grid gap-2 md:grid-cols-[1fr_2fr]"><Label htmlFor={`uvp-ev-${row.product_id}`} className="text-sm">{row.name}</Label><Input id={`uvp-ev-${row.product_id}`} aria-label={`Nachweis für ${row.name}`} maxLength={4000} value={form.individual[row.product_id] ?? ''} onChange={e => patch({ individual: { ...form.individual, [row.product_id]: e.target.value } })} /></div>)}</div>}
        <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="uvp-from">UVP-Anzeige gültig von (UTC)</Label><Input id="uvp-from" type="datetime-local" value={form.from} onChange={e => patch({ from: e.target.value })} /></div><div><Label htmlFor="uvp-until">UVP-Anzeige gültig bis (UTC, optional)</Label><Input id="uvp-until" type="datetime-local" value={form.until} onChange={e => patch({ until: e.target.value })} /></div></div>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>Zulässig innerhalb der Marktfreigaben: frühestens {window.from ? formatUTC(`${window.from}:00Z`) : '—'}, spätestens {window.until ? formatUTC(`${window.until}:00Z`) : 'unbefristet'}.</span>
          <Button size="sm" variant="ghost" disabled={!window.from} onClick={() => patch({ from: window.from, until: window.until })}>Zeitraum der Marktfreigaben übernehmen</Button>
        </div>
        <div className="flex items-start gap-2"><Checkbox id="uvp-confirm" className="mt-1" checked={form.confirmed} onCheckedChange={value => patch({ confirmed: value === true })} /><Label htmlFor="uvp-confirm">Ich bestätige, dass der dokumentierte Nachweis jede der {selected.length} ausgewählten UVPs abdeckt.</Label></div>
        <div className="flex items-start gap-2"><Checkbox id="uvp-display" className="mt-1" checked={form.display} onCheckedChange={value => patch({ display: value === true })} /><Label htmlFor="uvp-display">Ich gebe die Anzeige dieser {selected.length} UVPs als unverbindliche Preisempfehlung im Beauty Shop Deutschland frei. Sie ist kein Verkaufs- oder Mindestpreis; der Checkout bleibt gesperrt.</Label></div>
        {errors.length > 0 && <ul aria-label="Offene Angaben" className="list-disc space-y-1 pl-5 text-sm text-destructive">{errors.map(item => <li key={item}>{item}</li>)}</ul>}
        {confirm.error && <p role="alert">Nicht ausgeführt: {uvpReasonText(confirm.error.message) || confirm.error.message}</p>}
        <DialogFooter><Button variant="outline" disabled={confirm.isPending} onClick={() => setStep('select')}>Zurück</Button><Button disabled={errors.length > 0 || confirm.isPending} onClick={() => confirm.mutate()}>{confirm.isPending ? 'Bestätigung läuft …' : `${selected.length} UVPs bestätigen`}</Button></DialogFooter>
      </div>}

      {step === 'result' && response && <div className="space-y-4">
        <p role="status" className="text-sm font-medium">{response.confirmed} bestätigt · {response.unchanged} unverändert · {response.skipped} übersprungen · {response.failed} fehlgeschlagen (von {response.requested})</p>
        {response.confirmed > 0 && response.failed + response.skipped > 0 && <p className="text-sm">Teilerfolg: Die bestätigten UVPs sind gespeichert und protokolliert; die übrigen Geräte wurden nicht verändert.</p>}
        <p role="status" className="text-sm">{sync === 'running' ? 'Signierter Marktabgleich läuft …' : sync ? (sync.ok ? `${sync.message} (Versuch ${sync.attempts})` : `Gespeichert; Marktabgleich nach ${sync.attempts} Versuchen nicht bestätigt: ${sync.message}`) : response.confirmed > 0 && !exportOn ? 'Gespeichert. Die Übertragung an die Shops ist ausgeschaltet; der signierte Abgleich bleibt unverändert.' : 'Kein Marktabgleich nötig, da nichts geändert wurde.'}</p>
        <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
          <Table>
            <TableHeader><TableRow><TableHead>Gerät</TableHead><TableHead>Ergebnis</TableHead><TableHead>Grund</TableHead></TableRow></TableHeader>
            <TableBody>{response.results.map(result => <TableRow key={result.product_id}>
              <TableCell>{byId.get(result.product_id)?.name ?? result.product_id}</TableCell>
              <TableCell><Badge variant={result.outcome === 'failed' ? 'destructive' : 'outline'}>{UVP_OUTCOME_LABELS[result.outcome] ?? result.outcome}</Badge></TableCell>
              <TableCell className="text-xs">{uvpReasonText(result.reason) || '—'}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </div>
        <DialogFooter>
          {sync && sync !== 'running' && !sync.ok && <Button variant="outline" onClick={() => { void runSync(); }}>Marktabgleich erneut versuchen</Button>}
          {response.failed > 0 && <Button variant="outline" disabled={sync === 'running'} onClick={retryFailed}>Fehlgeschlagene erneut auswählen</Button>}
          <Button disabled={sync === 'running'} onClick={onClose}>Schließen</Button>
        </DialogFooter>
      </div>}
    </DialogContent>
  </Dialog>;
}
