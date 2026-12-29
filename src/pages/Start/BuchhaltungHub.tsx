import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ArrowUpRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useMenuAccess } from '@/hooks/useMenuAccess';
import { navItems } from '@/lib/nav/navItems';
import { filterNavByRoles, leafPaths } from '@/lib/start/areas';
import { hubDef, type HubDef } from '@/lib/buchhaltung/hubs';
import {
  companyLabel, crossSourceDuplicateIds, filterOpenItems, formatMoney, groupByCustomer, invoiceNo, issuerVerified, itemState,
  summarizeOpenItems, UNCLEAR_ISSUER, toCents, type DueFilter, type OpenItem, type StateFilter,
} from '@/lib/buchhaltung/open-items';
import { sourceFlag } from '@/lib/source-system';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import { useFinanceAutomation } from '@/hooks/useFinanceAutomation';
import { berlinMidnightIso, loadBankHubKpi, loadBookedToday, openIncomingTotal, unclearTotal, type BankHubKpi, type BankRegion } from '@/lib/bank/hubKpi';
import { clearProven } from '@/lib/bank/provenList';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const PAGE = 50;
const ALL = '__alle__';
const LEVELS = ['—', 'Zahlungserinnerung', '1. Mahnung', '2. Mahnung', 'Letzte Mahnung'];
const fmtDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('de-DE') : '—');
const berlinToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());

/** Liest die bestehende Offene-Posten-Abfrage vollständig (seitenweise, nur lesend). */
async function loadOpenItems(): Promise<OpenItem[]> {
  const out: OpenItem[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabase.rpc as any)('fibu_light_open_items').range(from, from + 999);
    if (error) throw error;
    const rows = (data as OpenItem[]) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const useOpenItems = () => useQuery({ queryKey: ['buchhaltung-open-items'], queryFn: loadOpenItems, staleTime: 60_000 });

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Menüpfade, die dieser Benutzer nach Rollen und persönlichen Freigaben erreicht (leer, solange nicht sicher geladen). */
function useReachable() {
  const { roles, limits, ready } = useMenuAccess();
  const paths = useMemo(() => new Set(ready ? leafPaths(filterNavByRoles(navItems, roles, limits)) : []), [roles, limits, ready]);
  return { paths, ready };
}

/** Gesellschaft nur, wenn sie belegt ist; sonst getrennt als Rechnungsquelle ohne eindeutige Gesellschaft. */
function Issuer({ source }: { source: string | null | undefined }) {
  if (issuerVerified(source)) return <>{sourceFlag(source)} {companyLabel(source)}</>;
  return <span><span className="text-amber-500">{UNCLEAR_ISSUER}</span><span className="block text-xs text-muted-foreground">{companyLabel(source)}</span></span>;
}

const STALE_DAYS = 3;
/** Stand der Bankdaten aus den vorhandenen Bankbuchungen (nur lesend). */
function BankFreshness() {
  const q = useQuery({
    queryKey: ['buchhaltung-bank-stand'], staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase.from as any)('bank_transactions').select('booking_date').order('booking_date', { ascending: false }).limit(1);
      if (error) throw error;
      return ((data as any[])?.[0]?.booking_date as string | undefined) ?? null;
    },
  });
  if (!q.isSuccess) return q.isError ? <p role="alert" className="text-xs text-destructive">Der Stand der Bankdaten konnte nicht gelesen werden.</p> : null;
  if (!q.data) return <p role="status" className="rounded-lg border border-border p-3 text-sm text-muted-foreground">Der Stand der Bankdaten ist mit Ihren Rechten nicht einsehbar (Bankbuchungen sind nur für Admin und Super Admin lesbar).</p>;
  const days = Math.floor((new Date(`${berlinToday()}T00:00:00`).getTime() - new Date(`${q.data}T00:00:00`).getTime()) / 86_400_000);
  if (days <= STALE_DAYS) return <p className="text-xs text-muted-foreground">Letzte Bankbuchung im System: {fmtDate(q.data)}.</p>;
  return (
    <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/40 p-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
      <span>Letzte Bankbuchung im System: {fmtDate(q.data)} (vor {days} Tagen). Spätere Zahlungseingänge sind hier noch nicht bekannt. Die bestehenden Mahnabläufe prüfen das Alter der Bankdaten nicht selbst – bitte vor dem Mahnen einen aktuellen Kontoauszug importieren.</span>
    </p>
  );
}

function Links({ hub }: { hub: HubDef }) {
  const { paths: reachable } = useReachable();
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {hub.groups.map(g => {
        const links = g.links.filter(l => reachable.has(l.path));
        if (links.length === 0) return null;
        return (
          <Card key={g.title}>
            <CardHeader className="pb-2"><CardTitle className="text-sm">{g.title}</CardTitle></CardHeader>
            <CardContent className="space-y-1 pt-0">
              {links.map(l => (
                <Link key={l.path} to={l.path} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
                  <ArrowUpRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  <span><span className="font-medium">{l.label}</span>{l.hint && <span className="block text-xs text-muted-foreground">{l.hint}</span>}</span>
                </Link>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function LoadState({ q }: { q: { isLoading: boolean; isError: boolean; error: unknown } }) {
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Daten werden geladen …</p>;
  if (q.isError) return <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">Die Daten konnten nicht geladen werden ({(q.error as Error)?.message || 'unbekannter Fehler'}). Es werden keine Zahlen angezeigt.</p>;
  return null;
}

function OpenInvoices() {
  const q = useOpenItems();
  const [sp, setSp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? '';
  const set = (k: string, v: string) => setSp(prev => { const n = new URLSearchParams(prev); if (v && v !== ALL) n.set(k, v); else n.delete(k); if (k !== 'seite') n.delete('seite'); return n; }, { replace: true });
  const items = q.data ?? [];
  const filter = { company: get('gesellschaft'), currency: get('waehrung'), state: (get('status') || 'alle') as StateFilter, due: (get('faelligkeit') || 'alle') as DueFilter, q: get('suche') };
  const filtered = useMemo(() => filterOpenItems(items, filter), [items, filter.company, filter.currency, filter.state, filter.due, filter.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => summarizeOpenItems(filtered), [filtered]);
  const dupes = useMemo(() => crossSourceDuplicateIds(items), [items]);
  const companies = useMemo(() => [...new Set(items.map(i => i.source_system ?? ''))].sort(), [items]);
  const currencies = useMemo(() => [...new Set(items.map(i => i.currency ?? ''))].filter(Boolean).sort(), [items]);
  const view = get('ansicht') === 'kunden' ? 'kunden' : 'rechnungen';
  const customers = useMemo(() => (view === 'kunden' ? groupByCustomer(filtered) : []), [view, filtered]);
  const count = view === 'kunden' ? customers.length : filtered.length;
  const pages = Math.max(1, Math.ceil(count / PAGE));
  const page = Math.min(pages, Math.max(1, Number(get('seite')) || 1));
  const slice = <T,>(a: T[]) => a.slice((page - 1) * PAGE, page * PAGE);

  return (
    <div className="space-y-4">
      <LoadState q={q} />
      {q.isSuccess && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {groups.map(g => (
              <button key={g.key} type="button" onClick={() => { set('gesellschaft', g.company || ALL); }} className="rounded-xl border border-border bg-card p-3 text-left hover:border-primary/50">
                <div className="flex items-center justify-between text-sm font-medium">
                  <span><Issuer source={g.company} /></span><Badge variant="outline">{g.currency || '?'}</Badge>
                </div>
                <div className="mt-2 text-xl font-semibold tabular-nums">{formatMoney(g.openCents, g.currency)}</div>
                <div className="text-xs text-muted-foreground">{g.count} offen · davon überfällig {g.overdueCount} ({formatMoney(g.overdueCents, g.currency)})</div>
              </button>
            ))}
            {groups.length === 0 && <p className="text-sm text-muted-foreground">Keine offenen Rechnungen für diese Auswahl.</p>}
          </div>
          <p className="text-xs text-muted-foreground">Summen je Gesellschaft und Währung getrennt – Währungen werden nie zusammengezählt. Als Gesellschaft gelten nur Alix Deutschland und Alix Austria; intern erzeugte, manuelle, ALIXSMART- und Shopify-Rechnungen stehen als eigene Gruppen „Gesellschaft nicht eindeutig“ und sind in keiner Gesellschaftssumme enthalten.</p>

          {dupes.size > 0 && (
            <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/40 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
              {dupes.size} Rechnungen tragen dieselbe Nummer in mehr als einer Quelle. Sie sind unten markiert und bleiben unverändert, bis sie geklärt sind.
            </p>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <Input aria-label="Suche" placeholder="Rechnung oder Kunde suchen" defaultValue={filter.q} onChange={e => set('suche', e.target.value)} className="w-full sm:w-64" />
            <Select value={filter.company || ALL} onValueChange={v => set('gesellschaft', v)}>
              <SelectTrigger className="w-full sm:w-52" aria-label="Gesellschaft oder Rechnungsquelle"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>Alle Gesellschaften und Quellen</SelectItem>{companies.filter(Boolean).map(c => <SelectItem key={c} value={c}>{issuerVerified(c) ? companyLabel(c) : `${companyLabel(c)} – ${UNCLEAR_ISSUER}`}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={filter.currency || ALL} onValueChange={v => set('waehrung', v)}>
              <SelectTrigger className="w-full sm:w-36" aria-label="Währung"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>Alle Währungen</SelectItem>{currencies.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={filter.state} onValueChange={v => set('status', v === 'alle' ? '' : v)}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="alle">Alle Status</SelectItem><SelectItem value="offen">Offen</SelectItem><SelectItem value="teilbezahlt">Teilbezahlt</SelectItem>
                <SelectItem value="gemahnt">Gemahnt</SelectItem><SelectItem value="klaerung">In Klärung</SelectItem>
                <SelectItem value="ratenplan">Ratenvereinbarung</SelectItem><SelectItem value="eskaliert">Anwalt / Inkasso</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filter.due} onValueChange={v => set('faelligkeit', v === 'alle' ? '' : v)}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Fälligkeit"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="alle">Alle Fälligkeiten</SelectItem><SelectItem value="ueberfaellig">Überfällig</SelectItem>
                <SelectItem value="faellig7">Fällig in 7 Tagen</SelectItem><SelectItem value="nicht_faellig">Noch nicht fällig</SelectItem><SelectItem value="ohne">Ohne Fälligkeit</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-1">
              <Button size="sm" variant={view === 'rechnungen' ? 'default' : 'outline'} onClick={() => set('ansicht', '')}>Je Rechnung</Button>
              <Button size="sm" variant={view === 'kunden' ? 'default' : 'outline'} onClick={() => set('ansicht', 'kunden')}>Je Kunde</Button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            {view === 'rechnungen' ? (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Rechnung</TableHead><TableHead>Kunde</TableHead><TableHead>Gesellschaft / Rechnungsquelle</TableHead><TableHead>Fälligkeit</TableHead>
                  <TableHead>Währung</TableHead><TableHead className="text-right">Gesamt</TableHead><TableHead className="text-right">Gezahlt</TableHead>
                  <TableHead className="text-right">Offen</TableHead><TableHead>Status</TableHead><TableHead>Mahnstufe</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {slice(filtered).map(i => (
                    <TableRow key={i.id}>
                      <TableCell className="whitespace-nowrap font-medium">
                        <Link to="/offene-posten-light" className="hover:underline" title="In Offene Posten Light bearbeiten">{invoiceNo(i)}</Link>
                        {dupes.has(i.id) && <Badge variant="outline" className="ml-2 border-amber-500/50 text-amber-500">Quelle klären</Badge>}
                      </TableCell>
                      <TableCell className="max-w-[220px] truncate">
                        {i.customer_id && /^[0-9a-f-]{36}$/i.test(i.customer_id)
                          ? <Link to={`/kunden/${i.customer_id}`} className="hover:underline">{i.customer_name || '—'}</Link>
                          : (i.customer_name || <span className="text-muted-foreground">Ohne Kundenzuordnung</span>)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap"><Issuer source={i.source_system} /></TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDate(i.due_date)}{(i.days_overdue ?? 0) > 0 && <span className="ml-1 text-xs text-destructive">+{i.days_overdue} T.</span>}</TableCell>
                      <TableCell>{i.currency || '?'}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(toCents(i.total), i.currency ?? '')}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(toCents(i.paid), i.currency ?? '')}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatMoney(toCents(i.balance), i.currency ?? '')}</TableCell>
                      <TableCell className="whitespace-nowrap">{itemState(i)}</TableCell>
                      <TableCell className="whitespace-nowrap">{LEVELS[i.dunning_level ?? 0] ?? i.dunning_level}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Kunde</TableHead><TableHead>Gesellschaft / Rechnungsquelle</TableHead><TableHead>Währung</TableHead><TableHead className="text-right">Rechnungen</TableHead>
                  <TableHead className="text-right">Offen</TableHead><TableHead className="text-right">Überfällig</TableHead><TableHead>Höchste Mahnstufe</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {slice(customers).map(c => (
                    <TableRow key={c.key}>
                      <TableCell className="max-w-[260px] truncate font-medium">
                        <button type="button" className="hover:underline" onClick={() => setSp(prev => { const n = new URLSearchParams(prev); n.set('suche', c.customer); n.delete('ansicht'); n.delete('seite'); return n; })}>{c.customer}</button>
                      </TableCell>
                      <TableCell className="whitespace-nowrap"><Issuer source={c.company} /></TableCell>
                      <TableCell>{c.currency || '?'}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.count}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(c.openCents, c.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(c.overdueCents, c.currency)}</TableCell>
                      <TableCell>{LEVELS[c.maxLevel] ?? c.maxLevel}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{count} {view === 'kunden' ? 'Kunden' : 'Rechnungen'} · Seite {page} von {pages}</span>
            <div className="flex gap-1">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => set('seite', String(page - 1))}>Zurück</Button>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => set('seite', String(page + 1))}>Weiter</Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const NA = 'nicht verfügbar';
const num = (n: number | null | undefined) => (typeof n === 'number' ? String(n) : NA);

/** Bank-Kennzahlen je Buchhaltungsregion – dieselbe geprüfte Regel wie Buchungsliste, Detail und Export. Nur für Admin und Super Admin. */
function useBankKpi(enabled: boolean) {
  const { region } = useAccountingRegion();
  const regions: BankRegion[] = region === 'ALL' ? ['EU', 'CH'] : [region];
  const today = berlinToday();
  return useQuery({
    queryKey: ['buchhaltung-bank-kpi', regions.join(','), today], staleTime: 30_000, enabled,
    queryFn: async () => {
      const [kpis, booked] = await Promise.all([Promise.all(regions.map(loadBankHubKpi)), loadBookedToday()]);
      return { kpis, booked };
    },
  });
}
const useBankVisible = () => { const { roles } = useMenuAccess(); return roles.some(r => r === 'Admin' || r === 'Super Admin'); };

function RegionKpis({ k }: { k: BankHubKpi }) {
  const p = k.proven;
  const unverified = p && !p.verified ? 'Prüfung nicht möglich' : undefined;
  return (
    <section aria-label={`Bankzuordnung Buchhaltung ${k.region}`} data-testid={`bank-kpi-${k.region}`} className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-medium">Buchhaltung {k.region} <Badge variant="outline">{k.region}</Badge></h3>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Sichere Treffer" value={p?.verified ? num(p.sicher) : p ? 'nicht verifiziert' : NA} hint={unverified ?? 'ab 95 %, eindeutig – zur Bestätigung'} />
        <Kpi label="Vorschläge" value={p?.verified ? num(p.vorschlag) : p ? 'nicht verifiziert' : NA} hint={unverified ?? 'ab 75 % – zu prüfen'} />
        <Kpi label="Einzelprüfung" value={num(p?.einzelpruefung)} hint={unverified ? 'alle gespeicherten Vorschläge' : 'gespeicherter Treffer nicht mehr belegt'} />
        <Kpi label="Offene Eingänge ohne Zuordnung" value={num(openIncomingTotal(k))} hint={`EUR ${num(k.openIncoming.EUR)} · CHF ${num(k.openIncoming.CHF)}`} />
        <Kpi label="Offene Ausgänge" value={num(k.openOutgoing)} hint="keine Kundenzahlungen" />
      </div>
    </section>
  );
}

function BankStatus() {
  const visible = useBankVisible();
  const q = useBankKpi(visible);
  const automation = useFinanceAutomation();
  return (
    <div className="space-y-3">
      <BankFreshness />
      {automation.status?.hold === 'held' && (
        <p role="status" className="rounded-lg border border-amber-500/40 p-3 text-sm">Finanzsperre aktiv: {automation.status.holdReason}. Mahnungen und Eskalationen lehnt der Server ab; Zuordnungen bleiben manuelle Einzelentscheidungen.</p>
      )}
      {!visible && <p role="status" className="rounded-lg border border-border p-3 text-sm text-muted-foreground">Bank-Kennzahlen sind nur für Admin und Super Admin sichtbar. Es werden keine Bankdaten geladen.</p>}
      {visible && <LoadState q={q} />}
      {visible && q.isSuccess && (
        <>
          {q.data.kpis.map(k => <RegionKpis key={k.region} k={k} />)}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Heute verbucht" value={num(q.data.booked.bank)} hint={`Bankprotokoll, seit 0 Uhr (Berlin), alle Regionen · in „Bank & Zuordnung“ zugeordnet: ${num(q.data.booked.fibuLight)}`} />
          </div>
          <Button size="sm" variant="outline" disabled={q.isFetching} onClick={() => { clearProven(); q.refetch(); }}>{q.isFetching ? 'Wird aktualisiert …' : 'Aktualisieren'}</Button>
        </>
      )}
      <p className="text-xs text-muted-foreground">Gezählt wird live mit derselben Regel wie in der Buchungsliste: Ein gespeicherter Treffer gilt nur, wenn er aktuell belegt ist; sonst ist er Einzelprüfung. Ausgänge sind nie Kundenzahlungen. Import, Abgleich und Buchung laufen unverändert über die unten verlinkten Funktionen; aus diesem Bereich lassen sich keine Überweisungen auslösen.</p>
    </div>
  );
}

function DunningStatus() {
  const q = useOpenItems();
  const items = q.data ?? [];
  const overdue = items.filter(i => (i.days_overdue ?? 0) > 0);
  return (
    <div className="space-y-3">
      <BankFreshness />
      <LoadState q={q} />
      {q.isSuccess && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Überfällige Rechnungen" value={String(overdue.length)} />
          <Kpi label="Bereits gemahnt" value={String(items.filter(i => (i.dunning_level ?? 0) > 0).length)} />
          <Kpi label="Mahnstopp: in Klärung" value={String(items.filter(i => i.case_active).length)} />
          <Kpi label="Mahnstopp: Ratenvereinbarung" value={String(items.filter(i => i.plan_id).length)} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Stufen, Gebühren, Vorlagen, Sperren und Versandwege bleiben wie bisher eingerichtet; hier werden keine neuen Regeln aktiviert und nichts versendet.</p>
    </div>
  );
}

async function countOrNull(build: () => PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  try { const { count, error } = await build(); return error ? null : count ?? 0; } catch { return null; }
}

function DailyReport() {
  const open = useOpenItems();
  const today = berlinToday();
  // Bankbuchungen und Rücklastschriften sind nach den bestehenden Regeln nur für Admin und Super Admin lesbar.
  const bankVisible = useBankVisible();
  const bank = useBankKpi(bankVisible);
  const q = useQuery({
    queryKey: ['buchhaltung-tagesbericht', today], staleTime: 60_000,
    queryFn: async () => {
      const from = (t: string) => (supabase.from as any)(t).select('id', { count: 'exact', head: true });
      const since = berlinMidnightIso();
      const [payments, returns, dunning, reminders, legal] = await Promise.all([
        countOrNull(() => from('bank_transactions').eq('booking_date', today).gt('amount', 0)),
        countOrNull(() => from('bank_return_debits').eq('booking_date', today)),
        countOrNull(() => from('op_light_dunning_log').eq('send_status', 'sent').gte('sent_at', since)),
        countOrNull(() => from('finance_reminders').eq('status', 'Versendet').gte('sent_at', since)),
        countOrNull(() => from('collect_legal_cases').is('closed_at', null)),
      ]);
      return { payments, returns, sent: dunning === null && reminders === null ? null : (dunning ?? 0) + (reminders ?? 0), legal };
    },
  });
  const v = (n: number | null | undefined) => (n === null || n === undefined ? 'nicht verfügbar' : String(n));
  const b = (n: number | null | undefined) => (bankVisible ? v(n) : 'nur für Admin sichtbar');
  // Ungeklärt = offene Zahlungseingänge ohne Zuordnung + Bankbuchungen in Einzelprüfung, je Region; nie aus einer Teilmenge.
  const unclear = bank.data?.kpis.map(k => ({ region: k.region, total: unclearTotal(k), open: openIncomingTotal(k), review: k.proven?.einzelpruefung ?? null })) ?? [];
  const unclearValue = !bankVisible ? 'nur für Admin sichtbar' : bank.isLoading ? 'wird geladen …' : !bank.isSuccess || unclear.some(u => u.total === null) ? 'nicht verfügbar'
    : unclear.map(u => (unclear.length > 1 ? `${u.region} ${u.total}` : String(u.total))).join(' · ');
  const unclearHint = bank.isSuccess && bankVisible
    ? unclear.map(u => `${u.region}: ${num(u.open)} offene Eingänge ohne Zuordnung + ${num(u.review)} Einzelprüfung`).join(' · ')
    : 'offene Eingänge ohne Zuordnung + Einzelprüfung';
  const groups = summarizeOpenItems(open.data ?? []);
  const lawyer = (open.data ?? []).filter(i => i.escalation_stage === 'anwalt').length;
  const internal = (open.data ?? []).filter(i => i.escalation_stage === 'inkasso_intern').length;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Tagesbericht Geschäftsführung · {new Date(`${today}T00:00:00`).toLocaleDateString('de-DE')}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <LoadState q={open} />
        {open.isSuccess && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Gesellschaft / Rechnungsquelle</TableHead><TableHead>Währung</TableHead><TableHead className="text-right">Offene Forderungen</TableHead><TableHead className="text-right">Davon überfällig</TableHead></TableRow></TableHeader>
              <TableBody>
                {groups.map(g => (
                  <TableRow key={g.key}>
                    <TableCell><Issuer source={g.company} /></TableCell><TableCell>{g.currency || '?'}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(g.openCents, g.currency)} ({g.count})</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(g.overdueCents, g.currency)} ({g.overdueCount})</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Kpi label="Zahlungseingänge heute" value={b(q.data?.payments)} hint="Bankbuchungen mit heutigem Buchungsdatum" />
          <Kpi label="Rücklastschriften heute" value={b(q.data?.returns)} />
          <Kpi label="Ungeklärte Zahlungen" value={unclearValue} hint={unclearHint} />
          <Kpi label="Heute versandte Mahnungen" value={v(q.data?.sent)} />
          <Kpi label="Offene Rechnungen beim Anwalt" value={open.isSuccess ? String(lawyer) : 'nicht verfügbar'} />
          <Kpi label="Offene Rechnungen im internen Inkasso" value={open.isSuccess ? String(internal) : 'nicht verfügbar'} />
          <Kpi label="Laufende Rechtsfälle" value={v(q.data?.legal)} />
        </div>
        <p className="text-xs text-muted-foreground">Alle Werte stammen live aus den vorhandenen Daten. Der bestehende tägliche Morgenbericht von ALIX COLLECT läuft unverändert weiter; von hier wird nichts versendet.</p>
      </CardContent>
    </Card>
  );
}

/** Einer der vier Hauptbereiche der Buchhaltung – bündelt bestehende Funktionen und zeigt Live-Stände (nur lesend). */
export default function BuchhaltungHub() {
  const { hub: param } = useParams();
  const hub = hubDef(param);
  const { paths, ready } = useReachable();
  const automation = useFinanceAutomation();
  // Daten nur, wenn mindestens eine bestehende Funktion dieses Bereichs im eigenen Menü freigegeben ist.
  const allowed = ready && !!hub && hub.groups.some(g => g.links.some(l => paths.has(l.path)));
  if (!hub) return <div className="p-8 text-center text-sm text-muted-foreground">Dieser Bereich existiert nicht. <Link to="/bereich/buchhaltung" className="text-primary underline">Zur Buchhaltung</Link></div>;
  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 md:p-6">
      <Link to="/bereich/buchhaltung" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Buchhaltung</Link>
      <header className="flex items-center gap-3">
        <hub.icon style={{ color: hub.color, width: 32, height: 32 }} strokeWidth={1.75} aria-hidden />
        <div><h1 className="text-xl font-semibold">{hub.title}</h1><p className="text-sm text-muted-foreground">{hub ? automation.subtitle(hub) : ''}</p></div>
      </header>
      {!ready && <p className="text-sm text-muted-foreground">Berechtigungen werden geprüft …</p>}
      {ready && !allowed && (
        <p role="alert" className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          Für diesen Bereich ist in Ihrem Menü keine Funktion freigegeben. Es werden keine Daten geladen.
        </p>
      )}
      {allowed && hub.id === 'offene-rechnungen' && <OpenInvoices />}
      {allowed && hub.id === 'zahlungsimport' && <BankStatus />}
      {allowed && hub.id === 'mahnwesen' && <DunningStatus />}
      {allowed && hub.id === 'inkasso' && <DailyReport />}
      <section aria-label="Bestehende Funktionen" className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Funktionen</h2>
        <Links hub={hub} />
      </section>
    </div>
  );
}
