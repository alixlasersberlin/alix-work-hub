import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { BarChart3 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { lockStatistics, loadLockPaymentEvidence, type StatisticsLock } from '@/lib/geraetesperren/statistics';

const number = (n: number | null, suffix = '') => n == null ? '—' : `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(n)}${suffix}`;
export function LockStatistics({ locks, loading, error }: { locks: StatisticsLock[]; loading: boolean; error: string | null }) {
  const [params, setParams] = useSearchParams();
  const from = params.get('statistik-von') || '', to = params.get('statistik-bis') || '';
  const evidence = useQuery({ queryKey: ['device-lock-payment-evidence', locks], queryFn: () => loadLockPaymentEvidence(locks), enabled: !loading && !error, staleTime: 0 });
  const selected = useMemo(() => locks.filter(l => (!from || (l.return_date ?? '') >= from) && (!to || (l.return_date ?? '').slice(0, 10) <= to)), [locks, from, to]);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  const s = useMemo(() => lockStatistics(selected, evidence.data ?? [], today), [selected, evidence.data, today]);
  const update = (key: string, value: string) => setParams(p => { value ? p.set(key, value) : p.delete(key); return p; }, { replace: true });
  const unavailable = error || evidence.isError || (from && to && from > to);
  return <Card>
    <CardHeader className="gap-3">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <CardTitle className="flex items-center gap-2 text-base"><BarChart3 className="h-5 w-5 text-primary" /> Zahlungsstatistik</CardTitle>
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <label>Rücklastschrift von<Input aria-label="Rücklastschrift von" type="date" className="mt-1 w-40" value={from} onChange={e => update('statistik-von', e.target.value)} /></label>
          <label>Rücklastschrift bis<Input aria-label="Rücklastschrift bis" type="date" className="mt-1 w-40" value={to} onChange={e => update('statistik-bis', e.target.value)} /></label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Alle zugänglichen Gerätesperren im gewählten Rücklastschriftzeitraum – unabhängig von Tabellenfilter, Suche und Markierung.</p>
    </CardHeader>
    <CardContent className="space-y-5">
      {unavailable ? <p role="alert" className="text-sm text-destructive">{from && to && from > to ? 'Das Enddatum muss nach dem Startdatum liegen.' : 'Statistik nicht verfügbar: Sperren oder Zahlungsnachweise konnten nicht vollständig geladen werden.'}</p>
        : loading || evidence.isPending || evidence.isFetching ? <p className="text-sm text-muted-foreground">Zahlungsnachweise werden geladen…</p>
        : <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {[
              ['Ø bis Vollzahlung', number(s.average, ' Tage'), `${s.paidCases} vollständig bezahlte Fälle mit Datum`],
              ['Belegte Zahlerquote', number(s.quota, ' %'), `${s.paidCustomers} von ${s.customers} Kunden: alle Fälle beglichen`],
              ['Median bis Vollzahlung', number(s.median, ' Tage'), `Schnellste ${number(s.min)} / langsamste ${number(s.max)} Tage`],
              ['Ausgewertete Fälle', String(s.total), `${s.paidCases} voll bezahlt · ${s.partialCases} teilbezahlt`],
            ].map(([title, value, detail]) => <div key={title} className="rounded-lg border border-border bg-muted/20 p-4"><p className="text-xs text-muted-foreground">{title}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p><p className="mt-2 text-xs text-muted-foreground">{detail}</p></div>)}
          </div>
          {s.total === 0 ? <p className="text-sm text-muted-foreground">Keine Rücklastschriften in diesem Zeitraum.</p> : <div className="grid lg:grid-cols-2 gap-5">
            <div className="rounded-lg border border-border p-4">
              <h3 className="text-sm font-medium mb-3">Zeit von Rücklastschrift bis vollständiger Zahlung</h3>
              {s.paidCases ? <div role="img" aria-label={`Zahlungsdauer: ${s.buckets.map(b => `${b.name}: ${b.count} Fälle`).join(', ')}`} className="h-52">
                <ResponsiveContainer width="100%" height="100%"><BarChart data={s.buckets} margin={{ top: 8, right: 8, left: -25, bottom: 0 }}>
                  <CartesianGrid stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="name" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} />
                  <Tooltip contentStyle={{ background: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }} /><Bar name="Bezahlte Fälle" dataKey="count" fill="hsl(var(--primary))" radius={[5, 5, 0, 0]} isAnimationActive={false} />
                </BarChart></ResponsiveContainer>
              </div> : <p className="text-sm text-muted-foreground py-12">Noch keine vollständige Zahlung mit belegtem Datum.</p>}
            </div>
            <div className="rounded-lg border border-border p-4 space-y-4">
              <h3 className="text-sm font-medium">Kunden mit vollständig beglichenen Rücklastschriften</h3>
              <div className="h-5 rounded-full bg-muted overflow-hidden" role="img" aria-label={`${s.paidCustomers} von ${s.customers} Kunden vollständig bezahlt`}><div className="h-full bg-primary" style={{ width: `${s.quota ?? 0}%` }} /></div>
              <p className="text-sm">{s.paidCustomers} Zahler · {s.customers - s.paidCustomers} Kunden nicht vollständig als bezahlt belegt</p>
              <div className="space-y-2 text-xs text-muted-foreground">
                <p>{s.unproven} Fälle ohne belegten Zahlungseingang · {s.releasedWithoutProof} aufgehobene Sperren ohne vollständigen Zahlungsnachweis</p>
                <p>Ø Alter nicht vollständig beglichener Fälle: {number(s.openAge.length ? s.openAge.reduce((a, b) => a + b, 0) / s.openAge.length : null, ' Tage')}</p>
                {s.money.map(m => <p key={m.currency}>{m.currency}: {number(m.received)} von {number(m.total)} als Zahlung belegt ({number(m.total ? m.received / m.total * 100 : null, ' %')})</p>)}
                {s.invalid > 0 && <p>{s.invalid} Fälle mit fehlenden/ungültigen Daten – keine Zahlungsdauer berechnet.</p>}
              </div>
            </div>
          </div>}
          <p className="text-xs text-muted-foreground">Grundlage: direkt zugeordnete aktive Zahlungsbuchungen, sonst verbuchte Bankzuordnungen zur eindeutigen Rechnungs-ID, ab Rücklastschriftdatum bis heute. Gegenbuchungen werden berücksichtigt. Aufhebung allein ist kein Zahlungsnachweis. Fehlende Verknüpfungen oder nicht zugängliche Buchungen können die belegte Quote unterschätzen; dies ist keine vollständige Saldenauskunft. EUR und CHF werden nicht zusammengerechnet.</p>
        </>}
    </CardContent>
  </Card>;
}