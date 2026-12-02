import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { formatTotals, type Urgency } from '@/lib/sales/offer-control';

export const URGENCY_CLASS: Record<Urgency, string> = {
  gruen: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  gelb: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
  orange: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  rot: 'bg-red-500/15 text-red-400 border-red-500/30',
  dunkelrot: 'bg-red-900/40 text-red-200 border-red-700/60',
};

export function UrgencyBadge({ urgency, label }: { urgency: Urgency; label: string }) {
  return <Badge variant="outline" className={cn('whitespace-nowrap font-medium', URGENCY_CLASS[urgency])}>{label}</Badge>;
}

export const fmtDate = (v?: string | null) => v ? new Date(v).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' }) : '–';
export const fmtMoney = (v: number, c = 'EUR') => new Intl.NumberFormat('de-DE', { style: 'currency', currency: c || 'EUR' }).format(Number(v) || 0);
export const fmtHours = (h: number) => h >= 48 ? `${Math.floor(h / 24)} T ${Math.floor(h % 24)} Std.` : `${Math.floor(h)} Std.`;
export const fmtTotals = formatTotals;

export const offerEditPath = (n?: string | null) => `/verkauf/angebot/neu?edit=${encodeURIComponent(n ?? '')}`;
