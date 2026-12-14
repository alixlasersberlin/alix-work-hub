import { useMemo, useState, type ComponentType } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ShoppingBag, RefreshCw, Lock, CheckCircle2, XCircle, CircleHelp, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  buildCommerceRows, filterCommerceRows, summarizeCommerce, EMPTY_FILTERS, NO_GROUP,
  type CommerceData, type CommerceFilters, type CommerceRow,
} from '@/lib/producthub/commerceReadiness';
import { catalogTree, CATALOG_REVIEW } from '@/lib/producthub/commerceCatalog';
import { pmComplianceLabel } from '@/lib/produktmaster/config';
import { productStatusLabel } from './ProductHubWorkspace';
import { CommerceReviewDialog, commerceChannelLabel as channelLabel, type CommerceDecide } from './CommerceReviewDialog';
import type { CommerceAction } from '@/lib/producthub/commerceDecision';
import { bulkCandidates, notReleasableCount } from '@/lib/producthub/commerceBulk';
import { CommerceBulkDialog } from './CommerceBulkDialog';

type MfaDialogProps = { open: boolean; onClose: () => void; onSuccess: () => void; purpose: string; reason?: string };

export const COMMERCE_LIST_PAGE = 50;
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

const FILTERS: { key: keyof CommerceFilters; label: string; options: [string, string][] }[] = [
  { key: 'quelle', label: 'Herkunft', options: [['all', 'Alle'], ['shopify', 'Shopify-Neuimporte'], ['bestand', 'Andere Bestandsprodukte']] },
  { key: 'status', label: 'Master-Status', options: [['all', 'Alle'], ['draft', 'Entwurf'], ['published', 'Veröffentlicht'], ['other', 'Sonstige']] },
  { key: 'hold', label: 'Hold', options: [['all', 'Alle'], ['ja', 'Hold aktiv'], ['nein', 'Kein Hold'], ['ohne', 'Ohne Commerce-Eintrag']] },
  { key: 'compliance', label: 'Compliance', options: [['all', 'Alle'], ['fehlt', 'Kein Datensatz'], ['not_checked', 'Nicht geprüft'], ['in_review', 'In Prüfung'], ['approved', 'Freigegeben'], ['rejected', 'Abgelehnt'], ['recheck_required', 'Erneute Prüfung']] },
  { key: 'preis', label: 'DE-Preis', options: [['all', 'Alle'], ['ja', 'Vorhanden'], ['nein', 'Fehlt']] },
  { key: 'mwst', label: 'MwSt.-Satz', options: [['all', 'Alle'], ['fehlt', 'Fehlt'], ['vorhanden', 'Dokumentiert']] },
  { key: 'oeffentlich', label: 'Preis öffentlich', options: [['all', 'Alle'], ['ja', 'Ja'], ['nein', 'Nein']] },
  { key: 'bilder', label: 'Bilder', options: [['all', 'Alle'], ['mit', 'Mit Bildern'], ['ohne', 'Ohne Bilder'], ['ohne_original', 'Ohne Originalverweis']] },
  { key: 'sku', label: 'Artikelnummer', options: [['all', 'Alle'], ['doppelt', 'Doppelt'], ['fehlt', 'Fehlt (Produkt)'], ['variante', 'Fehlt bei Variante'], ['fehlt_gesamt', 'Fehlt (Produkt oder Variante)']] },
  { key: 'name', label: 'Namensgleichheit', options: [['all', 'Alle'], ['doppelt', 'Gleicher Name mehrfach']] },
  { key: 'zuordnung', label: 'Zuordnung', options: [['all', 'Alle'], ['vorschlag', 'Vorschlag / zu prüfen'], ['direkt', 'Aus Warengruppe']] },
  { key: 'bereit', label: 'Freigabebereit', options: [['all', 'Alle'], ['ja', 'Ja'], ['nein', 'Nein']] },
];
const selectClass = 'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground';

function Check({ ok, label, unknown }: { ok: boolean; label: string; unknown?: boolean }) {
  const Icon = unknown ? CircleHelp : ok ? CheckCircle2 : XCircle;
  return <span className={`inline-flex items-center gap-1 text-xs ${unknown ? 'text-muted-foreground' : ok ? 'text-success' : 'text-destructive'}`}><Icon className="h-3.5 w-3.5 shrink-0" />{label}</span>;
}

function Row({ r, onDecide }: { r: CommerceRow; onDecide?: (action: CommerceAction) => void }) {
  const p = r.product;
  const edit = `/product-hub/geraete/${p.id}`;
  return <li className="grid gap-3 border-b border-border py-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)]" data-testid="commerce-row">
    <div className="min-w-0 space-y-1">
      <p className="break-words font-medium">{p.name || 'Ohne Namen'}</p>
      <p className="break-words text-xs text-muted-foreground">
        {p.sku ? `Art.-Nr. ${p.sku}` : 'Artikelnummer fehlt'} · {p.product_group || 'Ohne Warengruppe'}
      </p>
      <div className="flex flex-wrap gap-1">
        <Badge variant="outline">{r.shopify ? 'Shopify-Neuimport' : 'Bestandsprodukt'}</Badge>
        {r.skuDuplicate && <Badge variant="outline" className="border-warning text-warning">Doppelte Artikelnummer</Badge>}
        {r.nameDuplicate && <Badge variant="outline" className="border-warning text-warning">Gleicher Name mehrfach</Badge>}
        {r.variantSkuMissing > 0 && <Badge variant="outline" className="border-warning text-warning">{r.variantSkuMissing} Variante(n) ohne Art.-Nr.</Badge>}
      </div>
      <div className="break-words text-xs" data-testid="commerce-catalog">
        <span className="text-muted-foreground">Shopgruppe (Vorschau): </span>
        {r.catalog.main === CATALOG_REVIEW ? CATALOG_REVIEW : `${r.catalog.main} › ${r.catalog.sub}`}
        {r.catalog.suggested && <Badge variant="outline" className="ml-1 border-primary/60 text-primary">Vorschlag</Badge>}
        <span className="block text-muted-foreground">{r.catalog.reason}</span>
      </div>
    </div>
    <div className="grid min-w-0 content-start gap-1 sm:grid-cols-2">
      <Check ok={r.masterPublished} label={`Master: ${productStatusLabel(p.status || '')}`} />
      <Check ok={r.channelPublished} unknown={!r.hasChannel} label={r.hasChannel ? `Commerce: ${channelLabel(r.channelStatus)} / ${channelLabel(r.channelPublishState)}` : 'Commerce: kein Eintrag'} />
      <Check ok={r.hold === false} unknown={r.hold === null} label={r.hold === null ? 'Hold: unbekannt' : r.hold ? 'Hold aktiv' : 'Kein Hold'} />
      <Check ok={r.complianceApproved} label={`Compliance: ${r.complianceStatus === null ? 'kein Datensatz' : pmComplianceLabel(r.complianceStatus)}`} />
      <Check ok={r.price.hasInternalPrice} label={r.price.internalValue !== null
        ? `DE-Preis intern: ${money.format(r.price.internalValue)}${r.price.inputMode ? (r.price.inputMode === 'net' ? ' netto' : ' brutto') : ''}`
        : r.price.hasInternalPrice ? 'DE-Preis intern: nicht eindeutig fest' : 'DE-Preis fehlt'} />
      <Check ok={r.price.vatDocumented} label={r.price.vatDocumented ? `MwSt. ${r.price.vatRate} %` : 'MwSt.-Satz fehlt'} />
      <Check ok={r.price.isPublic} unknown={!r.price.isPublic} label={r.price.isPublic ? 'Preis öffentlich' : 'Preis nicht öffentlich'} />
      <Check ok={r.imageCount > 0} label={`${r.imageCount} Bilder · ${r.originalRefCount} mit Originalverweis`} />
    </div>
    <div className="min-w-0 space-y-2">
      <p className={`text-sm font-medium ${r.ready ? 'text-success' : 'text-muted-foreground'}`}>
        {r.ready ? (r.salesMode === 'fixed_price' ? 'Freigabebereit · Festpreis DE' : 'Freigabebereit · Auf Anfrage, kein Kauf') : 'Nicht freigabebereit'}
      </p>
      {!r.ready && <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{r.blockers.map(b => <li key={b}>{b}</li>)}</ul>}
      {r.plannedSalesMode === 'on_request' && <p className="text-xs text-muted-foreground">Ohne Festpreis-Voraussetzungen: Auf Anfrage, kein Kauf ({r.price.reasons.join(' · ')}).</p>}
      <div className="flex flex-wrap gap-1">
        <Button asChild size="sm" variant="outline"><Link to={edit}>Produkt</Link></Button>
        <Button asChild size="sm" variant="outline"><Link to={`${edit}?tab=preise`}>Preise</Link></Button>
        <Button asChild size="sm" variant="outline"><Link to={`/artikel/${p.id}`}>Compliance</Link></Button>
      </div>
      {onDecide && <div className="flex flex-wrap gap-1">
        {!r.ready && <Button size="sm" onClick={() => onDecide('release')}>Freigabe prüfen</Button>}
        {(r.hold !== true || r.channelPublished) && <Button size="sm" variant="outline" className="border-destructive/60 text-destructive" onClick={() => onDecide('hold')}>Shop sperren</Button>}
      </div>}
    </div>
  </li>;
}

type CockpitProps = {
  load: () => Promise<CommerceData>;
  /** Ohne diese beiden Angaben bleibt die Ansicht rein lesend. */
  decide?: CommerceDecide; getAal?: () => Promise<string | null>;
  MfaDialog?: ComponentType<MfaDialogProps>;
};

export function CommerceCockpit({ load, decide, getAal, MfaDialog }: CockpitProps) {
  const canDecide = !!decide && !!getAal;
  const [target, setTarget] = useState<{ id: string; action: CommerceAction } | null>(null);
  const [bulk, setBulk] = useState<CommerceAction | null>(null);
  const [mfaOpen, setMfaOpen] = useState(false);
  const [mfaRound, setMfaRound] = useState(0); // nach dem Authenticator-Ablauf wird der Faktorstand neu gelesen
  const [params, setParams] = useSearchParams();
  const { data, isLoading, isFetching, error, refetch } = useQuery({ queryKey: ['ph-commerce-cockpit'], queryFn: load, staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const rows = useMemo(() => (data ? buildCommerceRows(data) : []), [data]);
  const targetRow = target && !mfaOpen ? rows.find(r => r.product.id === target.id) ?? null : null;
  const summary = useMemo(() => summarizeCommerce(rows), [rows]);
  const tree = useMemo(() => catalogTree(rows.map(r => r.catalog)), [rows]);
  const groups = useMemo(() => [...new Set(rows.map(r => r.product.product_group).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'de')), [rows]);
  const filters = Object.fromEntries(Object.keys(EMPTY_FILTERS).map(k => [k, params.get(k) ?? EMPTY_FILTERS[k as keyof CommerceFilters]])) as CommerceFilters;
  const filterKey = JSON.stringify(filters);
  const filtered = useMemo(() => filterCommerceRows(rows, filters).sort((a, b) => (a.product.name ?? '').localeCompare(b.product.name ?? '', 'de')), [rows, filterKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(filtered.length / COMMERCE_LIST_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.get('seite') ?? '1', 10) || 1));
  const visible = filtered.slice((page - 1) * COMMERCE_LIST_PAGE, page * COMMERCE_LIST_PAGE);
  const set = (key: string, value: string, keepPage = false) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (!value || value === 'all' || (key === 'seite' && value === '1')) next.delete(key); else next.set(key, value);
    if (!keepPage) next.delete('seite');
    return next;
  }, { replace: true });
  const setGroup = (main: string, sub = 'all') => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (main === 'all') next.delete('haupt'); else next.set('haupt', main);
    if (main === 'all' || sub === 'all') next.delete('unter'); else next.set('unter', sub);
    next.delete('seite');
    return next;
  }, { replace: true });
  const activeMain = tree.find(n => n.main === filters.haupt);
  const checks: [string, number, string, string][] = [
    ['Artikelnummer fehlt', summary.skuMissing, 'sku', 'fehlt'],
    ['Variante ohne Artikelnummer', summary.variantSkuMissing, 'sku', 'variante'],
    ['Doppelte Artikelnummer', summary.duplicateSku, 'sku', 'doppelt'],
    ['Gleicher Name mehrfach', summary.nameDuplicate, 'name', 'doppelt'],
    ['Vorschlag / zu prüfen', summary.catalogSuggested, 'zuordnung', 'vorschlag'],
  ];
  const activeFilters = Object.keys(EMPTY_FILTERS).some(k => params.has(k));
  const tiles: [string, number, string][] = [
    ['Produkte gesamt', summary.total, `${summary.shopify} Shopify-Neuimporte · ${summary.bestand} Bestand`],
    ['Master veröffentlicht', summary.masterPublished, `${summary.masterDraft} Entwürfe`],
    ['Hold aktiv', summary.hold, `${summary.noChannel} ohne Commerce-Eintrag`],
    ['Compliance freigegeben', summary.complianceApproved, 'je Produkt einzeln geprüft'],
    ['DE-Preis vorhanden', summary.withPrice, `${summary.pricePublic} öffentlich`],
    ['MwSt.-Satz fehlt', summary.vatMissing, 'kein Festpreis möglich'],
    ['Doppelte Artikelnummer', summary.duplicateSku, `${summary.noImages} ohne Bilder`],
    ['Freigabebereit', summary.ready, `${summary.fixedPrice} Festpreis · ${summary.onRequest} auf Anfrage`],
  ];
  return <div className="min-w-0 space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <ShoppingBag className="h-6 w-6 text-primary" />
        <h1 className="text-xl font-semibold">ALIX Commerce · Freigabeprüfung</h1>
        <Badge variant="outline" className="gap-1"><Lock className="h-3 w-3" />{canDecide ? 'Entscheidung nur mit Bestätigung' : 'Nur Ansicht'}</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canDecide && data && <>
          <Button size="sm" onClick={() => setBulk('release')}>Alle freigabebereiten Geräte für den Shop freigeben</Button>
          <Button size="sm" variant="outline" className="border-destructive/60 text-destructive" onClick={() => setBulk('hold')}>Alle Geräte im Shop sperren</Button>
        </>}
      <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}><RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Aktualisieren</Button>
      </div>
    </header>
    <p className="max-w-3xl text-sm text-muted-foreground">
      {canDecide
        ? 'Diese Ansicht prüft, welche Produkte für den ALIX-Commerce-Shop bereit wären. Freigegeben oder gesperrt wird nur nach ausdrücklicher Bestätigung – einzeln je Produkt oder gesammelt, wobei der Server jedes Gerät einzeln prüft. Nie automatisch und ohne Webseiten-Veröffentlichung.'
        : 'Diese Ansicht prüft, welche Produkte für den ALIX-Commerce-Shop bereit wären. Sie ändert nichts, gibt nichts frei und löst keine Webseiten-Veröffentlichung aus.'}
    </p>
    {error && <p role="alert" className="text-sm text-destructive">Daten konnten nicht geladen werden: {error instanceof Error ? error.message : 'Unbekannter Fehler'}. Es werden keine Zahlen angezeigt.</p>}
    {isLoading && <p className="text-sm text-muted-foreground">Produkte werden geladen …</p>}
    {data && <>
      <section aria-label="Kennzahlen" className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border lg:grid-cols-4">
        {tiles.map(([label, value, hint]) => <div key={label} className="min-w-0 bg-background p-3">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums">{value}</p>
          <p className="break-words text-xs text-muted-foreground">{hint}</p>
        </div>)}
      </section>
      <details className="rounded-md border border-border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Regeln und Schritte bis zu einer späteren Freigabe</summary>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <p className="font-medium">Freigabebereit ist ein Produkt nur, wenn alles zutrifft:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>Produkt im Master veröffentlicht</li>
              <li>ALIX-Commerce-Kanal veröffentlicht (Status und Veröffentlichungsstand)</li>
              <li>Hold aufgehoben</li>
              <li>Compliance für dieses Produkt freigegeben – keine pauschale CE-/MDR-Einstufung</li>
            </ul>
            <p className="mt-2 text-muted-foreground">Festpreis nur, wenn der Preis im Produkt und für Deutschland öffentlich ist, in EUR, mit dokumentiertem MwSt.-Satz und einem eindeutigen festen Verkaufspreis über 0. Sonst: Auf Anfrage, kein Kauf.</p>
          </div>
          <div>
            <p className="font-medium">Reihenfolge je Produkt:</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Über „Produkt“ Stammdaten, Texte und Bilder prüfen, Artikelnummer bereinigen, Produkt im Master veröffentlichen.</li>
              <li>Über „Compliance“ das Produkt einzeln prüfen und freigeben.</li>
              <li>Über „Preise“ MwSt.-Satz und festen Verkaufspreis dokumentieren; nur bei gewolltem Festpreis öffentlich schalten.</li>
              <li>{canDecide
                ? 'Erst danach gibt ein Super Admin mit bestätigtem zweitem Faktor über „Freigabe prüfen“ genau dieses eine Produkt für den Shop frei. Dafür müssen Master und Compliance freigegeben und die Artikelnummer eindeutig sein. „Shop sperren“ nimmt ein einzelnes Produkt jederzeit wieder heraus. Eine Sammelfreigabe gibt es nicht.'
                : 'Erst danach hebt ein Super Admin den Hold ausdrücklich für dieses eine Produkt auf und veröffentlicht den Commerce-Kanal. Das geschieht nicht in dieser Ansicht; eine Sammelfreigabe gibt es nicht.'}</li>
            </ol>
          </div>
        </div>
      </details>
      <section aria-label="Warengruppen-Vorschau" className="space-y-3 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Warengruppen-Vorschau</h2>
          <Badge variant="outline">Nur intern · nichts wird gespeichert</Badge>
        </div>
        <p className="max-w-3xl text-xs text-muted-foreground">
          Abgeleitet aus Warengruppe, Kategorien und Name. Zahlen gelten für alle {rows.length} geladenen Produkte, unabhängig von den übrigen Filtern.
          „Vorschlag“ heißt: aus Name oder Kategorie abgeleitet und noch nicht bestätigt. Es wird nichts zusammengeführt und im Shop nichts geändert.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">Hauptgruppe
            <select aria-label="Hauptgruppe" className={selectClass} value={activeMain ? filters.haupt : 'all'} onChange={e => setGroup(e.target.value)}>
              <option value="all">Alle Hauptgruppen ({rows.length})</option>
              {tree.map(n => <option key={n.main} value={n.main}>{n.main} ({n.count})</option>)}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">Untergruppe
            <select aria-label="Untergruppe" className={selectClass} disabled={!activeMain} value={activeMain?.subs.some(s => s.sub === filters.unter) ? filters.unter : 'all'}
              onChange={e => setGroup(filters.haupt, e.target.value)}>
              <option value="all">{activeMain ? `Alle Untergruppen (${activeMain.count})` : 'Erst Hauptgruppe wählen'}</option>
              {activeMain?.subs.map(s => <option key={s.sub} value={s.sub}>{s.sub} ({s.count}{s.suggested ? `, davon ${s.suggested} Vorschlag` : ''})</option>)}
            </select>
          </label>
        </div>
        <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="catalog-tree">
          {tree.map(n => <li key={n.main} className="min-w-0">
            <button type="button" className="text-left text-sm font-medium hover:underline" onClick={() => setGroup(n.main)}>{n.main} <span className="tabular-nums text-muted-foreground">· {n.count}</span></button>
            {n.main !== CATALOG_REVIEW && <ul className="mt-1 space-y-0.5">
              {n.subs.map(s => <li key={s.sub}>
                <button type="button" className="break-words text-left text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => setGroup(n.main, s.sub)}>
                  {s.sub} <span className="tabular-nums">· {s.count}</span>{s.suggested > 0 && <span className="text-primary"> · {s.suggested} Vorschlag</span>}
                </button>
              </li>)}
            </ul>}
          </li>)}
        </ul>
        <div className="flex flex-wrap gap-2" aria-label="Prüffilter">
          {checks.map(([label, value, key, option]) => <Button key={label} type="button" size="sm" aria-pressed={params.get(key) === option} variant={params.get(key) === option ? 'default' : 'outline'}
            onClick={() => set(key, params.get(key) === option ? 'all' : option)}>{label}: <span className="ml-1 tabular-nums">{value}</span></Button>)}
        </div>
      </section>
      <section aria-label="Filter" className="space-y-2">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <label className="col-span-2 min-w-0 space-y-1 text-xs text-muted-foreground">Suche
            <Input aria-label="Suche" className="h-9" value={filters.q} onChange={e => set('q', e.target.value)} placeholder="Name oder Artikelnummer" />
          </label>
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">Warengruppe (Quelle)
            <select aria-label="Warengruppe (Quelle)" className={selectClass} value={filters.gruppe} onChange={e => set('gruppe', e.target.value)}>
              <option value="all">Alle</option><option value={NO_GROUP}>Ohne Warengruppe</option>
              {groups.map(g => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          {FILTERS.map(f => <label key={f.key} className="min-w-0 space-y-1 text-xs text-muted-foreground">{f.label}
            <select aria-label={f.label} className={selectClass} value={filters[f.key]} onChange={e => set(f.key, e.target.value)}>
              {f.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>)}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span role="status">{filtered.length} von {rows.length} Produkten</span>
          {activeFilters && <Button variant="ghost" size="sm" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Filter zurücksetzen</Button>}
        </div>
      </section>
      {visible.length === 0
        ? <p className="py-10 text-center text-sm text-muted-foreground">Keine Produkte für diese Auswahl.</p>
        : <ul className="border-t border-border">{visible.map(r => <Row key={r.product.id} r={r} onDecide={canDecide ? action => setTarget({ id: r.product.id, action }) : undefined} />)}</ul>}
      <nav aria-label="Seiten" className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>Seite {page} von {pages}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => set('seite', String(page - 1), true)}><ChevronLeft className="mr-1 h-4 w-4" />Zurück</Button>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => set('seite', String(page + 1), true)}>Weiter<ChevronRight className="ml-1 h-4 w-4" /></Button>
        </div>
      </nav>
    </>}
    {canDecide && target && <CommerceReviewDialog key={mfaRound} row={targetRow} action={target.action} decide={decide!} getAal={getAal!}
      reload={() => refetch()} onClose={() => setTarget(null)} onNeedMfa={MfaDialog ? () => setMfaOpen(true) : undefined} />}
    {canDecide && bulk && !mfaOpen && <CommerceBulkDialog key={`${bulk}-${mfaRound}`} action={bulk} rows={bulkCandidates(rows, bulk)} notReleasable={notReleasableCount(rows)}
      decide={decide!} getAal={getAal!} reload={() => refetch()} onClose={() => setBulk(null)} onNeedMfa={MfaDialog ? () => setMfaOpen(true) : undefined} />}
    {MfaDialog && <MfaDialog open={mfaOpen} purpose="commerce_channel_review" reason="Für die Commerce-Entscheidung bitte mit dem 6-stelligen Authenticator-Code bestätigen."
      onClose={() => setMfaOpen(false)} onSuccess={() => { setMfaRound(n => n + 1); setMfaOpen(false); }} />}
  </div>;
}
