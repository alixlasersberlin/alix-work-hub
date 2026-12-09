import { useEffect, useState } from 'react';
import { maskRevenueString } from '@/lib/revenue-mask';
import { useNavigate } from 'react-router-dom';
import { TrendingUp, Banknote, AlertTriangle, Users, ArrowRight, Inbox } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { DataCard } from '@/components/PageShell';
import { Button } from '@/components/ui/button';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, Legend } from 'recharts';
import { PageHeader } from '@/components/infinity/PageHeader';
import { KpiTile } from '@/components/infinity/KpiTile';
import { SkeletonKpiGrid } from '@/components/infinity/Skeleton';
import { EmptyState } from '@/components/infinity/EmptyState';
import { StatusBadge as InfinityStatusBadge } from '@/components/infinity/StatusBadge';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import { formatCurrencyTotals, formatMoney, sumByCurrency } from '@/lib/finance/overdue';
import { fetchCustomersByIds, fetchOverdueByCustomer, regionsOf, type OverdueCustomerInfo, type OverdueCustomerRow } from '@/lib/finance/overdue-api';

const _fmtBase = (n: number, cur: string) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n || 0);


export default function FinanceCockpit() {
  const nav = useNavigate();
  const { region } = useAccountingRegion();
  const currency = region === 'CH' ? 'CHF' : 'EUR';
  const fmt = (n: number) => maskRevenueString(_fmtBase(n, currency));
  const [loading, setLoading] = useState(true);
  const [tx, setTx] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [reminders, setReminders] = useState<any[]>([]);
  /** Überfällig je Kunde und Währung, live aus den offenen Rechnungen */
  const [overdueRows, setOverdueRows] = useState<(OverdueCustomerRow & { customer?: OverdueCustomerInfo })[]>([]);


  useEffect(() => {
    (async () => {
      setLoading(true);
      const yearStart = new Date(new Date().getFullYear(), 0, 1).toISOString().slice(0, 10);
      const [t, a, r] = await Promise.all([
        supabase.from('finance_transactions').select('amount, transaction_type, booking_date, customer:customer_id(source_system, company_name, contact_name)').in('accounting_region', (String(region) === 'ALL' ? ['EU','CH'] : [region]) as any).gte('booking_date', yearStart).order('booking_date'),
        supabase.from('finance_accounts').select('customer_id, current_balance, customers:customer_id(company_name, contact_name, source_system)').in('accounting_region', (String(region) === 'ALL' ? ['EU','CH'] : [region]) as any).order('current_balance', { ascending: false }).limit(50),
        supabase.from('finance_reminders' as any).select('id, status').in('accounting_region', String(region) === 'ALL' ? ['EU','CH'] : [region]).neq('status', 'erledigt'),
      ]);
      setTx(t.data ?? []);
      setAccounts(a.data ?? []);
      setReminders((r.data ?? []) as any[]);
      try {
        const live = (await fetchOverdueByCustomer()).filter((x) => regionsOf(region).includes(x.accounting_region));
        const custs = await fetchCustomersByIds(live.map((x) => x.customer_id));
        setOverdueRows(live.map((x) => ({ ...x, customer: custs.get(x.customer_id) })).sort((x, y) => y.overdue - x.overdue));
      } catch { setOverdueRows([]); }
      setLoading(false);
    })();
  }, [region]);


  // loading handled inline via skeletons

  const now = new Date();
  const mtd = tx.filter(r => new Date(r.booking_date).getMonth() === now.getMonth() && r.transaction_type === 'Rechnung').reduce((s, r) => s + Number(r.amount), 0);
  const ytd = tx.filter(r => r.transaction_type === 'Rechnung').reduce((s, r) => s + Number(r.amount), 0);
  const paid = tx.filter(r => r.transaction_type === 'Zahlung').reduce((s, r) => s + Number(r.amount), 0);
  const openBalance = accounts.reduce((s, a) => s + Number(a.current_balance || 0), 0);
  const overdueTotalsText = (rows: typeof overdueRows) => maskRevenueString(formatCurrencyTotals(sumByCurrency(rows, (x) => x.overdue, (x) => x.currency), { fallback: currency, maximumFractionDigits: 0 }));

  // Per month income
  const months: Record<string, { month: string; de: number; at: number }> = {};
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), i, 1);
    const k = d.toISOString().slice(0, 7);
    months[k] = { month: d.toLocaleDateString('de-DE', { month: 'short' }), de: 0, at: 0 };
  }
  for (const r of tx) {
    if (r.transaction_type !== 'Rechnung') continue;
    const k = r.booking_date.slice(0, 7);
    if (!months[k]) continue;
    const src = r.customer?.source_system;
    if (src === 'zoho_eu_2') months[k].at += Number(r.amount);
    else months[k].de += Number(r.amount);
  }
  const monthData = Object.values(months);

  const topDebtors = overdueRows.slice(0, 10);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Finance Cockpit ${region === 'CH' ? '🇨🇭 CH' : '🇪🇺 EU'}`}
        subtitle="Konsolidiertes Reporting für Geschäftsführung & Finance"
        icon={TrendingUp}
        meta={<InfinityStatusBadge kind={loading ? 'progress' : 'done'} label={loading ? 'Lädt' : 'Live'} pulse={!loading} dotOnly />}
      />


      {loading ? (
        <SkeletonKpiGrid count={4} />
      ) : (
        <div className="grid md:grid-cols-4 gap-4">
          <KpiTile label="Umsatz MTD" value={fmt(mtd)} icon={TrendingUp} accent="gold" />
          <KpiTile label="Umsatz YTD" value={fmt(ytd)} icon={Banknote} accent="emerald" />
          <KpiTile label="Offene Forderungen" value={fmt(openBalance)} icon={Users} accent="sky" />
          <KpiTile label="Überfällig" value={overdueTotalsText(overdueRows)} icon={AlertTriangle} accent="rose" />
        </div>
      )}

      {!loading && (
        <div className="grid md:grid-cols-2 gap-4">
          {(['de', 'at'] as const).map(code => {
            const src = code === 'de' ? 'zoho_eu_1' : 'zoho_eu_2';
            const label = code === 'de' ? 'Alix Deutschland 🇩🇪' : 'Alix Austria 🇦🇹';
            const yTx = tx.filter(r => r.customer?.source_system === src && r.transaction_type === 'Rechnung').reduce((s, r) => s + Number(r.amount), 0);
            const oAcc = accounts.filter(a => a.customers?.source_system === src);
            const openB = oAcc.reduce((s, a) => s + Number(a.current_balance || 0), 0);
            const overB = overdueTotalsText(overdueRows.filter((x) => x.customer?.source_system === src));
            return (
              <button key={code} onClick={() => nav(`/finance/cockpit/mandant/${code}`)}
                className="text-left border border-border rounded-lg p-5 bg-card hover:border-primary/60 hover:shadow-lg transition-all">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-semibold text-lg">{label}</div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="grid grid-cols-3 gap-3 text-sm">
                  <div><div className="text-muted-foreground text-xs">YTD Umsatz</div><div className="font-medium">{fmt(yTx)}</div></div>
                  <div><div className="text-muted-foreground text-xs">Offen</div><div className="font-medium">{fmt(openB)}</div></div>
                  <div><div className="text-muted-foreground text-xs">Überfällig</div><div className="font-medium text-destructive">{overB}</div></div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <DataCard title="Monatsumsatz pro Mandant (laufendes Jahr)">
        <div className="h-72">
          <ResponsiveContainer>
            <BarChart data={monthData}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="month" />
              <YAxis />
              <Tooltip formatter={(v: any) => fmt(Number(v))} />
              <Legend />
              <Bar dataKey="de" name="Alix Deutschland 🇩🇪" fill="hsl(var(--primary))" />
              <Bar dataKey="at" name="Alix Austria 🇦🇹" fill="hsl(var(--accent))" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </DataCard>

      <div className="grid md:grid-cols-2 gap-4">
        <DataCard title="Cashflow YTD">
          <div className="h-64">
            <ResponsiveContainer>
              <LineChart data={[
                { name: 'Rechnungen', value: ytd },
                { name: 'Zahlungen', value: paid },
                { name: 'Offen', value: openBalance },
              ]}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip formatter={(v: any) => fmt(Number(v))} />
                <Line type="monotone" dataKey="value" stroke="hsl(var(--primary))" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </DataCard>

        <DataCard title="Top 10 Schuldner">
          {topDebtors.length === 0 ? (
            <EmptyState compact icon={Inbox} title="Keine überfälligen Debitoren" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left border-b border-border"><th className="p-2">Kunde</th><th className="p-2 text-right">Überfällig</th><th></th></tr></thead>
                <tbody>
                  {topDebtors.map((a, i) => (
                    <tr key={i} className="border-b border-border/50">
                      <td className="p-2">{a.customer?.company_name || a.customer?.contact_name || a.customer_id}</td>
                      <td className="p-2 text-right text-destructive font-medium">{maskRevenueString(formatMoney(a.overdue, a.currency, 0))}</td>
                      <td className="p-2"><Button size="sm" variant="ghost" onClick={() => nav(`/finance/mahnwesen/${a.customer_id}`)}><ArrowRight className="h-4 w-4" /></Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      </div>

      <div className="grid md:grid-cols-4 gap-4">
        <Button variant="outline" onClick={() => nav('/finance/bwa')}><TrendingUp className="h-4 w-4 mr-2" />BWA</Button>
        <Button variant="outline" onClick={() => nav('/finance/guv')}>GuV</Button>
        <Button variant="outline" onClick={() => nav('/finance/bilanz')}>Bilanz</Button>
        <Button variant="outline" onClick={() => nav('/finance/jahresabschluss')}>Jahresabschluss</Button>
        <Button variant="outline" onClick={() => nav('/finance/mahnwesen')}><AlertTriangle className="h-4 w-4 mr-2" />Mahnwesen</Button>
        <Button variant="outline" onClick={() => nav('/finance/bank')}><Banknote className="h-4 w-4 mr-2" />Bankimport</Button>
        <Button variant="outline" onClick={() => nav('/finance/sepa')}><Users className="h-4 w-4 mr-2" />SEPA-Läufe</Button>
        <Button variant="outline" onClick={() => nav('/finance/liquiditaet')}>Liquidität</Button>
      </div>
    </div>
  );
}
