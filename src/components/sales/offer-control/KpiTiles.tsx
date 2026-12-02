import { cn } from '@/lib/utils';
import { fmtTotals } from './shared';
import type { kpis as kpiFn } from '@/lib/sales/offer-control-view';

type K = ReturnType<typeof kpiFn>;
export type Tile = { key: string | null; label: string; value: string; tone?: 'warn' | 'danger' | 'ok' };

export function buildTiles(k: K, extra: { closed: number; rate: string | null; avgClose: string | null }, admin: boolean): Tile[] {
  const own = admin ? '' : 'Meine ';
  const tiles: Tile[] = [
    { key: 'open', label: admin ? 'Offene Angebote' : 'Meine offenen Angebote', value: String(k.open) },
    { key: 'open', label: admin ? 'Offener Angebotswert' : 'Mein offener Angebotswert', value: fmtTotals(k.openTotals) },
    { key: 'dueToday', label: 'Heute fällige Kundenkontakte', value: String(k.dueToday), tone: k.dueToday ? 'warn' : undefined },
    { key: 'over24', label: 'Älter als 24 Stunden', value: String(k.over24) },
    { key: 'over48', label: 'Älter als 48 Stunden', value: String(k.over48), tone: k.over48 ? 'warn' : undefined },
    { key: 'over72', label: 'Älter als 72 Stunden', value: String(k.over72), tone: k.over72 ? 'danger' : undefined },
    ...(admin ? [{ key: 'over7d', label: 'Älter als 7 Tage', value: String(k.over7d), tone: k.over7d ? 'danger' as const : undefined }] : []),
    { key: 'escalated', label: `${own}Eskalierte Angebote`.trim(), value: String(k.escalated), tone: k.escalated ? 'danger' : undefined },
    ...(admin ? [{ key: 'escalated', label: 'Eskalierter Angebotswert', value: fmtTotals(k.escalatedTotals), tone: k.escalated ? 'danger' as const : undefined }] : []),
    { key: 'noContact', label: 'Ohne Kundenkontakt', value: String(k.noContact), tone: k.noContact ? 'warn' : undefined },
    { key: 'callbackOverdue', label: 'Überfällige Rückruftermine', value: String(k.callbackOverdue), tone: k.callbackOverdue ? 'danger' : undefined },
    { key: 'closed', label: 'Abgeschlossene Angebote', value: String(extra.closed), tone: 'ok' },
    { key: 'rate', label: admin ? 'Abschlussquote (Unternehmen)' : 'Persönliche Abschlussquote', value: extra.rate ?? '–' },
    ...(admin ? [{ key: 'rate', label: 'Ø Angebotsabschlusszeit', value: extra.avgClose ?? '–' }] : []),
    ...(admin && k.unassigned ? [{ key: 'unassigned', label: 'Ohne verantwortlichen Mitarbeiter', value: String(k.unassigned), tone: 'danger' as const }] : []),
  ];
  return tiles;
}

export function KpiTiles({ tiles, active, onSelect }: { tiles: Tile[]; active: string | null; onSelect: (key: string | null) => void }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
    {tiles.map((t, i) => <button key={`${t.label}-${i}`} type="button" onClick={() => onSelect(t.key)}
      className={cn('rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && active === t.key && 'border-primary ring-1 ring-primary/50')}>
      <div className="text-xs text-muted-foreground">{t.label}</div>
      <div className={cn('mt-1 text-xl font-semibold tabular-nums', t.tone === 'danger' && 'text-red-400', t.tone === 'warn' && 'text-orange-400', t.tone === 'ok' && 'text-emerald-400')}>{t.value}</div>
    </button>)}
  </div>;
}
