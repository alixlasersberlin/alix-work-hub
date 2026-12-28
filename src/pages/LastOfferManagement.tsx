import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, FileText, Loader2, PanelLeftClose, PanelLeftOpen, RefreshCw, Send } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import AccessDenied from '@/pages/AccessDenied';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChannelChips } from '@/components/last-offer/ChannelChips';
import { SendDialog } from '@/components/last-offer/SendDialog';
import { DetailDialog } from '@/components/last-offer/DetailDialog';
import { ChannelReadinessPanel } from '@/components/last-offer/ChannelReadiness';
import { InboundQueue } from '@/components/last-offer/InboundQueue';
import { AtTakeover } from '@/components/last-offer/AtTakeover';
import { downloadBlob, loCall, loadOriginalDetail, loadOriginals, loadReactivations, loadReplyCandidates, sha256Hex, uploadPdf, type OriginalDetail } from '@/lib/last-offer/api';
import { buildListPdf, buildSpecialOfferPdf } from '@/lib/last-offer/pdf';
import { berlinToday, CHANNEL_LABEL, CHANNELS, fmtDate, fmtMoney, isoPlusDays, STATUS_META, TENANT_SENDERS, toCsv, type Channel, type DiscountSpec, type DisplayStatus } from '@/lib/last-offer/rules';
import {
  buildRows, canCreate, filterRows, FOLLOWUP_HEADERS, FOLLOWUP_LABEL, followupRows, MESSAGE_HEADERS, messageRows, pageOf, REACTIVATION_HEADERS,
  reactivationRows, selectedIn, sortByCustomer, customerGroupKey, recommendedOffers, statRows, stats, toggleAll, type Filters, type LoOffer, type OverviewRow,
} from '@/lib/last-offer/view';

const AGE_OPTIONS = [0, 2, 3, 5, 7, 14, 30];
const QUICK = [5, 10, 15, 20, 25];
type SpecUi = { mode: 'pct' | 'eur' | 'final_net' | 'final_gross'; value: string };
const toSpec = (u: SpecUi, overrides?: Record<string, { mode: 'pct' | 'eur'; value: number }>): DiscountSpec => {
  const value = Number(String(u.value).replace(/\./g, '').replace(',', '.'));
  const has = overrides && Object.keys(overrides).length > 0;
  if (!(value > 0)) return { mode: 'none', ...(has ? { lineOverrides: overrides } : {}) };
  if (u.mode === 'final_net' || u.mode === 'final_gross') return { mode: 'final', value, basis: u.mode === 'final_net' ? 'net' : 'gross' };
  return { mode: u.mode, value, ...(has ? { lineOverrides: overrides } : {}) };
};
const num = (v: string | null, d: number) => { const n = Number(v); return Number.isFinite(n) && v !== null && v !== '' ? n : d; };

export default function LastOfferManagement() {
  const { roles, profile } = useAuth() as any;
  const isSuperAdmin = Array.isArray(roles) && roles.includes('Super Admin'); // exakt, ohne Vererbung
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const set = (patch: Record<string, string | null>) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
    return next;
  }, { replace: true });

  const test = params.get('bereich') !== 'produktiv';
  const tab = params.get('tab') || 'angebote';
  const filters: Filters = {
    minAge: num(params.get('alter'), 0), status: (params.get('status') as Filters['status']) || 'alle', awaitingReply: params.get('antwort') === '1',
    followupDue: params.get('wv') === '1', sendError: params.get('fehler') === '1', search: params.get('q') || '',
  };
  const page = Math.max(1, num(params.get('seite'), 1));
  const size = [25, 50, 100].includes(num(params.get('groesse'), 25)) ? num(params.get('groesse'), 25) : 25;

  const state = useQuery({ queryKey: ['lo-state'], queryFn: () => loCall('state'), enabled: isSuperAdmin });
  const originals = useQuery({ queryKey: ['lo-originals', test], queryFn: () => loadOriginals(test), enabled: isSuperAdmin });
  const reacts = useQuery({ queryKey: ['lo-reacts', test], queryFn: () => loadReactivations(test), enabled: isSuperAdmin });
  const candidates = useQuery({ queryKey: ['lo-candidates', test], queryFn: () => loadReplyCandidates(test), enabled: isSuperAdmin && tab === 'wiedervorlagen' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['lo-originals'] }); qc.invalidateQueries({ queryKey: ['lo-reacts'] }); qc.invalidateQueries({ queryKey: ['lo-candidates'] }); };

  const los = useMemo(() => reacts.data?.los ?? [], [reacts.data]);
  const messages = useMemo(() => reacts.data?.messages ?? [], [reacts.data]);
  const rows = useMemo(() => buildRows(originals.data ?? [], los, messages), [originals.data, los, messages]);
  const filtered = useMemo(() => filterRows(rows, filters), [rows, JSON.stringify(filters)]); // eslint-disable-line react-hooks/exhaustive-deps
  const dateDirection = params.get('datum_sort') === 'desc' ? 'desc' : 'asc';
  const sorted = useMemo(() => sortByCustomer(filtered, dateDirection), [filtered, dateDirection]);
  const recommendations = useMemo(() => recommendedOffers(rows), [rows]);
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const visible = pageOf(sorted, Math.min(page, pages), size);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => { setSelected(new Set()); }, [test]);
  const chosen = selectedIn(filtered, selected); // nur aktuell gefilterte Angebote
  const [panelOpen, setPanelOpen] = useState(true);
  const [detail, setDetail] = useState<string | null>(null);
  const [sendFor, setSendFor] = useState<LoOffer[] | null>(null);

  // ----- Neues Sonderangebot -----
  const [uniform, setUniform] = useState<SpecUi>({ mode: 'pct', value: '10' });
  const [perOffer, setPerOffer] = useState<Record<string, SpecUi>>({});
  const [perLine, setPerLine] = useState<Record<string, Record<string, { mode: 'pct' | 'eur'; value: number }>>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, OriginalDetail | null>>({});
  const [reason, setReason] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [batchId, setBatchId] = useState(() => crypto.randomUUID());
  const [creating, setCreating] = useState(false);
  const validityDays = state.data?.settings?.default_validity_days ?? 5;
  useEffect(() => { if (!validUntil) setValidUntil(isoPlusDays(berlinToday(), validityDays)); }, [validityDays]); // eslint-disable-line react-hooks/exhaustive-deps

  const creatable = chosen.filter(canCreate);
  const items = creatable.map((r) => ({ offer_id: r.original.id, spec: toSpec(perOffer[r.original.id] ?? uniform, perLine[r.original.id]) }));
  const previewKey = JSON.stringify(items);
  const preview = useQuery({
    queryKey: ['lo-preview', test, previewKey],
    queryFn: async () => {
      const out: any[] = [];
      for (let i = 0; i < items.length; i += 100) out.push(...(await loCall('preview', { test, items: items.slice(i, i + 100) })).items);
      return new Map<string, any>(out.map((x) => [x.offer_id, x]));
    },
    enabled: isSuperAdmin && items.length > 0 && items.length <= 500, staleTime: 15000, placeholderData: (p) => p,
  });
  const okCount = creatable.filter((r) => preview.data?.get(r.original.id)?.ok).length;

  const expand = async (id: string) => {
    setExpanded(expanded === id ? null : id);
    if (!(id in details)) setDetails({ ...details, [id]: await loadOriginalDetail(test, id) });
  };

  const create = async () => {
    if (reason.trim().length < 3) { toast.error('Bitte einen Grund angeben.'); return; }
    if (!items.length) return;
    setCreating(true);
    const made: LoOffer[] = []; const errors: string[] = [];
    try {
      for (let i = 0; i < items.length; i += 25) {
        const r = await loCall('create', { test, batch_id: batchId, reason: reason.trim(), valid_until: validUntil, items: items.slice(i, i + 25) });
        for (const it of r.items) {
          if (!it.ok) { errors.push(`${it.number ?? it.offer_id}: ${it.error}`); continue; }
          made.push(it.lo);
          if (it.upload) {
            const blob = await buildSpecialOfferPdf(it.lo, profile?.full_name || profile?.display_name || 'Alix Lasers');
            await uploadPdf(it.upload.path, it.upload.token, blob);
            await loCall('pdf_done', { id: it.lo.id, sha256: await sha256Hex(await blob.arrayBuffer()) });
          }
        }
      }
      if (made.length) toast.success(`${made.length} Sonderangebot(e) mit PDF vorbereitet.`);
      if (errors.length) toast.error(errors.slice(0, 4).join('\n'));
      if (!errors.length) { setBatchId(crypto.randomUUID()); setReason(''); setPerOffer({}); setPerLine({}); }
      refresh();
      if (made.length) setSendFor(made);
    } catch (e: any) { toast.error(`${e.message} – bereits angelegte Sonderangebote bleiben erhalten; erneutes Anlegen erzeugt keine Dubletten.`); refresh(); }
    setCreating(false);
  };

  // ----- Exporte -----
  const exportData = async (kind: 'reaktivierungen' | 'verlauf' | 'wiedervorlagen' | 'statistik', format: 'csv' | 'pdf', base: OverviewRow[]) => {
    const withLo = base.filter((r) => r.lo);
    const ids = new Set(withLo.map((r) => r.lo!.id));
    const scopeLos = los.filter((l) => ids.has(l.id));
    const [title, headers, data] =
      kind === 'reaktivierungen' ? ['Reaktivierungen', REACTIVATION_HEADERS, reactivationRows(withLo)] as const
      : kind === 'verlauf' ? ['Kommunikationsverlauf', MESSAGE_HEADERS, messageRows(scopeLos, messages)] as const
      : kind === 'wiedervorlagen' ? ['Wiedervorlagen', FOLLOWUP_HEADERS, followupRows(scopeLos)] as const
      : ['Statistik', ['Kennzahl', 'Wert'], statRows(stats(scopeLos, messages.filter((m) => ids.has(m.lo_offer_id))))] as const;
    if (!data.length) { toast.error('Keine Daten für diesen Export.'); return; }
    try {
      await loCall('export_log', { kind, format, count: data.length, test }); // Export wird protokolliert, sonst kein Export
      const name = `last-offer-${kind}${test ? '-TEST' : ''}-${berlinToday()}`;
      if (format === 'csv') downloadBlob(new Blob([toCsv([...headers], data as unknown[][])], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
      else downloadBlob(await buildListPdf(`ALIX Last Offer – ${title}`, `${test ? 'TESTDATEN · ' : ''}Stand ${new Date().toLocaleString('de-DE')} · ${data.length} Einträge`, [...headers], data as unknown[][], test), `${name}.pdf`);
    } catch (e: any) { toast.error(e.message); }
  };

  if (!isSuperAdmin) return <AccessDenied />;
  const detailRow = rows.find((r) => r.history.some((h) => h.id === detail));
  const detailLo = detailRow?.history.find((h) => h.id === detail) ?? null;
  const loading = originals.isLoading || reacts.isLoading;
  const live = state.data?.settings?.live_enabled === true;
  const sendable = chosen.filter((r) => r.lo && !r.lo.closed_at && !r.lo.outcome && r.lo.pdf_path).map((r) => r.lo!);
  const exportScope = chosen.length ? chosen : filtered;

  return (
    <div className="space-y-4 p-3 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">ALIX Last Offer Management</h1>
          <p className="text-sm text-muted-foreground">Offene Angebote mit einem letzten Sonderangebot reaktivieren · nur Super Admin</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-md border border-border text-sm" role="group" aria-label="Bereich">
            <button type="button" className={`px-3 py-1.5 ${test ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`} onClick={() => set({ bereich: null, seite: null })}>Testbereich</button>
            <button type="button" className={`px-3 py-1.5 ${!test ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`} onClick={() => set({ bereich: 'produktiv', seite: null })}>Produktiv</button>
          </div>
          <Button variant="outline" size="sm" onClick={async () => { try { await loCall('tick'); refresh(); toast.success('Abgleich ausgeführt.'); } catch (e: any) { toast.error(e.message); } }}><RefreshCw className="mr-1.5 h-4 w-4" />Abgleich</Button>
        </div>
      </header>
      <div className={`rounded-md border px-3 py-2 text-sm ${test ? 'border-border bg-muted/40' : live ? 'border-destructive/50 bg-destructive/10' : 'border-border bg-muted/40'}`}>
        {test ? 'Testbereich: künstliche Angebote, kein Versandanbieter wird aufgerufen, Zahlen getrennt von den echten.' : live ? 'Produktiv: Versand an echte Kunden ist freigegeben.' : 'Produktiv: echte Angebote sichtbar, der Versand ist gesperrt, bis er in den Einstellungen freigegeben wird.'}
      </div>

      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'angebote' ? null : v })}>
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="angebote">Angebote</TabsTrigger>
          <TabsTrigger value="wiedervorlagen">Wiedervorlagen{los.filter((l) => l.followup_state === 'due').length ? ` (${los.filter((l) => l.followup_state === 'due').length})` : ''}</TabsTrigger>
          <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger value="austria">Austria</TabsTrigger>
          <TabsTrigger value="einstellungen">Einstellungen</TabsTrigger>
        </TabsList>

        <TabsContent value="angebote" className="mt-3">
          <div className="flex flex-col gap-4 lg:flex-row">
            <aside className={`shrink-0 rounded-lg border border-border bg-card ${panelOpen ? 'lg:w-[400px]' : 'lg:w-12'}`}>
              <button type="button" className="flex w-full items-center justify-between gap-2 border-b border-border px-3 py-2 text-sm font-semibold" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-label="Angebot / Neues Sonderangebot ein- oder ausklappen">
                {panelOpen ? <span>Angebot / Neues Sonderangebot</span> : <span className="lg:hidden">Angebot / Neues Sonderangebot</span>}
                {panelOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
              </button>
              {panelOpen && (
                <div className="space-y-3 p-3 text-sm">
                  {chosen.length === 0 ? <p className="text-muted-foreground">Bitte ein oder mehrere Angebote in der Liste markieren.</p> : (
                    <>
                      <div className="space-y-2">
                        <Label className="text-xs">Zusatzrabatt für alle markierten Angebote</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {QUICK.map((q) => <Button key={q} size="sm" variant={uniform.mode === 'pct' && uniform.value === String(q) ? 'default' : 'outline'} className="h-8 px-2.5" onClick={() => setUniform({ mode: 'pct', value: String(q) })}>{q} %</Button>)}
                        </div>
                        <SpecInput value={uniform} onChange={setUniform} />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div><Label className="text-xs">Gültig bis</Label><Input type="date" value={validUntil} min={berlinToday()} max={isoPlusDays(berlinToday(), 90)} onChange={(e) => setValidUntil(e.target.value)} /></div>
                        <div><Label className="text-xs">Verantwortlich</Label><Input value={profile?.full_name || 'Super Admin'} readOnly /></div>
                      </div>
                      <div><Label className="text-xs">Grund</Label><Textarea rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="z. B. letzte Reaktivierung vor Jahresende" /></div>

                      <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                        {chosen.map((r) => {
                          const p = preview.data?.get(r.original.id);
                          const own = perOffer[r.original.id];
                          const blocked = !canCreate(r);
                          return (
                            <div key={r.original.id} className="rounded-md border border-border p-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate font-medium">{r.original.number} · {r.original.customer}</div>
                                  <div className="text-xs text-muted-foreground">{r.original.device ?? 'ohne Gerät'} · {r.age} Tage alt</div>
                                </div>
                                {!blocked && <button type="button" className="shrink-0 text-xs underline" onClick={() => expand(r.original.id)}>{expanded === r.original.id ? 'weniger' : 'individuell'}</button>}
                              </div>
                              {blocked ? <p className="mt-1 text-xs text-muted-foreground">Sonderangebot {r.lo!.lo_number} läuft bereits ({STATUS_META[r.lo!.status].label}).</p>
                                : !p ? <p className="mt-1 text-xs text-muted-foreground">{preview.isFetching ? 'Preis wird serverseitig berechnet …' : '–'}</p>
                                : !p.ok ? <p className="mt-1 text-xs text-destructive">{p.error}</p> : (
                                  <dl className="mt-1 grid grid-cols-2 gap-x-2 text-xs">
                                    <dt className="text-muted-foreground">Altpreis brutto</dt><dd className="text-right">{fmtMoney(p.price.oldGross, p.price.currency)}</dd>
                                    <dt className="text-muted-foreground">Vorhandene Rabatte</dt><dd className="text-right">{fmtMoney(p.price.existingDiscountGross, p.price.currency)}</dd>
                                    <dt className="text-muted-foreground">Zusatzrabatt netto</dt><dd className="text-right">− {fmtMoney(p.price.extraDiscountNet, p.price.currency)} ({String(p.price.extraDiscountPct).replace('.', ',')} %)</dd>
                                    <dt className="text-muted-foreground">Neu netto</dt><dd className="text-right">{fmtMoney(p.price.newNet, p.price.currency)}</dd>
                                    <dt className="text-muted-foreground">Steuer</dt><dd className="text-right">{fmtMoney(p.price.newTax, p.price.currency)}</dd>
                                    <dt className="font-medium">Neu brutto</dt><dd className="text-right font-semibold">{fmtMoney(p.price.newGross, p.price.currency)}</dd>
                                    <dt className="text-muted-foreground">Ersparnis</dt><dd className="text-right">{fmtMoney(p.price.savingsGross, p.price.currency)}</dd>
                                  </dl>
                                )}
                              {expanded === r.original.id && !blocked && (
                                <div className="mt-2 space-y-2 border-t border-border pt-2">
                                  <label className="flex items-center gap-2 text-xs"><Checkbox checked={Boolean(own)} onCheckedChange={(v) => { const n = { ...perOffer }; if (v === true) n[r.original.id] = { ...uniform }; else delete n[r.original.id]; setPerOffer(n); }} />Eigener Rabatt für dieses Angebot</label>
                                  {own && <SpecInput value={own} onChange={(v) => setPerOffer({ ...perOffer, [r.original.id]: v })} />}
                                  <p className="text-xs font-medium">Positionen (Zusatzrabatt je Position, netto)</p>
                                  {details[r.original.id] === undefined ? <p className="text-xs text-muted-foreground">Lädt …</p> : (p?.ok ? p.price.lines : []).map((l: any) => {
                                    const o = perLine[r.original.id]?.[l.id];
                                    return (
                                      <div key={l.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-1.5 text-xs">
                                        <span className="truncate" title={l.name}>{l.quantity}× {l.name} · {fmtMoney(l.oldNet, p.price.currency)}</span>
                                        <Select value={o?.mode ?? 'pct'} onValueChange={(m) => setPerLine({ ...perLine, [r.original.id]: { ...(perLine[r.original.id] ?? {}), [l.id]: { mode: m as 'pct' | 'eur', value: o?.value ?? 0 } } })}>
                                          <SelectTrigger className="h-7 w-16 text-xs"><SelectValue /></SelectTrigger>
                                          <SelectContent><SelectItem value="pct">%</SelectItem><SelectItem value="eur">€</SelectItem></SelectContent>
                                        </Select>
                                        <Input className="h-7 w-20 text-xs" inputMode="decimal" placeholder="–" defaultValue={o ? String(o.value).replace('.', ',') : ''} aria-label={`Rabatt ${l.name}`}
                                          onBlur={(e) => {
                                            const raw = e.target.value.trim(); const cur = { ...(perLine[r.original.id] ?? {}) };
                                            if (!raw) delete cur[l.id]; else { const v = Number(raw.replace(/\./g, '').replace(',', '.')); if (!(v >= 0)) { toast.error('Ungültiger Wert'); return; } cur[l.id] = { mode: o?.mode ?? 'pct', value: v }; }
                                            setPerLine({ ...perLine, [r.original.id]: cur });
                                          }} />
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <Button className="w-full" disabled={creating || okCount === 0 || preview.isFetching} onClick={create}>
                        {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
                        {okCount} Sonderangebot{okCount === 1 ? '' : 'e'} mit PDF anlegen
                      </Button>
                      {sendable.length > 0 && <Button variant="outline" className="w-full" onClick={() => setSendFor(sendable)}><Send className="mr-2 h-4 w-4" />{sendable.length} vorbereitete{sendable.length === 1 ? 's' : ''} versenden …</Button>}
                    </>
                  )}
                </div>
              )}
            </aside>

            <section className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <div><Label className="text-xs">Alter mindestens</Label>
                  <div className="flex flex-wrap gap-1">
                    {AGE_OPTIONS.map((a) => <Button key={a} size="sm" className="h-8 px-2.5" variant={filters.minAge === a ? 'default' : 'outline'} onClick={() => set({ alter: a ? String(a) : null, seite: null })}>{a ? `${a} T.` : 'alle'}</Button>)}
                    <Input className="h-8 w-20" type="number" min={0} placeholder="frei" aria-label="Alter frei in Tagen" value={AGE_OPTIONS.includes(filters.minAge) ? '' : filters.minAge} onChange={(e) => set({ alter: e.target.value || null, seite: null })} />
                  </div>
                </div>
                <div><Label className="text-xs">Reaktivierungsstatus</Label>
                  <Select value={filters.status} onValueChange={(v) => set({ status: v === 'alle' ? null : v, seite: null })}>
                    <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="alle">Alle</SelectItem>{(Object.keys(STATUS_META) as DisplayStatus[]).map((s) => <SelectItem key={s} value={s}>{STATUS_META[s].label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <Input className="h-8 w-48" placeholder="Suche Nummer, Kunde, Gerät" value={filters.search} onChange={(e) => set({ q: e.target.value || null, seite: null })} aria-label="Suche" />
                <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={filters.awaitingReply} onCheckedChange={(v) => set({ antwort: v === true ? '1' : null, seite: null })} />Antwort ausstehend</label>
                <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={filters.followupDue} onCheckedChange={(v) => set({ wv: v === true ? '1' : null, seite: null })} />Wiedervorlage fällig</label>
                <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={filters.sendError} onCheckedChange={(v) => set({ fehler: v === true ? '1' : null, seite: null })} />Versandfehler</label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span>{filtered.length} offene Angebote · {chosen.length} markiert</span>
                  {filtered.length > visible.length && <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setSelected(toggleAll(selected, filtered.map((r) => r.original.id)))}>{filtered.every((r) => selected.has(r.original.id)) ? 'Auswahl aufheben' : `Alle ${filtered.length} gefilterten markieren`}</Button>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ExportMenu label={chosen.length ? `Export (${chosen.length} markiert)` : 'Export (gefiltert)'} onExport={(k, f) => exportData(k, f, exportScope)} />
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <p className="border-b border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">Nach Kunden zusammengefasst · je Kunde neuestes Angebot zuerst und empfohlen. Bei gleichem Datum entscheidet die höhere Angebotsnummer. Ältere Angebote bleiben auswählbar.</p>
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="w-9 p-2"><Checkbox aria-label="Alle sichtbaren markieren" checked={visible.length > 0 && visible.every((r) => selected.has(r.original.id))} onCheckedChange={() => setSelected(toggleAll(selected, visible.map((r) => r.original.id)))} /></th>
                      <th className="p-2 text-left">Angebot</th>
                      <th className="p-2 text-left" aria-sort={dateDirection === 'asc' ? 'ascending' : 'descending'}>
                        <button type="button" className="inline-flex items-center gap-1 whitespace-nowrap rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => set({ datum_sort: dateDirection === 'asc' ? 'desc' : 'asc', seite: null })} title={dateDirection === 'asc' ? 'Neueste Angebote zuerst anzeigen' : 'Älteste Angebote zuerst anzeigen'}>
                          Erstellungsdatum{dateDirection === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />}
                        </button>
                      </th>
                      <th className="p-2 text-left">Kunde</th><th className="p-2 text-right">Alter</th>
                      <th className="hidden p-2 text-right md:table-cell">Preis brutto</th><th className="p-2 text-left">Status</th><th className="p-2 text-left">Kanäle</th>
                      <th className="hidden p-2 text-right lg:table-cell">Sonderpreis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
                    {(originals.isError || reacts.isError) && <tr><td colSpan={9} className="p-6 text-center text-destructive">Daten konnten nicht geladen werden.</td></tr>}
                    {!loading && visible.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">{test && rows.length === 0 ? 'Noch keine Testangebote – in den Einstellungen anlegen.' : 'Keine Angebote für diese Filter.'}</td></tr>}
                    {visible.map((r, index) => (
                      <Fragment key={r.original.id}>
                      {(index === 0 || customerGroupKey(visible[index - 1]) !== customerGroupKey(r)) && <tr className="border-t border-border bg-muted/50"><td colSpan={9} className="px-3 py-2 font-semibold">{r.original.customer}</td></tr>}
                      <tr key={r.original.id} className="border-t border-border/60 hover:bg-muted/30">
                        <td className="p-2"><Checkbox aria-label={`${r.original.number} markieren`} checked={selected.has(r.original.id)} onCheckedChange={() => setSelected(toggleAll(selected, [r.original.id]))} /></td>
                        <td className="whitespace-nowrap p-2"><div className="font-medium">{r.original.number}</div>{recommendations.get(customerGroupKey(r))?.original.id === r.original.id
                          ? <span className="mt-1 inline-flex rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">Empfohlen · neuestes Angebot</span>
                          : <div className="mt-1 text-xs text-muted-foreground">{recommendations.has(customerGroupKey(r)) ? `Empfohlen: ${recommendations.get(customerGroupKey(r))!.original.number}` : 'Datum fehlt · keine Empfehlung'}</div>}</td>
                        <td className="whitespace-nowrap p-2 tabular-nums">{fmtDate(r.original.date)}</td>
                        <td className="max-w-[220px] p-2"><div className="truncate">{r.original.customer}</div><div className="truncate text-xs text-muted-foreground">{r.original.device ?? ''}</div></td>
                        <td className="p-2 text-right tabular-nums">{r.age} T.</td>
                        <td className="hidden p-2 text-right tabular-nums md:table-cell">{fmtMoney(r.original.gross)}</td>
                        <td className="p-2">
                          <button type="button" disabled={!r.lo} onClick={() => r.lo && setDetail(r.lo.id)} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs disabled:cursor-default">
                            <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_META[r.status].color }} />{STATUS_META[r.status].label}
                          </button>
                        </td>
                        <td className="p-2">{r.lo ? <ChannelChips channels={r.channels} /> : <span className="text-xs text-muted-foreground">–</span>}</td>
                        <td className="hidden p-2 text-right tabular-nums lg:table-cell">{r.lo ? <><div>{fmtMoney(r.lo.new_gross, r.lo.currency)}</div><div className="text-xs text-muted-foreground">{r.lo.lo_number}</div></> : '–'}</td>
                      </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Select value={String(size)} onValueChange={(v) => set({ groesse: v === '25' ? null : v, seite: null })}>
                  <SelectTrigger className="h-8 w-28"><SelectValue /></SelectTrigger>
                  <SelectContent>{[25, 50, 100].map((s) => <SelectItem key={s} value={String(s)}>{s} je Seite</SelectItem>)}</SelectContent>
                </Select>
                <div className="flex items-center gap-2">
                  <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1} onClick={() => set({ seite: String(page - 1) })} aria-label="Vorherige Seite"><ChevronLeft className="h-4 w-4" /></Button>
                  <span>Seite {Math.min(page, pages)} von {pages}</span>
                  <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pages} onClick={() => set({ seite: String(page + 1) })} aria-label="Nächste Seite"><ChevronRight className="h-4 w-4" /></Button>
                </div>
              </div>
            </section>
          </div>
        </TabsContent>

        <TabsContent value="wiedervorlagen" className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Fällig genau 5 Kalendertage nach dem ersten erfolgreichen Versand – nur ohne Antwort und ohne Abschluss. Es geht keine weitere Kundennachricht automatisch raus.</p>
            <ExportMenu label="Export" only="wiedervorlagen" onExport={(k, f) => exportData(k, f, rows)} />
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-2 text-left">Sonderangebot</th><th className="p-2 text-left">Kunde</th><th className="p-2 text-left">Erster Versand</th><th className="p-2 text-left">Fällig</th><th className="p-2 text-left">Stand</th><th className="p-2" /></tr></thead>
              <tbody>
                {los.filter((l) => l.followup_state === 'due' || l.followup_state === 'scheduled').sort((a, b) => String(a.followup_due_at).localeCompare(String(b.followup_due_at))).map((l) => (
                  <tr key={l.id} className="border-t border-border/60">
                    <td className="p-2 font-medium">{l.lo_number}</td><td className="p-2">{l.customer_name}</td>
                    <td className="p-2">{l.first_accepted_at ? new Date(l.first_accepted_at).toLocaleString('de-DE') : '–'}</td>
                    <td className="p-2">{l.followup_due_at ? new Date(l.followup_due_at).toLocaleString('de-DE') : '–'}</td>
                    <td className="p-2"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: l.followup_state === 'due' ? STATUS_META.followup.color : STATUS_META.sent.color }} />{FOLLOWUP_LABEL[l.followup_state]}</span></td>
                    <td className="p-2 text-right"><Button size="sm" variant="outline" onClick={() => setDetail(l.id)}>Öffnen</Button></td>
                  </tr>
                ))}
                {los.every((l) => l.followup_state !== 'due' && l.followup_state !== 'scheduled') && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Keine offenen Wiedervorlagen.</td></tr>}
              </tbody>
            </table>
          </div>
          {(candidates.data ?? []).filter((c) => los.some((l) => l.id === c.lo_offer_id && !l.replied_at && !l.closed_at)).length > 0 && (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="mb-2 font-medium">Mögliche Antworten – bitte prüfen und zuordnen</p>
              <ul className="space-y-1.5">
                {(candidates.data ?? []).filter((c) => los.some((l) => l.id === c.lo_offer_id && !l.replied_at && !l.closed_at)).map((c) => {
                  const l = los.find((x) => x.id === c.lo_offer_id)!;
                  return <li key={c.id} className="flex flex-wrap items-center justify-between gap-2"><span>{l.lo_number} · {l.customer_name} · {CHANNEL_LABEL[c.detail?.channel as Channel] ?? c.detail?.channel} · {new Date(c.occurred_at).toLocaleString('de-DE')}{c.detail?.subject ? ` · „${c.detail.subject}“` : ''}</span><Button size="sm" variant="outline" onClick={() => setDetail(l.id)}>Prüfen</Button></li>;
                })}
              </ul>
            </div>
          )}
          <InboundQueue test={test} los={los} onChanged={refresh} />
        </TabsContent>

        <TabsContent value="dashboard" className="mt-3"><Dashboard rows={rows} los={los} messages={messages} onExport={(f) => exportData('statistik', f, rows)} /></TabsContent>
        <TabsContent value="austria" className="mt-3">{tab === 'austria' && <AtTakeover />}</TabsContent>
        <TabsContent value="einstellungen" className="mt-3"><Settings state={state.data} test={test} onSaved={() => { state.refetch(); refresh(); }} /></TabsContent>
      </Tabs>

      {sendFor && <SendDialog open los={sendFor} templates={state.data?.settings?.templates} liveEnabled={live} onClose={() => setSendFor(null)} onDone={refresh} />}
      <DetailDialog lo={detailLo} messages={messages.filter((m) => m.lo_offer_id === detail)} channels={detailRow && detailRow.lo?.id === detail ? detailRow.channels : {}} onClose={() => setDetail(null)} onChanged={refresh} />
    </div>
  );
}

function SpecInput({ value, onChange }: { value: SpecUi; onChange: (v: SpecUi) => void }) {
  return (
    <div className="flex gap-1.5">
      <Select value={value.mode} onValueChange={(m) => onChange({ ...value, mode: m as SpecUi['mode'] })}>
        <SelectTrigger className="h-9 flex-1"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="pct">Prozent vom Nettopreis</SelectItem>
          <SelectItem value="eur">Euro-Betrag netto</SelectItem>
          <SelectItem value="final_net">Endpreis netto</SelectItem>
          <SelectItem value="final_gross">Endpreis brutto</SelectItem>
        </SelectContent>
      </Select>
      <Input className="h-9 w-28" inputMode="decimal" value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} aria-label="Rabattwert" />
    </div>
  );
}

type ExportKind = 'reaktivierungen' | 'verlauf' | 'wiedervorlagen' | 'statistik';
function ExportMenu({ label, onExport, only }: { label: string; onExport: (k: ExportKind, f: 'csv' | 'pdf') => void; only?: ExportKind }) {
  const [kind, setKind] = useState<ExportKind>(only ?? 'reaktivierungen');
  return (
    <div className="flex items-center gap-1.5">
      {!only && (
        <Select value={kind} onValueChange={(v) => setKind(v as ExportKind)}>
          <SelectTrigger className="h-8 w-48" aria-label={label}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="reaktivierungen">Reaktivierungen</SelectItem><SelectItem value="verlauf">Kommunikationsverlauf</SelectItem>
            <SelectItem value="wiedervorlagen">Wiedervorlagen</SelectItem><SelectItem value="statistik">Statistik</SelectItem>
          </SelectContent>
        </Select>
      )}
      <Button size="sm" variant="outline" title={label} onClick={() => onExport(kind, 'csv')}><Download className="mr-1.5 h-4 w-4" />CSV</Button>
      <Button size="sm" variant="outline" title={label} onClick={() => onExport(kind, 'pdf')}><Download className="mr-1.5 h-4 w-4" />PDF</Button>
    </div>
  );
}

function Dashboard({ rows, los, messages, onExport }: { rows: OverviewRow[]; los: LoOffer[]; messages: any[]; onExport: (f: 'csv' | 'pdf') => void }) {
  const [f, setF] = useState<{ from: string; to: string; device: string; country: string; advisor: string; channel: string }>({ from: '', to: '', device: 'alle', country: 'alle', advisor: 'alle', channel: 'alle' });
  const uniq = (k: 'device' | 'country' | 'advisor') => [...new Set(los.map((l) => l[k]).filter(Boolean) as string[])].sort();
  const s = stats(los, messages, { from: f.from || undefined, to: f.to || undefined, device: f.device === 'alle' ? undefined : f.device, country: f.country === 'alle' ? undefined : f.country, advisor: f.advisor === 'alle' ? undefined : f.advisor, channel: f.channel as any });
  const open = rows.filter((r) => !r.lo || r.lo.closed_at);
  const pct = (v: number | null) => (v == null ? '–' : `${String(v).replace('.', ',')} %`);
  const tiles: [string, string, string?][] = [
    ['Offene Angebote ohne Sonderangebot', String(open.length), fmtMoney(open.reduce((a, r) => a + r.original.gross, 0))],
    ['Reaktivierte Angebote', String(s.reactivated), fmtMoney(s.reactivatedVolume)], ['Gewährte Ersparnis', fmtMoney(s.savings)],
    ['Versendet', String(s.sent), 'vom Anbieter angenommen'], ['Zugestellt', String(s.delivered), pct(s.deliveredRate)], ['Öffnung registriert', String(s.opened), pct(s.openedRate)],
    ['Gelesen', String(s.read), pct(s.readRate)], ['Antworten', String(s.replied), pct(s.replyRate)], ['Versandfehler', String(s.failed)],
    ['Wiedervorlagen', `${s.followupsDue} fällig`, `${s.followupsOpen} geplant · ${s.followupsDone} erledigt`], ['Annahmen', String(s.accepted), `Erfolg ${pct(s.successRate)}`], ['Erzielter Umsatz', fmtMoney(s.revenue), 'nur abgeschlossene Annahmen'],
  ];
  const sel = (k: 'device' | 'country' | 'advisor', label: string) => (
    <div><Label className="text-xs">{label}</Label>
      <Select value={f[k]} onValueChange={(v) => setF({ ...f, [k]: v })}>
        <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="alle">Alle</SelectItem>{uniq(k).map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div><Label className="text-xs">Von</Label><Input type="date" className="h-8 w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        <div><Label className="text-xs">Bis</Label><Input type="date" className="h-8 w-40" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        {sel('device', 'Gerät')}{sel('country', 'Land')}{sel('advisor', 'Mitarbeiter')}
        <div><Label className="text-xs">Kanal</Label>
          <Select value={f.channel} onValueChange={(v) => setF({ ...f, channel: v })}>
            <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="alle">Alle</SelectItem>{CHANNELS.map((c) => <SelectItem key={c} value={c}>{CHANNEL_LABEL[c]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button size="sm" variant="outline" onClick={() => onExport('csv')}><Download className="mr-1.5 h-4 w-4" />CSV</Button>
        <Button size="sm" variant="outline" onClick={() => onExport('pdf')}><Download className="mr-1.5 h-4 w-4" />PDF</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border border-border bg-card p-3">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
            {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Jedes Sonderangebot zählt je Kennzahl einmal, auch bei mehreren Kanälen. Quoten beziehen sich auf versendete Sonderangebote. Öffnungen sind technische Signale, keine sicheren Lesebestätigungen; für SMS gibt es keinen Lesestatus.</p>
    </div>
  );
}

function Settings({ state, test, onSaved }: { state: any; test: boolean; onSaved: () => void }) {
  const s = state?.settings;
  const [tpl, setTpl] = useState<any>(null);
  const [days, setDays] = useState('5');
  const [ttl, setTtl] = useState('14');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (s) { setTpl(s.templates); setDays(String(s.default_validity_days)); setTtl(String(s.link_ttl_days)); } }, [s?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s || !tpl) return <p className="text-sm text-muted-foreground">Lädt …</p>;
  const run = async (action: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try { await loCall(action, body); toast.success(ok); onSaved(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChannelReadinessPanel state={state} onChanged={onSaved} />
      <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
        <h2 className="font-semibold">Allgemein</h2>
        <div className="grid grid-cols-2 gap-2">
          <div><Label className="text-xs">Gültigkeit Standard (Tage)</Label><Input type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} /></div>
          <div><Label className="text-xs">Kundenlink gültig (Tage)</Label><Input type="number" min={1} max={60} value={ttl} onChange={(e) => setTtl(e.target.value)} /></div>
        </div>
        <p className="text-xs text-muted-foreground">Wiedervorlage: fest 5 Kalendertage nach dem ersten erfolgreichen Versand.</p>
        {test && <Button size="sm" variant="outline" disabled={busy} onClick={() => run('seed_test', {}, 'Testangebote angelegt.')}>Testangebote anlegen</Button>}
      </div>
      <div className="space-y-2 rounded-lg border border-border bg-card p-4 text-sm">
        <h2 className="font-semibold">Antworten per E-Mail</h2>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {s.reply_mailbox
            ? `Automatische Zuordnung ist eingeschaltet. Im bereits angebundenen Postfach ${s.reply_mailbox} werden stündlich ausschließlich Nachrichten von Empfängern eines Sonderangebots berücksichtigt. Eindeutige Antworten beenden die Wiedervorlage, unklare kommen in die Warteschlange, eine alleinstehende Abmeldung sperrt den Kanal. Es wird nie automatisch geantwortet.`
            : 'Automatische Zuordnung ist ausgeschaltet. Antworten müssen von Hand zugeordnet werden.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy || !s.reply_mailbox} onClick={() => run('reply_scan', {}, 'Postfach abgeglichen.')}>Jetzt abgleichen</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('settings_update', { reply_mailbox: s.reply_mailbox ? null : TENANT_SENDERS.DE.replyTo }, s.reply_mailbox ? 'Automatische Zuordnung ausgeschaltet.' : 'Automatische Zuordnung eingeschaltet.')}>{s.reply_mailbox ? 'Ausschalten' : 'Einschalten'}</Button>
        </div>
      </div>
      <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
        <h2 className="font-semibold">Standardtexte</h2>
        <div><Label className="text-xs">E-Mail Betreff</Label><Input value={tpl.email.subject ?? ''} onChange={(e) => setTpl({ ...tpl, email: { ...tpl.email, subject: e.target.value } })} /></div>
        {CHANNELS.map((c) => <div key={c}><Label className="text-xs">{CHANNEL_LABEL[c]}</Label><Textarea rows={c === 'email' ? 8 : 3} value={tpl[c].body} onChange={(e) => setTpl({ ...tpl, [c]: { ...tpl[c], body: e.target.value } })} /></div>)}
        <Button disabled={busy} onClick={() => run('settings_update', { templates: tpl, default_validity_days: Number(days), link_ttl_days: Number(ttl) }, 'Einstellungen gespeichert.')}>Speichern</Button>
      </div>
    </div>
  );
}
