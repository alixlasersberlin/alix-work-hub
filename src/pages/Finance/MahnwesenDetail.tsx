import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Send, Trash2, Mail } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { DataCard } from '@/components/PageShell';
import { PageHeader } from '@/components/infinity/PageHeader';
import { SkeletonTable } from '@/components/infinity/Skeleton';
import { InfinityStatusBadge } from '@/components/infinity/StatusBadge';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import { RegionChip } from '@/components/finance/RegionChip';
import { draftStaleReason, formatCurrencyTotals, formatMoney, normCurrency, sumByCurrency } from '@/lib/finance/overdue';
import { fetchOverdueByCustomer, type OverdueCustomerRow } from '@/lib/finance/overdue-api';
import { handoverBlockReason } from '@/lib/finance/handover';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from '@/components/ui/alert-dialog';

const LEVEL_LABEL = ['—', 'Zahlungserinnerung', '1. Mahnung', '2. Mahnung', 'Letzte Mahnung'];

export default function FinanceMahnwesenDetail() {
  const { customerId } = useParams<{ customerId: string }>();
  const { roles } = useAuth();
  const { region } = useAccountingRegion();
  const defaultCur = region === 'CH' ? 'CHF' : 'EUR';
  const fmt = (n: number | null | undefined, cur?: string | null) => typeof n === 'number' ? formatMoney(n, cur ?? defaultCur) : '–';
  const isSuperAdmin = (roles.includes('Super Admin') || roles.includes('Admin'));

  const [customer, setCustomer] = useState<any>(null);
  const [account, setAccount] = useState<any>(null);
  /** Aktuell überfällige Beträge je Währung, live aus den offenen Rechnungen; null = nicht ermittelbar */
  const [live, setLive] = useState<OverdueCustomerRow[] | null>(null);
  const [reminders, setReminders] = useState<any[]>([]);
  const [itemsByReminder, setItemsByReminder] = useState<Record<string, any[]>>({});
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [delTarget, setDelTarget] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);
  /** Mahnungen mit abgegebenen Rechnungen: Versand gesperrt, Hinweis je Mahnung */
  const [blockByReminder, setBlockByReminder] = useState<Record<string, string>>({});

  const load = async () => {
    if (!customerId) return;
    setLoading(true);
    const [c, a, r, bd, lv] = await Promise.all([
      supabase.from('customers').select('id, company_name, contact_name, email').eq('id', customerId).maybeSingle(),
      supabase.from('finance_accounts' as any).select('*').eq('customer_id', customerId).in('accounting_region', String(region) === 'ALL' ? ['EU','CH'] : [region]).maybeSingle(),
      supabase.from('finance_reminders' as any).select('*').eq('customer_id', customerId).in('accounting_region', String(region) === 'ALL' ? ['EU','CH'] : [region]).order('created_at', { ascending: false }),
      supabase.from('customer_bank_details').select('iban, bic, bank_name').eq('customer_id', customerId).maybeSingle(),
      fetchOverdueByCustomer([customerId]).catch(() => null),
    ]);
    setLive(lv);
    setCustomer(c.data ? { ...c.data, ...(bd.data ?? { iban: null, bic: null, bank_name: null }) } : null);
    setAccount(a.data);
    const rems = ((r.data ?? []) as any[]);
    setReminders(rems);
    if (rems.length) {
      const { data: items } = await supabase.from('finance_reminder_items' as any).select('*').in('reminder_id', rems.map(x => x.id));
      const grouped: Record<string, any[]> = {};
      ((items ?? []) as any[]).forEach((it: any) => {
        grouped[it.reminder_id] = grouped[it.reminder_id] || [];
        grouped[it.reminder_id].push(it);
      });
      setItemsByReminder(grouped);
      const draftIds = rems.filter((x) => x.status === 'Entwurf').map((x) => x.id);
      const blocks: Record<string, string> = {};
      if (draftIds.length) {
        const { data: ho } = await (supabase as any).rpc('finance_reminder_handover', { p_reminder_ids: draftIds });
        const byRem: Record<string, any[]> = {};
        ((ho ?? []) as any[]).forEach((h) => { (byRem[h.reminder_id] = byRem[h.reminder_id] || []).push(h); });
        Object.entries(byRem).forEach(([id, list]) => {
          const reason = handoverBlockReason(list);
          if (reason) blocks[id] = `${reason} (${list.map((h) => h.invoice_number).filter(Boolean).join(', ')})`;
        });
      }
      setBlockByReminder(blocks);
    } else {
      setItemsByReminder({});
      setBlockByReminder({});
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, [customerId, region]);

  const send = async (id: string) => {
    setSendingId(id);
    try {
      const { data, error } = await supabase.functions.invoke('finance-reminder-send', { body: { reminder_id: id } });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error ?? 'Fehler beim Versand');
      toast({ title: 'Mahnung versendet', description: `An ${data.recipient}` });
      await load();
    } catch (e: any) {
      let msg = e?.message ?? 'Unbekannt';
      try { const body = await e?.context?.json?.(); if (body?.error) msg = body.error; } catch { /* keine Serverantwort lesbar */ }
      toast({ title: 'Versand fehlgeschlagen', description: msg, variant: 'destructive' });
    } finally { setSendingId(null); }
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    // .select() liefert die tatsächlich gelöschten Zeilen: ohne Löschrecht meldet die Datenbank keinen Fehler.
    const { data, error } = await supabase.from('finance_reminders' as any).delete().eq('id', delTarget.id).eq('status', 'Entwurf').select('id');
    setDeleting(false);
    if (error) { toast({ title: 'Löschen fehlgeschlagen', description: error.message, variant: 'destructive' }); return; }
    if (!data || data.length === 0) {
      toast({ title: 'Entwurf nicht gelöscht', description: 'Der Entwurf wurde nicht gelöscht: Sie haben dafür kein Löschrecht oder er wurde bereits versendet.', variant: 'destructive' });
      setDelTarget(null);
      await load();
      return;
    }
    toast({ title: 'Entwurf gelöscht' });
    setDelTarget(null);
    await load();
  };

  const overdueTotals = sumByCurrency(live ?? [], (x) => x.overdue, (x) => x.currency);
  const overdue = Object.values(overdueTotals).some((v) => v > 0.004);
  const overdueText = live ? formatCurrencyTotals(overdueTotals, { fallback: defaultCur }) : 'nicht ermittelbar';
  /** Entwurf passt nicht mehr zum aktuellen Stand: Versand gesperrt */
  const staleReason = (r: any): string | null =>
    live && r.status === 'Entwurf' ? draftStaleReason(r, overdueTotals[normCurrency(r.currency)]) : null;

  return (
    <div className="p-4 sm:p-6">
      <Link to="/finance/mahnwesen" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground mb-3"><ArrowLeft className="w-4 h-4 mr-1" />Zurück zur Übersicht</Link>
      <PageHeader
        icon={Mail}
        title={loading ? 'Lädt…' : (customer?.company_name || customer?.contact_name || 'Kunde')}
        subtitle={loading ? 'Lädt…' : `E-Mail: ${customer?.email ?? '–'} • Überfällig (Stand jetzt): ${overdueText} • Aktuelle Stufe: ${LEVEL_LABEL[account?.reminder_level ?? 0]}${account ? '' : ' • Kein Finanzkonto'}`}
        noBreadcrumbs
        meta={<div className="flex items-center gap-2"><RegionChip /><InfinityStatusBadge kind={loading ? 'progress' : overdue ? 'warning' : 'done'} label={loading ? 'Lädt' : overdue ? overdueText : 'Aktuell'} pulse={loading} /></div>}
      />

      {loading ? <DataCard><SkeletonTable rows={6} cols={4} /></DataCard> : (
      <DataCard className="overflow-hidden">
        <div className="px-4 py-3 border-b border-border font-semibold">Mahnungs-Historie</div>
        {reminders.length === 0 ? (
          <div className="p-10 text-center text-muted-foreground">Noch keine Mahnungen vorhanden.</div>
        ) : (
          <div className="divide-y divide-border">
            {reminders.map((r) => (
              <div key={r.id} className="p-4">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-3">
                    <Badge variant="outline">{LEVEL_LABEL[r.level]}</Badge>
                    <Badge className={r.status === 'Versendet' ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' : 'bg-amber-500/15 text-amber-500 border-amber-500/30'}>{r.status}</Badge>
                    <span className="text-sm text-muted-foreground">{new Date(r.created_at).toLocaleString('de-DE')}</span>
                    {r.sent_at && <span className="text-sm text-muted-foreground">• gesendet {new Date(r.sent_at).toLocaleString('de-DE')}</span>}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm">Betrag <strong>{fmt(r.amount, r.currency)}</strong> + Gebühr {fmt(r.fee, r.currency)} + Zinsen {fmt(r.interest, r.currency)} = <strong>{fmt(r.total, r.currency)}</strong></span>
                    {r.status === 'Entwurf' && (
                      <>
                        <Button size="sm" onClick={() => send(r.id)} disabled={sendingId === r.id || !customer.email || !!blockByReminder[r.id] || !!staleReason(r)} title={blockByReminder[r.id] ?? staleReason(r) ?? undefined} className="gold-gradient text-primary-foreground">
                          <Send className="w-3.5 h-3.5 mr-1" />{sendingId === r.id ? 'Senden…' : 'Versenden'}
                        </Button>
                        {isSuperAdmin && (
                          <Button size="sm" variant="ghost" title="Entwurf löschen" aria-label="Entwurf löschen" onClick={() => setDelTarget(r)}><Trash2 className="w-3.5 h-3.5" /></Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {r.status === 'Entwurf' && blockByReminder[r.id] && (
                  <p className="mt-2 text-xs text-orange-400" role="status">
                    Versand gesperrt: {blockByReminder[r.id]}. Bitte den Entwurf löschen und die Mahn-Engine neu starten – die abgegebene Rechnung wird dann übersprungen.
                  </p>
                )}
                {staleReason(r) && (
                  <p className="mt-2 text-xs text-orange-400" role="status">
                    Versand gesperrt: {staleReason(r)}. Bitte den Entwurf löschen und die Mahn-Engine neu starten.
                  </p>
                )}
                {itemsByReminder[r.id]?.length ? (
                  <table className="w-full mt-3 text-xs">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="text-left py-1">Rechnung</th><th className="text-left py-1">Fällig</th>
                        <th className="text-right py-1">Tage</th><th className="text-right py-1">Betrag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {itemsByReminder[r.id].map((it: any) => (
                        <tr key={it.id} className="border-t border-border/60">
                          <td className="py-1">{it.invoice_number ?? '–'}</td>
                          <td className="py-1">{it.due_date ? new Date(it.due_date).toLocaleDateString('de-DE') : '–'}</td>
                          <td className="py-1 text-right">{it.days_overdue}</td>
                          <td className="py-1 text-right tabular-nums">{fmt(it.amount, r.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </DataCard>
      )}

      <AlertDialog open={!!delTarget} onOpenChange={(v) => !v && !deleting && setDelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mahnentwurf löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              Der Entwurf „{LEVEL_LABEL[delTarget?.level ?? 0]}“ über {fmt(delTarget?.total, delTarget?.currency)} wird endgültig gelöscht. Es wird nichts an den Kunden versendet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmDelete(); }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? 'Löscht…' : 'Entwurf löschen'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
