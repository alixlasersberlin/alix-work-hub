import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { closingRates } from '@/lib/sales/offer-control';
import { filterRows, isAccepted, isDeclined, kpis, toViewRow, type ViewRow } from '@/lib/sales/offer-control-view';
import { db, toRuleSettings, useOfcSettings, useOpenStates, usePeriodOffers, useProfiles } from '@/components/sales/offer-control/data';
import { buildTiles, KpiTiles } from '@/components/sales/offer-control/KpiTiles';
import { FilterBar, OfferTable, type Filters } from '@/components/sales/offer-control/OfferTable';
import { OfferDetailDialog } from '@/components/sales/offer-control/OfferDetailDialog';
import { EmployeeOverview } from '@/components/sales/offer-control/EmployeeOverview';
import { ContactsTab, SendLogTab } from '@/components/sales/offer-control/LogTabs';
import { SettingsTab } from '@/components/sales/offer-control/SettingsTab';

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const FILTER_KEYS: (keyof Filters)[] = ['search', 'employee', 'stage', 'contact', 'minAge', 'minValue', 'from', 'to'];

export default function Angebotsueberwachung() {
  const { hasRole, user } = useAuth();
  const isSuper = hasRole('Super Admin');
  const admin = isSuper || hasRole('Admin');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? (admin ? 'monitor' : 'meine');
  const tile = params.get('tile');
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ''])) as Filters;
  const periodTo = params.get('pto') ?? isoDay(new Date());
  const periodFrom = params.get('pfrom') ?? isoDay(new Date(Date.now() - 90 * 86_400_000));
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };

  const settings = useOfcSettings(admin);
  const states = useOpenStates();
  const profiles = useProfiles();
  const period = usePeriodOffers(periodFrom, periodTo, admin);
  const myClosed = useQuery({
    queryKey: ['ofc', 'states', 'closed', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db.from('ofc_offer_state').select('offer_id, closure_reason, employee_id, reassigned_to, offer_created_at, closed_at')
        .not('closed_at', 'is', null).limit(1000);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const [open, setOpen] = useState<ViewRow | null>(null);

  const ruleSettings = toRuleSettings(settings.data);
  const now = new Date();
  const allRows = useMemo(() => (states.data ?? []).map((s) => toViewRow(s, now, ruleSettings)), [states.data, settings.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const scoped = useMemo(() => {
    if (tab === 'meine' || !admin) return allRows.filter((r) => !admin || r.responsibleId === user?.id);
    return allRows;
  }, [allRows, tab, admin, user?.id]);
  const tabTile = tab === 'faellig' ? 'dueToday' : tab === 'eskaliert' ? 'escalated' : tile;
  const visible = useMemo(() => filterRows(scoped, {
    tile: tabTile && tabTile !== 'closed' && tabTile !== 'rate' ? tabTile : null, search: filters.search, employee: filters.employee || null, stage: filters.stage || null,
    contact: filters.contact || null, minAge: filters.minAge ? Number(filters.minAge) : null, minValue: filters.minValue ? Number(filters.minValue) : null,
    from: filters.from || null, to: filters.to || null,
  }), [scoped, tabTile, filters.search, filters.employee, filters.stage, filters.contact, filters.minAge, filters.minValue, filters.from, filters.to]);

  const names = profiles.data ?? new Map();
  const employees = useMemo(() => [...names.values()].sort((a, b) => a.name.localeCompare(b.name)), [names]);
  const employeeOptions = useMemo(() => {
    const ids = new Set(allRows.map((r) => r.responsibleId).filter(Boolean) as string[]);
    return employees.filter((e) => ids.has(e.id));
  }, [allRows, employees]);

  const personalTab = tab === 'meine' || !admin;
  const closedMine = (myClosed.data ?? []).filter((s) => !admin || !personalTab || (s.reassigned_to ?? s.employee_id) === user?.id);
  const extra = useMemo(() => {
    if (!personalTab && period.data) {
      const approved = period.data.filter((o) => o.approval_status === 'approved');
      const acc = approved.filter(isAccepted);
      const r = closingRates({ created: approved.length, accepted: acc.length, declined: approved.filter(isDeclined).length });
      const durations = acc.map((o) => o.signed_at || o.accepted_at).map((end, i) => end ? (new Date(end).getTime() - new Date(acc[i].created_at).getTime()) / 3_600_000 : null).filter((x): x is number => x != null);
      const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
      return { closed: closedMine.length, rate: r.overall == null ? null : `${r.overall.toLocaleString('de-DE')} %`, avgClose: avg == null ? null : avg >= 48 ? `${Math.round(avg / 24)} Tage` : `${Math.round(avg)} Std.` };
    }
    const accepted = closedMine.filter((s) => s.closure_reason === 'accepted' || s.closure_reason === 'status_closed').length;
    const total = closedMine.length + scoped.length;
    const r = closingRates({ created: total, accepted, declined: 0 });
    return { closed: closedMine.length, rate: r.overall == null ? null : `${r.overall.toLocaleString('de-DE')} %`, avgClose: null };
  }, [personalTab, period.data, closedMine, scoped.length]);

  const tiles = buildTiles(kpis(scoped), extra, !personalTab);
  const showList = ['monitor', 'meine', 'faellig', 'eskaliert'].includes(tab);
  const title = personalTab ? 'Meine Angebote – ALIX OFFER CONTROL' : 'ALIX WORK – SALES CONTROL CENTER';
  const live = settings.data ? settings.data.production_released && !settings.data.test_mode : null;

  return <div className="container mx-auto space-y-5 p-4 sm:p-6">
    <PageHeader icon={ShieldAlert} title={title} subtitle="Angebotsüberwachung: Erinnerungen nach 24, 48 und 72 Stunden, Eskalation an den Super Admin" noBreadcrumbs actions={
      <Button variant="outline" size="icon" aria-label="Aktualisieren" title="Aktualisieren" onClick={() => { void states.refetch(); void myClosed.refetch(); }}>
        <RefreshCw className={`h-4 w-4 ${states.isFetching ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      </Button>} />
    {admin && live === false && <div className="rounded-md border border-sky-500/40 bg-sky-500/10 p-3 text-sm text-sky-200">Testmodus: Es werden keine E-Mails versendet, nur Vorschauen im Versandprotokoll. Freigabe unter „Einstellungen“.</div>}
    {admin && settings.data?.emergency_stop && <div role="alert" className="rounded-md border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-300">Notstopp aktiv: Es werden keine Erinnerungen oder Berichte erzeugt.</div>}

    <Tabs value={tab} onValueChange={(v) => update({ tab: v, tile: null })}>
      <TabsList className="h-auto flex-wrap justify-start">
        {admin && <TabsTrigger value="monitor">Angebotsmonitor</TabsTrigger>}
        <TabsTrigger value="meine">Meine offenen Angebote</TabsTrigger>
        <TabsTrigger value="faellig">Fällige Kundenkontakte</TabsTrigger>
        <TabsTrigger value="eskaliert">Eskalierte Angebote</TabsTrigger>
        {admin && <TabsTrigger value="mitarbeiter">Mitarbeiterübersicht</TabsTrigger>}
        <TabsTrigger value="kontakte">Kontakthistorie</TabsTrigger>
        <TabsTrigger value="versand">Versandprotokoll</TabsTrigger>
        {admin && <TabsTrigger value="einstellungen">Einstellungen</TabsTrigger>}
      </TabsList>
    </Tabs>

    {showList && <>
      <KpiTiles tiles={tiles} active={tabTile} onSelect={(k) => k === 'closed' || k === 'rate' ? undefined : update({ tile: k === 'open' ? null : k, tab: tab === 'faellig' || tab === 'eskaliert' ? (admin ? 'monitor' : 'meine') : tab })} />
      <FilterBar f={filters} set={(k, v) => update({ [k]: v })} employees={employeeOptions} showEmployee={admin && tab !== 'meine'} />
      {states.error ? <div role="alert" className="text-destructive">Angebote konnten nicht geladen werden. <Button variant="outline" size="sm" onClick={() => void states.refetch()}>Erneut laden</Button></div>
        : <OfferTable rows={visible} names={names} loading={states.isLoading} onOpen={setOpen} />}
      <p className="text-xs text-muted-foreground">{visible.length} von {scoped.length} offenen Angeboten · Farben: Grün = Kontakt dokumentiert, Gelb = Kontakt erforderlich, Orange = über 48 Std., Rot = über 72 Std., Dunkelrot = über 7 Tage.</p>
    </>}
    {tab === 'mitarbeiter' && admin && <EmployeeOverview rows={allRows} names={names} from={periodFrom} to={periodTo}
      setRange={(f, t) => update({ pfrom: f, pto: t })} onShowEmployee={(id) => update({ tab: 'monitor', employee: id, tile: null })} />}
    {tab === 'kontakte' && <ContactsTab />}
    {tab === 'versand' && <SendLogTab />}
    {tab === 'einstellungen' && admin && <SettingsTab canEdit={isSuper} employees={employees} />}

    <OfferDetailDialog row={open} onClose={() => setOpen(null)} canReassign={isSuper} employees={employees} currentUserId={user?.id ?? null} />
  </div>;
}
