import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, PlayCircle, RefreshCw, Settings as SettingsIcon, Eye, Inbox, Search, X, CheckSquare, ChevronDown, ChevronRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { DataCard } from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader } from '@/components/infinity/PageHeader';
import { SkeletonTable } from '@/components/infinity/Skeleton';
import { EmptyState } from '@/components/infinity/EmptyState';
import { StatusBadge as InfinityStatusBadge } from '@/components/infinity/StatusBadge';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import { useTenantFilter } from '@/hooks/useTenantFilter';
import { useFinanceAutomation } from '@/hooks/useFinanceAutomation';
import { RegionChip } from '@/components/finance/RegionChip';
import { draftStaleReason, formatCurrencyTotals, formatMoney, overdueKey, sumByCurrency } from '@/lib/finance/overdue';
import { fetchCustomersByIds, fetchOverdueByCustomer, fetchOverdueUnassigned, regionsOf, type OverdueUnassignedRow } from '@/lib/finance/overdue-api';

/** Eine Zeile je Kunde und Währung; der Betrag kommt live aus den offenen Rechnungen. */
type AccRow = {
  key: string;
  customer_id: string;
  currency: string;
  overdue: number;
  invoice_count: number;
  has_account: boolean;
  reminder_level: number | null;
  last_reminder_at: string | null;
  customers: { company_name: string | null; contact_name: string | null; email: string | null } | null;
};

type DraftRow = { id: string; customer_id: string; level: number; total: number; amount: number; currency: string | null; status: string; created_at: string };

const LEVEL_LABEL = ['—', 'Zahlungserinnerung', '1. Mahnung', '2. Mahnung', 'Letzte Mahnung'];


export default function FinanceMahnwesen() {
  const { roles } = useAuth();
  const { region } = useAccountingRegion();
  const { tenantId } = useTenantFilter();
  const locks = useFinanceAutomation();
  const fmt = (n: number | null | undefined, cur: string | null | undefined) => typeof n === 'number' ? formatMoney(n, cur ?? 'EUR') : '–';
  const isSuperAdmin = (roles.includes('Super Admin') || roles.includes('Admin'));
  const [accounts, setAccounts] = useState<AccRow[]>([]);
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [unassigned, setUnassigned] = useState<OverdueUnassignedRow[]>([]);
  const [showUnassigned, setShowUnassigned] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('Entwurf');
  const [onlyWithReminder, setOnlyWithReminder] = useState(false);
  const [search, setSearch] = useState('');
  const [matchIds, setMatchIds] = useState<Set<string> | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Erweiterte Suche: Kundennummer, Auftragsnummer, Seriennummer, Telefon → Kunden-IDs
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) { setMatchIds(null); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      const ids = new Set<string>();
      try {
        const [custRes, ordRes, devRes] = await Promise.all([
          supabase.from('customers').select('id')
            .or([
              `company_name.ilike.%${q}%`,
              `contact_name.ilike.%${q}%`,
              `email.ilike.%${q}%`,
              `phone.ilike.%${q}%`,
              `external_customer_id.ilike.%${q}%`,
            ].join(','))
            .limit(200),
          supabase.from('orders').select('customer_id').ilike('order_number', `%${q}%`).limit(200),
          supabase.from('lager_devices').select('customer_email').ilike('serial_number', `%${q}%`).limit(50),
        ]);
        (custRes.data || []).forEach((c: any) => c?.id && ids.add(c.id));
        (ordRes.data || []).forEach((o: any) => o?.customer_id && ids.add(o.customer_id));
        const emails = Array.from(new Set(((devRes.data || []) as any[]).map(d => d.customer_email).filter(Boolean)));
        if (emails.length) {
          const { data: byMail } = await supabase.from('customers').select('id').in('email', emails as string[]).limit(200);
          (byMail || []).forEach((c: any) => c?.id && ids.add(c.id));
        }
      } catch { /* ignore */ }
      if (!cancelled) { setMatchIds(ids); setSearching(false); }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [search]);


  const load = async () => {
    setLoading(true);
    setLoadError(null);
    const regions = regionsOf(region);
    let remQ: any = supabase.from('finance_reminders' as any)
      .select('id, customer_id, level, total, amount, currency, status, created_at')
      .in('accounting_region', regions)
      .order('created_at', { ascending: false });
    if (statusFilter !== 'alle') remQ = remQ.eq('status', statusFilter);
    if (tenantId) remQ = remQ.eq('tenant_id', tenantId);
    try {
      // Überfällige Beträge werden nicht gespeichert: Stand der offenen Rechnungen zum Zeitpunkt des Aufrufs
      const [live, draftRes, open] = await Promise.all([fetchOverdueByCustomer(), remQ, fetchOverdueUnassigned()]);
      const rows = live.filter((r) => regions.includes(r.accounting_region));
      const ids = Array.from(new Set(rows.map((r) => r.customer_id)));
      const accBy = new Map<string, { reminder_level: number | null; last_reminder_at: string | null }>();
      const [custBy] = await Promise.all([
        fetchCustomersByIds(ids),
        (async () => {
          for (let i = 0; i < ids.length; i += 150) {
            const { data, error } = await supabase.from('finance_accounts' as any)
              .select('customer_id, reminder_level, last_reminder_at').in('customer_id', ids.slice(i, i + 150));
            if (error) throw error;
            ((data ?? []) as any[]).forEach((a) => accBy.set(a.customer_id, a));
          }
        })(),
      ]);
      setAccounts(rows.map((r) => {
        const c = custBy.get(r.customer_id);
        const a = accBy.get(r.customer_id);
        return {
          key: overdueKey(r.customer_id, r.currency),
          customer_id: r.customer_id,
          currency: r.currency,
          overdue: r.overdue,
          invoice_count: r.invoice_count,
          has_account: r.has_account,
          reminder_level: a?.reminder_level ?? null,
          last_reminder_at: a?.last_reminder_at ?? null,
          customers: c ? { company_name: c.company_name, contact_name: c.contact_name, email: c.email } : null,
        };
      }).sort((a, b) => b.overdue - a.overdue));
      setDrafts(((draftRes.data ?? []) as any) as DraftRow[]);
      setUnassigned(open.filter((r) => regions.includes(r.accounting_region)));
    } catch (e: any) {
      setAccounts([]);
      setDrafts([]);
      setUnassigned([]);
      setLoadError(e?.message ?? 'Überfällige Beträge konnten nicht ermittelt werden.');
    }
    setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [region, statusFilter, tenantId]);


  const runEngine = async (customerIds?: string[]) => {
    setRunning(true);
    try {
      const body: any = { region };
      if (customerIds && customerIds.length) body.customer_ids = customerIds;
      const { data, error } = await supabase.functions.invoke('finance-reminder-engine', { body });
      if (error) throw error;
      const seen = Number(data?.accounts_seen ?? 0);
      const created = Number(data?.drafts_created ?? 0);
      const existing = Number(data?.skip_reasons?.already_has_draft ?? 0);
      const noItems = Number(data?.skip_reasons?.no_overdue_items ?? 0);
      const noLevel = Number(data?.skip_reasons?.no_next_level ?? 0);
      const details = [
        created ? `${created} neue Entwürfe erstellt` : null,
        existing ? `${existing} bereits als Entwurf vorhanden` : null,
        noItems ? `${noItems} ohne fällige Rechnungsposition` : null,
        Number(data?.skip_reasons?.handed_over ?? 0) ? `${Number(data.skip_reasons.handed_over)} übersprungen (Forderung abgegeben)` : null,
        noLevel ? `${noLevel} noch ohne nächste Mahnstufe` : null,
        Number(data?.drafts_without_account ?? 0) ? `${Number(data.drafts_without_account)} für Kunden ohne Finanzkonto` : null,
      ].filter(Boolean).join(' • ');
      toast({
        title: created > 0 ? 'Mahn-Engine erfolgreich' : seen > 0 ? 'Keine neue Mahnung erforderlich' : 'Kein passendes Konto verarbeitet',
        description: details || `${seen} Konten geprüft, keine Änderung erforderlich.`,
      });
      if (seen > 0) setSelected(new Set());
      await load();
    } catch (e: any) {
      toast({ title: 'Fehler', description: e?.message ?? 'Unbekannt', variant: 'destructive' });
    } finally { setRunning(false); }
  };

  const draftsByKey = new Map(drafts.map(d => [overdueKey(d.customer_id, d.currency), d]));
  const overdueByKey = new Map(accounts.map(a => [a.key, a.overdue]));
  /** Entwürfe, deren Betrag nicht mehr zum aktuellen Stand passt – ihr Versand ist gesperrt */
  const staleDrafts = drafts.filter(d => d.status === 'Entwurf'
    && draftStaleReason(d, overdueByKey.get(overdueKey(d.customer_id, d.currency))));
  const overdueTotals = sumByCurrency(accounts, a => a.overdue, a => a.currency);
  const unassignedTotals = sumByCurrency(unassigned, r => r.balance, r => r.currency);
  const withoutAccount = new Set(accounts.filter(a => !a.has_account).map(a => a.customer_id)).size;
  const q = search.trim().toLowerCase();
  const visibleAccounts = accounts
    .filter(a => (onlyWithReminder ? draftsByKey.has(a.key) : true))
    .filter(a => {
      if (q.length < 2) return true;
      const c = a.customers;
      const local = [c?.company_name, c?.contact_name, c?.email].filter(Boolean).join(' ').toLowerCase();
      return local.includes(q) || (matchIds?.has(a.customer_id) ?? false);
    });

  const allVisibleSelected = visibleAccounts.length > 0 && visibleAccounts.every(a => selected.has(a.customer_id));
  const toggleAll = () => {
    setSelected(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleAccounts.forEach(a => next.delete(a.customer_id));
      else visibleAccounts.forEach(a => next.add(a.customer_id));
      return next;
    });
  };
  const toggleOne = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });



  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        icon={AlertTriangle}
        title={`Mahnwesen ${region}`}
        subtitle={`Buchungskreis ${region} • Überfällige Forderungen, automatische Stufenfindung & manueller Versand`}
        meta={<div className="flex items-center gap-2"><RegionChip /><InfinityStatusBadge kind={loading ? 'progress' : 'done'} label={loading ? 'Lädt' : `${visibleAccounts.length}`} pulse={!loading} /></div>}
        actions={
          <>
            <div className="relative w-full sm:w-[300px]">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 ${searching ? 'animate-pulse text-primary' : 'text-muted-foreground'}`} />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, Firma, Auftrag, Seriennr., E-Mail…"
                className="pl-9 pr-8 h-9"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} aria-label="Suche leeren"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap">Status:</span>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[160px] h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="alle">Alle</SelectItem>
                  <SelectItem value="Entwurf">Entwurf</SelectItem>
                  <SelectItem value="Versendet">Versendet</SelectItem>
                  <SelectItem value="Bezahlt">Bezahlt</SelectItem>
                  <SelectItem value="Storniert">Storniert</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button variant={onlyWithReminder ? 'default' : 'outline'} size="sm" onClick={() => setOnlyWithReminder(v => !v)}>
              Nur mit Mahnung
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/finance/mahnwesen/einstellungen"><SettingsIcon className="w-4 h-4 mr-2" />Einstellungen</Link>
            </Button>
            <Button
              onClick={() => runEngine(Array.from(selected))}
              disabled={running || selected.size === 0}
              size="sm"
              variant="outline"
              className="border-amber-500/50 text-amber-500 hover:bg-amber-500/10"
            >
              {running ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <CheckSquare className="w-4 h-4 mr-2" />}
              Nur Ausgewählte ({selected.size})
            </Button>
            <Button onClick={() => runEngine()} disabled={running} size="sm" className="bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-semibold border-0">
              {running ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <PlayCircle className="w-4 h-4 mr-2" />}
              {running ? 'Lauf läuft…' : `Mahn-Engine ${region} starten`}
            </Button>

          </>
        }

      />

      {locks.status?.hold === 'held' ? (
        <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm" role="status" data-testid="finance-hold">
          <strong>Versand gesperrt.</strong> Die Finanzsperre ist aktiv ({locks.status.holdReason}). Der Server lehnt den Versand von Mahnungen ab, bis die Bankdaten geklärt sind.
          Die Mahn-Engine erstellt weiterhin nur Entwürfe zur manuellen Prüfung – es wird nichts versendet.
        </div>
      ) : !locks.loading && (
        <p className="mb-4 text-xs text-muted-foreground" role="status" data-testid="finance-hold-unknown">
          Finanzsperre: Status nicht verifiziert. Die Mahn-Engine erstellt nur Entwürfe; ob ein Versand zulässig ist, prüft der Server bei jedem Versand.
        </p>
      )}
      {!loading && loadError && (
        <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
          Überfällige Beträge konnten nicht ermittelt werden: {loadError}
        </div>
      )}
      {!loading && !loadError && (
        <div className="mb-4 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Stand jetzt, direkt aus den offenen Rechnungen: <strong className="text-foreground">{formatCurrencyTotals(overdueTotals, { fallback: region === 'CH' ? 'CHF' : 'EUR' })}</strong> überfällig
          {' '}bei {new Set(accounts.map(a => a.customer_id)).size} Kunden. EUR und CHF werden getrennt gemahnt.
          {withoutAccount > 0 && <> {withoutAccount} Kunden haben kein Finanzkonto und sind in der Liste gekennzeichnet.</>}
        </div>
      )}
      {!loading && staleDrafts.length > 0 && (
        <div className="mb-4 rounded-lg border border-orange-400/40 bg-orange-400/10 px-4 py-3 text-sm text-orange-300" role="status">
          {staleDrafts.length} Mahnentwürfe sind veraltet: ihr Betrag passt nicht mehr zu den aktuell überfälligen Rechnungen. Der Versand ist gesperrt – bitte diese Entwürfe löschen und die Mahn-Engine neu starten.
        </div>
      )}

      <DataCard className="overflow-hidden">
        {loading ? (
          <div className="p-4"><SkeletonTable rows={8} cols={7} /></div>
        ) : visibleAccounts.length === 0 ? (
          <div className="p-8"><EmptyState compact icon={Inbox} title="Keine Einträge" description={onlyWithReminder ? `Keine Konten mit Mahnung im Status „${statusFilter}".` : 'Alle Debitoren sind im grünen Bereich.'} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/30 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <Checkbox checked={allVisibleSelected} onCheckedChange={toggleAll} aria-label="Alle auswählen" />
                  </th>
                  <th className="text-left px-4 py-3 font-medium">Kunde</th>
                  <th className="text-left px-4 py-3 font-medium">E-Mail</th>
                  <th className="text-left px-4 py-3 font-medium">Aktuelle Stufe</th>
                  <th className="text-right px-4 py-3 font-medium">Überfällig</th>
                  <th className="text-left px-4 py-3 font-medium">Letzte Mahnung</th>
                  <th className="text-left px-4 py-3 font-medium">Mahnung ({statusFilter === 'alle' ? 'alle' : statusFilter})</th>
                  <th className="text-right px-4 py-3 font-medium">Aktion</th>
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map(a => {
                  const d = draftsByKey.get(a.key);
                  const stale = d && d.status === 'Entwurf' ? draftStaleReason(d, a.overdue) : null;
                  const isSel = selected.has(a.customer_id);

                  return (
                    <tr key={a.key} className={`border-t border-border hover:bg-muted/20 ${isSel ? 'bg-amber-500/5' : ''}`}>
                      <td className="px-4 py-3">
                        <Checkbox checked={isSel} onCheckedChange={() => toggleOne(a.customer_id)} aria-label="Auswählen" />
                      </td>
                      <td className="px-4 py-3">
                        {a.customers?.company_name || a.customers?.contact_name || a.customer_id.slice(0, 8)}
                        {!a.has_account && <Badge variant="outline" className="ml-2 border-orange-400/50 text-orange-400" title="Für diesen Kunden ist keine Finanzakte angelegt. Er wird trotzdem gemahnt; die Mahnstufe ergibt sich aus den versendeten Mahnungen.">Kein Finanzkonto</Badge>}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{a.customers?.email ?? '–'}</td>
                      <td className="px-4 py-3"><Badge variant="outline">{LEVEL_LABEL[a.reminder_level ?? 0] ?? `Stufe ${a.reminder_level}`}</Badge></td>
                      <td className="px-4 py-3 text-right tabular-nums text-destructive" title={`${a.invoice_count} überfällige Rechnung(en)`}>{fmt(a.overdue, a.currency)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{a.last_reminder_at ? new Date(a.last_reminder_at).toLocaleDateString('de-DE') : '–'}</td>
                      <td className="px-4 py-3">{d ? <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30">Stufe {d.level} • {fmt(d.total, d.currency)}</Badge> : '–'}
                        {stale && <Badge variant="outline" className="ml-2 border-orange-400/50 text-orange-400" title={stale}>veraltet</Badge>}</td>
                      <td className="px-4 py-3 text-right">
                        <Link to={`/finance/mahnwesen/${a.customer_id}`}>
                          <Button size="sm" variant="outline"><Eye className="w-3.5 h-3.5 mr-1" />Detail</Button>
                        </Link>
                      </td>

                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      {!loading && unassigned.length > 0 && (
        <DataCard className="overflow-hidden mt-6">
          <button type="button" onClick={() => setShowUnassigned(v => !v)} aria-expanded={showUnassigned}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/20">
            <span className="flex items-center gap-2 font-semibold">
              {showUnassigned ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              Ohne Kundenzuordnung – nicht im Mahnlauf
            </span>
            <span className="text-sm text-muted-foreground">{unassigned.length} Rechnungen • {formatCurrencyTotals(unassignedTotals)}</span>
          </button>
          {showUnassigned && (
            <>
              <p className="px-4 pb-3 text-sm text-muted-foreground">
                Diese überfälligen Rechnungen hängen an keinem Kunden und werden deshalb nicht gemahnt. Es wird nichts automatisch zugeordnet – bitte die Rechnung dem richtigen Kunden zuordnen.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/30 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-3 font-medium">Rechnung</th>
                      <th className="text-left px-4 py-3 font-medium">Name laut Rechnung</th>
                      <th className="text-left px-4 py-3 font-medium">Quelle</th>
                      <th className="text-left px-4 py-3 font-medium">Fällig</th>
                      <th className="text-right px-4 py-3 font-medium">Tage</th>
                      <th className="text-right px-4 py-3 font-medium">Offen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unassigned.map(r => (
                      <tr key={r.invoice_ref} className="border-t border-border">
                        <td className="px-4 py-2">{r.invoice_number ?? '–'}</td>
                        <td className="px-4 py-2">{r.customer_name || '–'}</td>
                        <td className="px-4 py-2 text-muted-foreground">{r.source_system ?? '–'}</td>
                        <td className="px-4 py-2 text-muted-foreground">{r.due_date ? new Date(r.due_date).toLocaleDateString('de-DE') : '–'}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{r.days_overdue}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-destructive">{fmt(r.balance, r.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </DataCard>
      )}
    </div>
  );
}
