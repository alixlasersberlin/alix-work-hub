import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BULK_MAX, MARKET_LABELS, groupsOf, reasonText, type BulkFilter, type BulkRow } from '@/lib/producthub/marketBulk';
import { COMMERCE_LABELS, COMPLIANCE_LABELS, exportStatus, formatUTC, priceProofText, priceText, type LiveExport } from '@/lib/producthub/marketBulkPrice';
import { productStatusLabel } from '@/components/producthub/ProductHubWorkspace';

const selectClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm';
const toneClass = { ok: 'text-foreground', warn: 'text-destructive', off: 'text-muted-foreground' } as const;

/** Echte Bildvorschau oder der ausdrückliche Hinweis, dass ein Bild fehlt – nie ein Ersatzbild. */
function Thumb({ row }: { row: BulkRow }) {
  const [failed, setFailed] = useState(false);
  if (!row.image_url) return <span className="text-xs text-destructive">Kein Bild</span>;
  if (failed) return <span className="text-xs text-destructive">Bild nicht ladbar</span>;
  return <img src={row.image_url} alt={`Vorschau ${row.name}`} loading="lazy" className="h-10 w-10 rounded border border-border bg-background object-contain" onError={() => setFailed(true)} />;
}

function Choice<T extends string>({ id, label, value, options, onChange }: { id: string; label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return <div className="flex flex-col"><Label htmlFor={id}>{label}</Label><select id={id} className={selectClass} value={value} onChange={e => onChange(e.target.value as T)}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>;
}

export function MarketBulkTable({ rows, filtered, selectedCount, filter, setFilter, picked, setPicked, reasonsOf, live, noun }: {
  rows: BulkRow[]; filtered: BulkRow[]; selectedCount: number; filter: BulkFilter; setFilter: (filter: BulkFilter) => void;
  picked: Set<string>; setPicked: (next: Set<string>) => void; reasonsOf: (row: BulkRow) => string[]; live: LiveExport;
  noun: { selectAll: (count: number) => string; eligible: string };
}) {
  const eligible = filtered.filter(row => reasonsOf(row).length === 0);
  const toggle = (row: BulkRow, on: boolean) => { const next = new Set(picked); if (on) next.add(row.product_id); else next.delete(row.product_id); setPicked(next); };
  const set = (patch: Partial<BulkFilter>) => setFilter({ ...filter, ...patch });
  return <div className="space-y-4">
    <div className="grid gap-3 md:grid-cols-4">
      <div><Label htmlFor="bulk-q">Suche</Label><Input id="bulk-q" value={filter.q} placeholder="Name, Kennung, Gruppe" onChange={e => set({ q: e.target.value })} /></div>
      <Choice id="bulk-group" label="Produktgruppe" value={filter.group} onChange={group => set({ group })} options={[['all', 'Alle Gruppen'], ...groupsOf(rows).map(group => [group, group] as [string, string])]} />
      <Choice id="bulk-market" label="Marktstatus DE" value={filter.market} onChange={market => set({ market })} options={[['all', 'Alle'], ['none', 'Keine Freigabe'], ['draft', 'Entwurf'], ['granted', 'Erteilt'], ['blocked', 'Gesperrt']]} />
      <Choice id="bulk-eligible" label={noun.eligible} value={filter.eligible} onChange={value => set({ eligible: value })} options={[['all', 'Alle'], ['eligible', 'Nur auswählbare'], ['blocked', 'Nur blockierte']]} />
      <Choice id="bulk-price-filter" label="Deutscher Preis" value={filter.price ?? 'all'} onChange={price => set({ price })} options={[['all', 'Alle'], ['public', 'Öffentlich, eindeutig (EUR)'], ['not_public', 'Vorhanden, nicht öffentlich/eindeutig'], ['open', 'Öffentlich, Nachweis offen'], ['confirmed', 'Preisnachweis bestätigt'], ['missing', 'Kein deutscher Preis']]} />
      <Choice id="bulk-images" label="Bilder" value={filter.images ?? 'all'} onChange={images => set({ images })} options={[['all', 'Alle'], ['with', 'Mit Galeriebildern'], ['none', 'Ohne jedes Bild'], ['no_hero', 'Hauptbild fehlt']]} />
      <Choice id="bulk-compliance" label="Compliance (Information)" value={filter.compliance ?? 'all'} onChange={compliance => set({ compliance })} options={[['all', 'Alle'], ['approved', 'Genehmigt'], ['pending', 'Ausstehend'], ['not_approved', 'Nicht genehmigt'], ['none', 'Kein Datensatz']]} />
      <Choice id="bulk-exported" label="Export an Commerce" value={filter.exported ?? 'all'} onChange={exported => set({ exported })} options={[['all', 'Alle'], ['yes', 'Exportfähig'], ['no', 'Nicht exportfähig']]} />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="secondary" disabled={!eligible.length || eligible.length > BULK_MAX} onClick={() => setPicked(new Set([...picked, ...eligible.map(row => row.product_id)]))}>{noun.selectAll(eligible.length)}</Button>
      <Button size="sm" variant="ghost" disabled={!picked.size} onClick={() => setPicked(new Set())}>Auswahl aufheben</Button>
      <p className="text-sm" role="status">{selectedCount} ausgewählt · {filtered.length} von {rows.length} Geräten angezeigt · {filtered.length - eligible.length} blockiert</p>
    </div>
    <div className="max-h-[46vh] overflow-auto rounded-md border border-border">
      <Table>
        <TableHeader><TableRow>
          <TableHead className="w-10" /><TableHead>Bild</TableHead><TableHead>Gerät</TableHead><TableHead>Master / Commerce</TableHead><TableHead>Marktfreigabe DE</TableHead>
          <TableHead>Deutscher Preis</TableHead><TableHead>Preisnachweis</TableHead><TableHead>Compliance (Information)</TableHead><TableHead>Export an Commerce</TableHead><TableHead>Blocker dieser Aktion</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {!filtered.length && <TableRow><TableCell colSpan={10} className="py-8 text-center text-muted-foreground">Keine Geräte für diese Filter.</TableCell></TableRow>}
          {filtered.map(row => { const reasons = reasonsOf(row), exported = exportStatus(row, live); return <TableRow key={row.product_id}>
            <TableCell><Checkbox aria-label={`${row.name} auswählen`} disabled={reasons.length > 0} checked={picked.has(row.product_id) && !reasons.length} onCheckedChange={value => toggle(row, value === true)} /></TableCell>
            <TableCell><Thumb row={row} /><div className="mt-1 text-xs text-muted-foreground">{row.images > 0 ? `${row.images} Bilder` : 'Keine Galeriebilder'}{!row.hero_present && <span className="text-destructive"> · Hauptbild fehlt</span>}</div></TableCell>
            <TableCell><Link to={`/product-hub/geraete/${row.product_id}?tab=marktfreigaben`} className="text-primary hover:underline">{row.name}</Link><div className="text-xs text-muted-foreground">{row.alix_product_id ?? '—'}{row.product_group ? ` · ${row.product_group}` : ''}</div></TableCell>
            <TableCell><div className="flex flex-col items-start gap-1"><Badge variant="outline">{productStatusLabel(row.master_status)}</Badge><Badge variant={row.commerce_state === 'on' ? 'outline' : 'destructive'}>Commerce: {COMMERCE_LABELS[row.commerce_state]}</Badge></div></TableCell>
            <TableCell className="text-xs">{row.market_status ? <>{MARKET_LABELS[row.market_status]} · V{row.market_version}<div className="text-muted-foreground">{formatUTC(row.market_valid_from)} bis {row.market_valid_until ? formatUTC(row.market_valid_until) : 'unbefristet'}</div></> : 'Keine Freigabe'}</TableCell>
            <TableCell className="text-xs">{priceText(row)}<div className={row.price.eligible ? 'text-muted-foreground' : 'text-destructive'}>{row.price.eligible ? 'Öffentliche Preisanzeige: ja' : row.price.present ? `Öffentliche Preisanzeige: nein – ${reasonText(row.price.reason)}` : 'Shop zeigt „Auf Anfrage“'}</div></TableCell>
            <TableCell className={`text-xs ${row.price_stale ? 'text-destructive' : ''}`}>{priceProofText(row)}</TableCell>
            <TableCell><Badge variant={row.compliance_status === 'approved' ? 'outline' : row.compliance_status === 'not_approved' ? 'destructive' : 'secondary'}>{COMPLIANCE_LABELS[row.compliance_status]}</Badge></TableCell>
            <TableCell className={`text-xs ${toneClass[exported.tone]}`}>{exported.label}</TableCell>
            <TableCell className="text-xs text-muted-foreground">{reasons.length ? reasonText(reasons.join(',')) : 'Keine'}</TableCell>
          </TableRow>; })}
        </TableBody>
      </Table>
    </div>
    <p className="text-xs text-muted-foreground">Compliance wird nur als tatsächlicher Stand angezeigt und ist nach der Entscheidung vom 24.12.2026 keine Exportvoraussetzung; die Anzeige ist keine regulatorische Freigabe.</p>
  </div>;
}
