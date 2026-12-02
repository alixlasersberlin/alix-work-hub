import { useMemo } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { employeeStats, type ViewRow } from '@/lib/sales/offer-control-view';
import { normalizeAdvisorName } from '@/lib/sales/offer-control';
import { useAliases, usePeriodOffers } from './data';
import { fmtDate, fmtTotals } from './shared';

const pct = (v: number | null) => (v == null ? '–' : `${v.toLocaleString('de-DE')} %`);
const hrs = (v: number | null) => (v == null ? '–' : `${Math.round(v)} Std.`);

export function EmployeeOverview({ rows, names, from, to, setRange, onShowEmployee }: {
  rows: ViewRow[]; names: Map<string, { name: string; isActive: boolean }>; from: string; to: string;
  setRange: (from: string, to: string) => void; onShowEmployee: (id: string) => void;
}) {
  const aliases = useAliases(true);
  const period = usePeriodOffers(from, to, true);
  const reassigned = useMemo(() => new Map(rows.filter((r) => r.reassigned_to).map((r) => [r.offer_id, r.reassigned_to!])), [rows]);
  const aliasMap = useMemo(() => new Map<string, string>((aliases.data ?? []).map((a: any) => [a.alias_normalized, a.employee_id])), [aliases.data]);
  const stats = useMemo(() => employeeStats(period.data ?? [], rows, aliasMap, reassigned), [period.data, rows, aliasMap, reassigned]);
  const unmapped = useMemo(() => (period.data ?? []).filter((o) => o.approval_status === 'approved' && !reassigned.get(o.id) && !aliasMap.get(normalizeAdvisorName(o.advisor))).length, [period.data, aliasMap, reassigned]);

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Zeitraum von<Input type="date" value={from} onChange={(e) => setRange(e.target.value, to)} /></label>
      <label className="text-sm">bis<Input type="date" value={to} onChange={(e) => setRange(from, e.target.value)} /></label>
      <p className="text-xs text-muted-foreground">Abschlussquote = angenommene ÷ alle im Zeitraum erstellten freigegebenen Angebote. „Entschieden“ = angenommene ÷ (angenommene + abgelehnte). Währungen werden getrennt summiert.</p>
    </div>
    {unmapped > 0 && <p className="text-sm text-orange-400">{unmapped} Angebote im Zeitraum haben keinen zugeordneten Verkaufsberater und fehlen in den Quoten. Zuordnung unter „Einstellungen“.</p>}
    <div className="overflow-x-auto rounded-lg border"><Table>
      <TableHeader><TableRow>
        <TableHead>Mitarbeiter</TableHead><TableHead className="text-right">Offen</TableHead><TableHead>Offener Wert</TableHead><TableHead className="text-right">Über 72 Std.</TableHead>
        <TableHead>Eskalierter Wert</TableHead><TableHead className="text-right">Abschlussquote</TableHead><TableHead className="text-right">Entschieden</TableHead>
        <TableHead className="text-right">Erstellt</TableHead><TableHead className="text-right">Angenommen</TableHead><TableHead className="text-right">Abgelehnt</TableHead>
        <TableHead>Angenommener Wert</TableHead><TableHead className="text-right">Kontakte</TableHead><TableHead className="text-right">Ohne Kontakt</TableHead>
        <TableHead>Ø bis Erstkontakt</TableHead><TableHead>Ø Abschlusszeit</TableHead><TableHead>Letzte Aktivität</TableHead><TableHead className="sr-only">Aktion</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {period.isLoading ? <TableRow><TableCell colSpan={17} className="py-8 text-center text-muted-foreground">Wird berechnet…</TableCell></TableRow>
          : stats.length === 0 ? <TableRow><TableCell colSpan={17} className="py-8 text-center text-muted-foreground">Keine Daten im Zeitraum.</TableCell></TableRow>
          : stats.map((s) => <TableRow key={s.employeeId}>
            <TableCell className="whitespace-nowrap font-medium">{names.get(s.employeeId)?.name ?? s.employeeId}{names.get(s.employeeId)?.isActive === false && <span className="ml-1 text-xs text-red-400">(inaktiv)</span>}</TableCell>
            <TableCell className="text-right tabular-nums">{s.open}</TableCell><TableCell className="whitespace-nowrap">{fmtTotals(s.openTotals)}</TableCell>
            <TableCell className="text-right tabular-nums">{s.escalated}</TableCell><TableCell className="whitespace-nowrap">{fmtTotals(s.escalatedTotals)}</TableCell>
            <TableCell className="text-right">{pct(s.rateOverall)}</TableCell><TableCell className="text-right">{pct(s.rateDecided)}</TableCell>
            <TableCell className="text-right tabular-nums">{s.created}</TableCell><TableCell className="text-right tabular-nums">{s.accepted}</TableCell><TableCell className="text-right tabular-nums">{s.declined}</TableCell>
            <TableCell className="whitespace-nowrap">{fmtTotals(s.acceptedTotals)}</TableCell><TableCell className="text-right tabular-nums">{s.contacts}</TableCell>
            <TableCell className="text-right tabular-nums">{s.notContacted}</TableCell><TableCell>{hrs(s.avgFirstContactHours)}</TableCell><TableCell>{hrs(s.avgCloseHours)}</TableCell>
            <TableCell className="whitespace-nowrap">{fmtDate(s.lastContactAt)}</TableCell>
            <TableCell><Button size="sm" variant="outline" onClick={() => onShowEmployee(s.employeeId)}>Angebote</Button></TableCell>
          </TableRow>)}
      </TableBody>
    </Table></div>
  </div>;
}
