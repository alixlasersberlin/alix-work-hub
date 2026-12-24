import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { reasonText, type BulkRow, type SyncReport } from '@/lib/producthub/marketBulk';
import { PRICE_OUTCOME_LABELS, formatUTC, priceText, suggestWindow, type PriceForm, type PriceResponse } from '@/lib/producthub/marketBulkPrice';

/** Nachweis, Gültigkeit und die zwei ausdrücklichen Bestätigungen; hier gibt es keine Preiseingabe. */
export function PriceEvidenceStep({ selected, form, patch, errors, pending, error, onBack, onSubmit }: {
  selected: BulkRow[]; form: PriceForm; patch: (next: Partial<PriceForm>) => void; errors: string[]; pending: boolean; error?: string | null; onBack: () => void; onSubmit: () => void;
}) {
  const window = suggestWindow(selected);
  return <div className="space-y-4">
    <section aria-label="Vorschau" className="rounded-md border border-border p-3 text-sm">
      <p className="font-medium">{selected.length} bereits erteilte Marktfreigaben erhalten eine Preisbestätigung.</p>
      <ul className="mt-1 max-h-32 space-y-1 overflow-auto text-muted-foreground">{selected.map(row => <li key={row.product_id}>{row.name}: {priceText(row)}</li>)}</ul>
      <p role="note" className="mt-2 text-muted-foreground">Status, Nachweis und Gültigkeit der Marktfreigaben bleiben unverändert. Es wird kein Preis geändert und keine Preisanzeige eingeschaltet; bestätigt wird nur der gespeicherte, bereits als öffentlich gekennzeichnete EUR-Preis. Ändert sich der Preis später, verfällt die Bestätigung automatisch.</p>
    </section>
    <div><Label htmlFor="price-evidence">Gemeinsamer interner Preisnachweis</Label><Textarea id="price-evidence" maxLength={4000} value={form.evidence} onChange={e => patch({ evidence: e.target.value })} /></div>
    <div className="flex items-center gap-2"><Checkbox id="price-individual" checked={form.useIndividual} onCheckedChange={value => patch({ useIndividual: value === true })} /><Label htmlFor="price-individual">Individuelle Preisnachweise je Gerät erfassen (leer = gemeinsamer Nachweis)</Label></div>
    {form.useIndividual && <div className="max-h-56 space-y-2 overflow-auto rounded-md border border-border p-3">{selected.map(row => <div key={row.product_id} className="grid gap-2 md:grid-cols-[1fr_2fr]"><Label htmlFor={`price-ev-${row.product_id}`} className="text-sm">{row.name}</Label><Input id={`price-ev-${row.product_id}`} aria-label={`Preisnachweis für ${row.name}`} maxLength={4000} value={form.individual[row.product_id] ?? ''} onChange={e => patch({ individual: { ...form.individual, [row.product_id]: e.target.value } })} /></div>)}</div>}
    <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="price-from">Preis gültig von (UTC)</Label><Input id="price-from" type="datetime-local" value={form.from} onChange={e => patch({ from: e.target.value })} /></div><div><Label htmlFor="price-until">Preis gültig bis (UTC, optional)</Label><Input id="price-until" type="datetime-local" value={form.until} onChange={e => patch({ until: e.target.value })} /></div></div>
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <span>Zulässig innerhalb der Marktfreigaben: frühestens {window.from ? formatUTC(`${window.from}:00Z`) : '—'}, spätestens {window.until ? formatUTC(`${window.until}:00Z`) : 'unbefristet'}.</span>
      <Button size="sm" variant="ghost" disabled={!window.from} onClick={() => patch({ from: window.from, until: window.until })}>Zeitraum der Marktfreigaben übernehmen</Button>
    </div>
    <div className="flex items-start gap-2"><Checkbox id="price-confirm" className="mt-1" checked={form.confirmed} onCheckedChange={value => patch({ confirmed: value === true })} /><Label htmlFor="price-confirm">Ich bestätige, dass der dokumentierte Preisnachweis jeden der {selected.length} ausgewählten Preise abdeckt.</Label></div>
    <div className="flex items-start gap-2"><Checkbox id="price-transfer" className="mt-1" checked={form.transfer} onCheckedChange={value => patch({ transfer: value === true })} /><Label htmlFor="price-transfer">Ich gebe die Übertragung dieser {selected.length} bereits öffentlichen Preise an ALIX Commerce im signierten Abgleich frei.</Label></div>
    {errors.length > 0 && <ul aria-label="Offene Angaben" className="list-disc space-y-1 pl-5 text-sm text-destructive">{errors.map(item => <li key={item}>{item}</li>)}</ul>}
    {error && <p role="alert">Nicht ausgeführt: {reasonText(error) || error}</p>}
    <DialogFooter><Button variant="outline" disabled={pending} onClick={onBack}>Zurück</Button><Button disabled={errors.length > 0 || pending} onClick={onSubmit}>{pending ? 'Bestätigung läuft …' : `${selected.length} Preise bestätigen`}</Button></DialogFooter>
  </div>;
}

export function PriceResultStep({ response, nameOf, sync, onRetrySync, onRetryFailed, onClose }: {
  response: PriceResponse; nameOf: (id: string) => string; sync: SyncReport | 'running' | null; onRetrySync: () => void; onRetryFailed: () => void; onClose: () => void;
}) {
  return <div className="space-y-4">
    <p role="status" className="text-sm font-medium">{response.confirmed} bestätigt · {response.unchanged} unverändert · {response.skipped} übersprungen · {response.failed} fehlgeschlagen (von {response.requested})</p>
    {response.confirmed > 0 && response.failed + response.skipped > 0 && <p className="text-sm">Teilerfolg: Die bestätigten Preise sind gespeichert und protokolliert; die übrigen Geräte wurden nicht verändert.</p>}
    <p role="status" className="text-sm">{sync === 'running' ? 'Signierter Marktabgleich läuft …' : sync ? (sync.ok ? `${sync.message} (Versuch ${sync.attempts})` : `Gespeichert; Marktabgleich nach ${sync.attempts} Versuchen nicht bestätigt: ${sync.message}`) : 'Kein Marktabgleich nötig, da nichts geändert wurde.'}</p>
    <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
      <Table>
        <TableHeader><TableRow><TableHead>Gerät</TableHead><TableHead>Ergebnis</TableHead><TableHead>Grund</TableHead></TableRow></TableHeader>
        <TableBody>{response.results.map(result => <TableRow key={result.product_id}>
          <TableCell>{nameOf(result.product_id)}</TableCell>
          <TableCell><Badge variant={result.outcome === 'failed' ? 'destructive' : 'outline'}>{PRICE_OUTCOME_LABELS[result.outcome] ?? result.outcome}</Badge></TableCell>
          <TableCell className="text-xs">{reasonText(result.reason) || '—'}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>
    <DialogFooter>
      {sync && sync !== 'running' && !sync.ok && <Button variant="outline" onClick={onRetrySync}>Marktabgleich erneut versuchen</Button>}
      {response.failed > 0 && <Button variant="outline" disabled={sync === 'running'} onClick={onRetryFailed}>Fehlgeschlagene erneut auswählen</Button>}
      <Button disabled={sync === 'running'} onClick={onClose}>Schließen</Button>
    </DialogFooter>
  </div>;
}
