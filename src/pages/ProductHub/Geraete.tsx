import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Cpu, Plus, Star, Lock, Loader2, Search, Sparkles, Power, MoreHorizontal, SlidersHorizontal, X, Image, FileText, Pencil } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ProductHubWorkspace, productStatusLabel } from '@/components/producthub/ProductHubWorkspace';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { phTone, phToneClass, PH_STATUS, PH_APPLICATIONS, phSlug } from '@/lib/producthub/config';
import { phCreateProduct, phGetProduct, phUpdateProduct, phUpsertChannel } from '@/lib/producthub/api';
import { useAuth } from '@/hooks/useAuth';
import { EnrichProductButton } from '@/components/producthub/EnrichProductButton';
import { WebPreviewButton } from '@/components/producthub/WebPreviewButton';
import { ImportFromArtikelButton } from '@/components/producthub/ImportFromArtikelButton';
import { BulkPublishButton } from '@/components/producthub/BulkPublishButton';
import { WebReleaseButton } from '@/components/producthub/WebReleaseButton';
import { usePhChannels, phIsActiveOn, type PhChannel } from '@/lib/producthub/useChannels';
import { toggleProductSite } from '@/lib/producthub/siteToggle';
import { pushGlobalProduct } from '@/lib/producthub/globalRelease';
import type { BulkMapping } from '@/lib/producthub/bulkPublish';
import ReauthDialog from '@/components/ReauthDialog';
import { CommerceSwitch, CommerceSwitchBulkDialog } from '@/components/producthub/CommerceSwitch';
import { ProductGroupsButton } from '@/components/producthub/ProductGroupsDialog';
import { MarketBulkReleaseDE } from '@/components/producthub/MarketBulkReleaseDE';
import { bulkSwitchTargets, isCommerceOn, COMMERCE_CHANNEL_CODE } from '@/lib/producthub/commerceSwitch';
import { liveSwitchDeps } from '@/lib/producthub/commerceSwitchLive';
import { devicePage, devicePageSize, devicesFirst } from '@/lib/producthub/deviceList';

const db = supabase as any;

function WebsiteStatusControl({ site, active, enabled, busy, onToggle }: {
  site: PhChannel; active: boolean; enabled: boolean; busy: boolean; onToggle: () => void;
}) {
  if (!enabled || ['us', 'usa'].includes(site.code)) return <span className="break-words" title={['us', 'usa'].includes(site.code) ? 'US bleibt ausgenommen' : 'Änderung nur durch Super Admin'}>{site.label}</span>;
  return (
    <Button variant="link" disabled={busy} className="h-auto p-0 text-xs font-normal text-inherit whitespace-normal justify-start text-left"
      title={`${active ? 'Deaktivieren' : 'Aktivieren'} auf ${site.label}`} aria-label={`${site.label} ${active ? 'deaktivieren' : 'aktivieren'}`}
      onClick={event => { event.stopPropagation(); onToggle(); }}>
      <span className="break-words">{site.label}</span>
      <Power className="shrink-0" aria-hidden="true" />
    </Button>
  );
}

export default function ProductHubGeraete() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const setPage = (page: number) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (page === 1) next.delete('page'); else next.set('page', String(page));
    return next;
  }, { replace: true });
  const { roles } = useAuth();
  const { channels: sites } = usePhChannels();
  const canWrite = (roles || []).some((r: string) => ['Super Admin', 'Admin'].includes(r));
  const isSuperAdmin = (roles || []).includes('Super Admin');
  const toggleLock = useRef(false);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleResult, setToggleResult] = useState<{ title: string; note: string } | null>(null);
  const [commerceBulk, setCommerceBulk] = useState<boolean | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [media, setMedia] = useState<Record<string, number>>({});
  const [docs, setDocs] = useState<Record<string, number>>({});
  const [conf, setConf] = useState<Record<string, number>>({});
  const [chans, setChans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [fCat, setFCat] = useState('all');
  const [fStatus, setFStatus] = useState('all');
  const [fSite, setFSite] = useState('all');
  const [fFlag, setFFlag] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [enrichOpen, setEnrichOpen] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [enrichRes, setEnrichRes] = useState<any>(null);

  const ENRICH_FIELDS = ['short_description', 'long_description', 'wavelengths', 'power', 'fluence',
    'pulse_duration', 'frequency', 'spot_sizes', 'cooling', 'laser_class', 'intended_use',
    'manufacturer', 'seo_title', 'seo_description'];

  const runEnrich = async (mode: 'preview' | 'apply') => {
    setEnrichBusy(true);
    try {
      const ids = filtered.filter(p => ENRICH_FIELDS.some(f => !String(p[f] ?? '').trim())).map(p => p.id);
      const { data, error } = await supabase.functions.invoke('product-hub-enrich', {
        body: { mode, productIds: ids, limit: 40 },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      setEnrichRes(data);
      if (mode === 'apply') { toast.success(`${(data as any).filled} Geräte ergänzt`); await load(); }
    } catch (e: any) { toast.error(e.message || 'Anreicherung fehlgeschlagen'); }
    finally { setEnrichBusy(false); }
  };


  const load = async () => {
    setLoading(true);
    const [p, m, d, c, pc] = await Promise.all([
      db.from('ph_products').select('*').order('sort_order').order('name'),
      db.from('ph_media').select('product_id'),
      db.from('ph_documents').select('product_id'),
      db.from('ph_conflicts').select('product_id').is('resolved_at', null),
      db.from('ph_product_channels').select('*'),
    ]);
    const cnt = (arr: any[]) => { const r: Record<string, number> = {}; (arr || []).forEach(x => { r[x.product_id] = (r[x.product_id] || 0) + 1; }); return r; };
    setRows(p.data || []); setMedia(cnt(m.data)); setDocs(cnt(d.data)); setConf(cnt(c.data));
    setChans(pc.data || []);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  /** Eingeschaltete Geräte eigens lesen: die allgemeine Kanalliste kann die Zeilengrenze überschreiten. */
  const [commerceOn, setCommerceOn] = useState<Set<string>>(new Set());
  const reloadCommerce = async () => {
    const { data } = await db.from('ph_product_channels').select('product_id,status,publish_state,hold')
      .eq('channel_code', COMMERCE_CHANNEL_CODE).eq('status', 'published').eq('hold', false).limit(5000);
    if (data) setCommerceOn(new Set((data as any[]).filter(isCommerceOn).map(row => row.product_id)));
  };
  useEffect(() => { void reloadCommerce(); }, []);

  const pendingFor = (id: string) => chans.some(c => c.product_id === id && c.has_pending_changes);

  // Auswahl = feste Anwendungen plus alle Kategorien, die an den geladenen Geräten stehen.
  const catOptions = useMemo(() => {
    const extra = new Set<string>();
    rows.forEach(p => [...(p.categories || []), ...(p.applications || [])].forEach((c: unknown) => {
      const v = typeof c === 'string' ? c.trim() : '';
      if (v && !(PH_APPLICATIONS as readonly string[]).includes(v)) extra.add(v);
    }));
    return [...PH_APPLICATIONS, ...[...extra].sort((x, y) => x.localeCompare(y, 'de'))];
  }, [rows]);

  const filtered = useMemo(() => rows.filter(p => {
    const t = phTone(p, { conflicts: conf[p.id], media: media[p.id], documents: docs[p.id], pending: pendingFor(p.id) });
    if (q) {
      const s = `${p.name} ${p.model} ${p.sku} ${p.alix_product_id} ${p.slug}`.toLowerCase();
      if (!s.includes(q.toLowerCase())) return false;
    }
    if (fCat !== 'all' && ![...(p.categories || []), ...(p.applications || [])].some((c: unknown) => typeof c === 'string' && c.trim() === fCat)) return false;
    if (fStatus !== 'all' && p.status !== fStatus) return false;
    if (fSite === 'com' && !p.active_com) return false;
    if (fSite === 'de' && !p.active_de) return false;
    if (fFlag === 'smart' && !(p.smart_ki && Object.keys(p.smart_ki).length)) return false;
    if (fFlag === 'mdr' && p.mdr_status) return false;
    if (fFlag === 'conflict' && !conf[p.id]) return false;
    if (fFlag === 'nomedia' && media[p.id]) return false;
    if (fFlag === 'nodocs' && docs[p.id]) return false;
    if (fFlag === 'sync' && t.tone !== 'blue') return false;
    return true;
  }), [rows, q, fCat, fStatus, fSite, fFlag, conf, media, docs, chans]);

  const ordered = useMemo(() => devicesFirst(filtered), [filtered]);
  const pageSize = devicePageSize(searchParams.get('pageSize'));
  const pagination = devicePage(ordered, Number(searchParams.get('page') || 1), pageSize);
  const filterKey = JSON.stringify([q, fCat, fStatus, fSite, fFlag]);
  const previousFilters = useRef(filterKey);
  useEffect(() => {
    if (previousFilters.current !== filterKey) {
      previousFilters.current = filterKey;
      setPage(1);
    }
  }, [filterKey]);

  const pageControls = <nav aria-label="Seiten der Geräteliste" className="flex flex-wrap items-center gap-3">
    <span className="text-sm text-muted-foreground">{pagination.start}–{pagination.end} von {filtered.length} · Seite {pagination.page} von {pagination.pages}</span>
    <Select value={String(pageSize)} onValueChange={value => setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('pageSize', value);
      next.delete('page');
      return next;
    }, { replace: true })}>
      <SelectTrigger aria-label="Einträge pro Seite" className="w-[170px]"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="30">30 pro Seite</SelectItem>
        <SelectItem value="50">50 pro Seite</SelectItem>
        <SelectItem value="100">100 pro Seite</SelectItem>
        <SelectItem value="all">Alle anzeigen</SelectItem>
      </SelectContent>
    </Select>
    <Button size="sm" variant="outline" disabled={loading || pagination.page === 1} onClick={() => setPage(pagination.page - 1)}>Vorherige Seite</Button>
    <Button size="sm" variant="outline" disabled={loading || pagination.page === pagination.pages} onClick={() => setPage(pagination.page + 1)}>Nächste Seite</Button>
  </nav>;

  const createNew = async () => {
    const name = window.prompt('Name des neuen Geräts?');
    if (!name) return;
    try {
      const id = await phCreateProduct({ name, slug: phSlug(name), status: 'draft' });
      toast.success('Gerät angelegt');
      nav(`/product-hub/geraete/${id}`);
    } catch (e: any) { toast.error(e.message); }
  };

  const applyToggle = async (product: any, site: PhChannel, currentlyActive: boolean): Promise<string> => {
    const [freshProduct, channelResult] = await Promise.all([
      phGetProduct(product.id),
      db.from('ph_product_channels').select('*').eq('product_id', product.id).eq('channel_code', site.code).maybeSingle(),
    ]);
    if (channelResult.error) throw channelResult.error;
    if (phIsActiveOn(freshProduct, site.code, channelResult.data) !== currentlyActive) throw new Error('Webseitenstatus wurde inzwischen geändert; bitte den aktualisierten Stand prüfen.');
    let mappings: BulkMapping[] = [];
    if (!currentlyActive) {
      const { data, error } = await supabase.from('ph_lang_sync_map').select('product_id,site_code,remote_product_id,verified_at').eq('product_id', product.id).eq('site_code', site.code);
      if (error) throw error;
      mappings = (data || []) as BulkMapping[];
    }
    return toggleProductSite({ id: product.id, name: product.name }, { code: site.code, name: site.label, is_active: site.is_active }, !currentlyActive,
      channelResult.data, mappings, { updateProduct: phUpdateProduct, updateChannel: phUpsertChannel, pushGlobal: async (id, channel) => { await pushGlobalProduct(id, channel); } });
  };

  const assertSuperAdmin = async () => {
    const { data: allowed, error: roleError } = await supabase.rpc('has_role', { check_role: 'Super Admin' });
    if (roleError || !allowed) throw new Error('Nur der Super Admin darf Webseitenfreigaben ändern');
  };

  const toggleSite = async (product: any, site: PhChannel, currentlyActive: boolean) => {
    if (toggleLock.current || !isSuperAdmin || ['us', 'usa'].includes(site.code)) return;
    if (currentlyActive && !confirm(`${product.name} ausschließlich auf ${site.label} deaktivieren? Andere Webseiten bleiben unverändert.`)) return;
    toggleLock.current = true; setToggleBusy(true);
    try {
      await assertSuperAdmin();
      const note = await applyToggle(product, site, currentlyActive);
      setToggleResult({ title: `${product.name} · ${site.label}`, note });
    } catch (error) {
      setToggleResult({ title: `${product.name} · ${site.label}`, note: error instanceof Error ? error.message : 'Webseitenstatus konnte nicht geändert werden' });
    } finally {
      await load(); toggleLock.current = false; setToggleBusy(false);
    }
  };

  /** Deaktiviert das Gerät auf allen Webseiten aus „Aktiviert auf“ (ohne US), nacheinander, ohne automatische Wiederholung. */
  const deactivateAllActive = async (product: any, active: PhChannel[]) => {
    const targets = active.filter(site => !['us', 'usa'].includes(site.code));
    if (toggleLock.current || !isSuperAdmin || !targets.length) return;
    if (!confirm(`${product.name} auf allen aktivierten Webseiten deaktivieren?\n${targets.map(t => t.label).join(', ')}`)) return;
    toggleLock.current = true; setToggleBusy(true);
    const lines: string[] = [];
    try {
      await assertSuperAdmin();
      for (const site of targets) {
        try { lines.push(`${site.label}: ${await applyToggle(product, site, true)}`); }
        catch (error) { lines.push(`${site.label}: ${error instanceof Error ? error.message : 'Fehler'}`); }
      }
    } catch (error) { lines.push(error instanceof Error ? error.message : 'Fehler'); }
    finally {
      setToggleResult({ title: `${product.name} · alle aktivierten Webseiten deaktivieren`, note: lines.join('\n') });
      await load(); toggleLock.current = false; setToggleBusy(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <ProductHubWorkspace />
      <PageHeader title="Geräte" subtitle="Product Hub" icon={Cpu}
        actions={canWrite ? (
          <div className="flex flex-wrap gap-2">
            {isSuperAdmin && <MarketBulkReleaseDE canManage />}
            <ProductGroupsButton canWrite={canWrite} canDelete={isSuperAdmin} onChanged={load} />
            <Popover>
              <PopoverTrigger asChild><Button size="sm" variant="outline"><MoreHorizontal className="h-4 w-4 mr-2" /> Weitere Aktionen</Button></PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-2">
                {isSuperAdmin && <BulkPublishButton onDone={load} />}
                {isSuperAdmin && <Button size="sm" variant="outline" onClick={() => setCommerceBulk(true)}>ALIX Commerce: alle Geräte an</Button>}
                {isSuperAdmin && <Button size="sm" variant="outline" onClick={() => setCommerceBulk(false)}>ALIX Commerce: alle Geräte aus</Button>}
                <Button size="sm" variant="outline" onClick={() => { setEnrichRes(null); setEnrichOpen(true); }}><Sparkles className="w-4 h-4 mr-1" /> Daten anreichern</Button>
                <ImportFromArtikelButton onDone={load} />
              </PopoverContent>
            </Popover>
            <Button size="sm" onClick={createNew}><Plus className="w-4 h-4 mr-1" /> Neues Gerät</Button>
          </div>
        ) : undefined} />

      <section aria-label="Gerätefilter" className="space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input aria-label="Geräte suchen" value={q} onChange={e => setQ(e.target.value)} placeholder="Gerät, Modell oder Artikelnummer suchen…" className="pl-8" />
          </div>
          <Select value={fCat} onValueChange={setFCat}>
            <SelectTrigger className="w-[190px]"><SelectValue placeholder="Kategorie" /></SelectTrigger>
            <SelectContent><SelectItem value="all">Alle Kategorien</SelectItem>
              {catOptions.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={fStatus} onValueChange={setFStatus}>
            <SelectTrigger className="w-[150px]"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent><SelectItem value="all">Alle Status</SelectItem>
              {PH_STATUS.map(s => <SelectItem key={s} value={s}>{productStatusLabel(s)}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant={showFilters ? 'secondary' : 'outline'} onClick={() => setShowFilters(value => !value)} aria-expanded={showFilters} aria-controls="device-extra-filters"><SlidersHorizontal className="w-4 h-4 mr-2" /> Weitere Filter{(fSite !== 'all' || fFlag !== 'all') && <span className="ml-2">·</span>}</Button>
        </div>
        <div id="device-extra-filters" hidden={!showFilters}>
          <div className="flex flex-wrap gap-2">
          <Select value={fSite} onValueChange={setFSite}>
            <SelectTrigger className="w-[150px]"><SelectValue placeholder="Webseite" /></SelectTrigger>
            <SelectContent><SelectItem value="all">Alle Webseiten</SelectItem>
              <SelectItem value="com">COM aktiv</SelectItem><SelectItem value="de">DE aktiv</SelectItem></SelectContent>
          </Select>
          <Select value={fFlag} onValueChange={setFFlag}>
            <SelectTrigger className="w-[190px]"><SelectValue placeholder="Filter" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Ohne Zusatzfilter</SelectItem>
              <SelectItem value="smart">Smart KI</SelectItem>
              <SelectItem value="mdr">MDR fehlt</SelectItem>
              <SelectItem value="conflict">Konflikte</SelectItem>
              <SelectItem value="nomedia">Fehlende Bilder</SelectItem>
              <SelectItem value="nodocs">Fehlende Dokumente</SelectItem>
              <SelectItem value="sync">Änderung wartet</SelectItem>
            </SelectContent>
          </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{loading ? 'Geräte werden geladen…' : `${filtered.length} von ${rows.length} Geräten`}</span>
          {(q || [fCat, fStatus, fSite, fFlag].some(value => value !== 'all')) && <Button variant="ghost" size="sm" onClick={() => { setQ(''); setFCat('all'); setFStatus('all'); setFSite('all'); setFFlag('all'); }}><X className="w-4 h-4 mr-2" /> Filter zurücksetzen</Button>}
        </div>
      </section>

      {!loading && pageControls}
      <section aria-label="Geräteliste" className="border-y border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[220px]">Gerät</TableHead><TableHead>Kategorie</TableHead>
                <TableHead className="min-w-[160px]">Deaktiviert auf</TableHead>
                <TableHead className="min-w-[160px]">Aktiviert auf</TableHead>
                <TableHead>ALIX Commerce</TableHead>
                <TableHead className="min-w-[140px]">Prüfstand</TableHead>
                <TableHead>Medien</TableHead><TableHead className="text-right">Aktionen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableRow><TableCell colSpan={8} className="text-center py-8"><Loader2 className="w-4 h-4 animate-spin inline" /></TableCell></TableRow>}
              {!loading && filtered.length === 0 && <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{rows.length ? 'Keine Geräte für diese Filter.' : 'Keine Geräte vorhanden.'}</TableCell></TableRow>}
              {pagination.items.map(p => {
                const t = phTone(p, { conflicts: conf[p.id], media: media[p.id], documents: docs[p.id], pending: pendingFor(p.id) });
                const disabledSites = sites.filter(site => !phIsActiveOn(p, site.code,
                  chans.find(c => c.product_id === p.id && c.channel_code === site.code)));
                const activeSites = sites.filter(site => phIsActiveOn(p, site.code,
                  chans.find(c => c.product_id === p.id && c.channel_code === site.code)));
                return (
                  <TableRow key={p.id} className="cursor-pointer" onClick={() => nav(`/product-hub/geraete/${p.id}`)}>
                    <TableCell className="font-medium">
                      <span className="flex items-center gap-2">
                        {p.hero_image_url && <img src={p.hero_image_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded border border-border bg-muted object-contain" />}
                        <span className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${phToneClass(t.tone)}`} title={t.label} />
                        {p.name}
                        {p.featured && <Star className="w-3.5 h-3.5 text-primary" />}
                        {p.protected && <Lock className="w-3.5 h-3.5 text-muted-foreground" />}
                        </span>
                      </span>
                      <div className="mt-1 text-xs font-normal text-muted-foreground">{[p.model, p.sku].filter(Boolean).join(' · ') || '—'}</div>
                      <div className="mt-1 text-xs font-normal text-muted-foreground">{new Date(p.updated_at).toLocaleDateString('de-DE')}</div>
                    </TableCell>
                    <TableCell className="text-xs">{(p.categories || []).concat(p.applications || []).slice(0, 2).join(', ') || '—'}</TableCell>
                    <TableCell className="text-xs">
                      {disabledSites.length ? (
                        <ul className="space-y-1" aria-label={`Deaktivierte Webseiten für ${p.name}`}>
                          {disabledSites.map(site => (
                            <li key={site.code} className="flex items-start gap-1.5 text-destructive" title="Im Product Hub deaktiviert; tatsächlicher Webseitenstand nicht bestätigt">
                              <span aria-hidden="true" className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
                              <WebsiteStatusControl site={site} active={false} enabled={isSuperAdmin} busy={toggleBusy} onToggle={() => toggleSite(p, site, false)} />
                            </li>
                          ))}
                        </ul>
                      ) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {activeSites.length ? (
                        <ul className="space-y-1" aria-label={`Aktivierte Webseiten für ${p.name}`}>
                          {activeSites.map(site => (
                            <li key={site.code} className="flex items-start gap-1.5 text-success" title="Im Product Hub aktiviert; tatsächlicher Webseitenstand nicht bestätigt">
                              <span aria-hidden="true" className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                              <WebsiteStatusControl site={site} active enabled={isSuperAdmin} busy={toggleBusy} onToggle={() => toggleSite(p, site, true)} />
                            </li>
                          ))}
                          {isSuperAdmin && activeSites.some(site => !['us', 'usa'].includes(site.code)) && (
                            <li onClick={event => event.stopPropagation()}>
                              <Button size="sm" variant="destructive" className="h-6 px-2 text-[11px] mt-1" disabled={toggleBusy}
                                onClick={() => deactivateAllActive(p, activeSites)}>Deaktivieren</Button>
                            </li>
                          )}
                        </ul>
                      ) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell onClick={e => e.stopPropagation()}>
                      <CommerceSwitch productId={p.id} name={p.name} on={commerceOn.has(p.id)} deps={isSuperAdmin ? liveSwitchDeps : undefined} MfaDialog={ReauthDialog} onChanged={() => void reloadCommerce()} />
                    </TableCell>
                    <TableCell className="space-y-1.5"><Badge variant="outline">{productStatusLabel(p.status)}</Badge><div className="text-xs text-muted-foreground">{t.label}</div><div className="text-xs text-muted-foreground">MDR: {p.mdr_status || 'offen'}</div></TableCell>
                    <TableCell className="text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><Image className="h-3.5 w-3.5" />{media[p.id] || 0}</span><span className="mt-2 flex items-center gap-1.5"><FileText className="h-3.5 w-3.5" />{docs[p.id] || 0}</span></TableCell>
                    <TableCell onClick={e => e.stopPropagation()}>
                      <div className="flex flex-col items-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => nav(`/product-hub/geraete/${p.id}`)}><Pencil className="h-4 w-4 mr-1.5" />{canWrite ? 'Bearbeiten' : 'Öffnen'}</Button>
                        {isSuperAdmin && <WebReleaseButton product={p} sites={sites} activeCodes={activeSites.map(site => site.code)} onDone={load} />}
                        <Popover>
                          <PopoverTrigger asChild><Button variant="ghost" size="sm" aria-label={`Weitere Aktionen für ${p.name}`} title="Weitere Aktionen"><MoreHorizontal className="h-4 w-4" /></Button></PopoverTrigger>
                          <PopoverContent align="end" className="w-64 space-y-3">
                            <div className="flex items-center gap-2">{canWrite && <EnrichProductButton productId={p.id} productName={p.name} variant="icon" onDone={load} />}
                        <WebPreviewButton productId={p.id} product={p} variant="icon" />
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
      </section>
      {!loading && pagination.pages > 1 && pageControls}

      {commerceBulk !== null && <CommerceSwitchBulkDialog enabled={commerceBulk} items={bulkSwitchTargets(filtered, commerceOn, commerceBulk)} deps={liveSwitchDeps} MfaDialog={ReauthDialog}
        onClose={() => setCommerceBulk(null)} onDone={() => void reloadCommerce()} />}
      <Dialog open={!!toggleResult} onOpenChange={open => { if (!open) setToggleResult(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{toggleResult?.title}</DialogTitle></DialogHeader>
          <p className="text-sm whitespace-pre-line" role="status">{toggleResult?.note}</p>
          <DialogFooter><Button variant="outline" onClick={() => setToggleResult(null)}>Schließen</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={enrichOpen} onOpenChange={setEnrichOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Fehlende Gerätedaten anreichern</DialogTitle>
          </DialogHeader>
          <div className="text-sm text-muted-foreground space-y-1">
            <p>Quellen: alix-lasers.de · alix-lasers.com · alix-laser.ae</p>
            <p>Es werden <strong>ausschließlich leere Felder</strong> gefüllt (Beschreibung, Wellenlängen, Leistung, Fluence, Pulsdauer, Frequenz, Spotgröße, Kühlung, Laserklasse, Zweckbestimmung, Hersteller, SEO). Bestehende Angaben bleiben unverändert, jede Änderung wird protokolliert.</p>
            <p>Betroffen (aktuelle Filterauswahl): <strong>{filtered.filter(p => ENRICH_FIELDS.some(f => !String(p[f] ?? '').trim())).length}</strong> Geräte.</p>
          </div>
          {enrichRes && (
            <ScrollArea className="h-[320px] border rounded-md p-2">
              <div className="space-y-2 text-xs">
                {(enrichRes.results || []).map((r: any) => (
                  <div key={r.id} className="border-b pb-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{r.name}</span>
                      <Badge variant="outline">{r.status}</Badge>
                    </div>
                    {r.filled?.length > 0 && <div className="text-muted-foreground">Felder: {r.filled.join(', ')}</div>}
                    {r.error && <div className="text-destructive">{r.error}</div>}
                    {r.sources?.length > 0 && <div className="text-muted-foreground truncate">Quelle: {r.sources.join(', ')}</div>}
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={enrichBusy} onClick={() => runEnrich('preview')}>
              {enrichBusy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Vorschau
            </Button>
            <Button disabled={enrichBusy} onClick={() => runEnrich('apply')}>
              {enrichBusy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Übernehmen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>

  );
}
