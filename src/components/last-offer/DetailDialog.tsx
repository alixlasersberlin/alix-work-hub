import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { loCall, loadEvents } from '@/lib/last-offer/api';
import { CHANNEL_LABEL, fmtDate, fmtMoney, STATUS_META, type Channel } from '@/lib/last-offer/rules';
import { FOLLOWUP_LABEL, type LoMessage, type LoOffer } from '@/lib/last-offer/view';
import { ChannelChips } from './ChannelChips';
import { createContractDraft } from '@/lib/last-offer/contract';

export const EVENT_LABEL: Record<string, string> = {
  created: 'Sonderangebot angelegt', pdf_stored: 'PDF gespeichert', pdf_viewed: 'PDF intern angesehen', send_reserved: 'Versand vorbereitet', send_accepted: 'Vom Anbieter angenommen',
  send_failed: 'Versand fehlgeschlagen', send_unknown: 'Versand unklar', send_blocked: 'Versand gesperrt', provider_accepted: 'Anbieter: angenommen', provider_delivered: 'Anbieter: zugestellt',
  provider_opened: 'Öffnungssignal registriert (kein Lesenachweis)', provider_clicked: 'Anbieter: Link geklickt', provider_read: 'Anbieter: gelesen', provider_failed: 'Anbieter: Fehler', provider_delayed: 'Anbieter: verzögert',
  optout: 'Abmeldung für diesen Kanal', contract_draft_linked: 'Vertragsentwurf angelegt und verknüpft', contract_preview: 'Vertragsentwurf geprüft (Test, nichts angelegt)',
  followup_scheduled: 'Wiedervorlage geplant', followup_due: 'Wiedervorlage fällig', followup_cancelled: 'Wiedervorlage beendet', followup_done: 'Wiedervorlage erledigt', reply: 'Antwort zugeordnet',
  reply_candidate: 'Mögliche Antwort erkannt (bitte zuordnen)', link_opened: 'Kundenlink geöffnet', link_revoked: 'Kundenlink widerrufen', expired: 'Gültigkeit abgelaufen',
  closed_accepted: 'Abschluss: angenommen', closed_order: 'Abschluss: Auftrag', closed_declined: 'Abschluss: abgelehnt', closed_withdrawn: 'Abschluss: zurückgezogen',
};
const SOURCE: Record<string, string> = { admin: 'Super Admin', system: 'System', provider: 'Anbieter', customer: 'Kunde' };
const ts = (v: string) => new Date(v).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
const detailText = (d: any) => Object.entries(d ?? {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ');

export function DetailDialog({ lo, messages, channels, onClose, onChanged }: { lo: LoOffer | null; messages: LoMessage[]; channels: Partial<Record<Channel, LoMessage>>; onClose: () => void; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [revenue, setRevenue] = useState('');
  const [busy, setBusy] = useState(false);
  const events = useQuery({ queryKey: ['lo-events', lo?.id, lo?.status, messages.length], queryFn: () => loadEvents(lo!.id), enabled: Boolean(lo) });
  if (!lo) return null;
  const run = async (action: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try { await loCall(action, { id: lo.id, ...body }); toast.success(ok); setNote(''); onChanged(); events.refetch(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const openPdf = async () => {
    try { const r = await loCall('pdf_url', { id: lo.id }); window.open(r.url, '_blank', 'noopener'); } catch (e: any) { toast.error(e.message); }
  };
  const simulate = async (m: LoMessage, kind: string) => {
    try { const r = await loCall('simulate_event', { message_id: m.id, kind, event_key: crypto.randomUUID() }); toast.success(`Simuliert: ${kind} (${r.result})`); onChanged(); events.refetch(); } catch (e: any) { toast.error(e.message); }
  };
  const contract = async () => {
    setBusy(true);
    try {
      const r = await createContractDraft(lo.id);
      toast.success(r.mode === 'test' ? 'Test: Entwurf rechnerisch geprüft – es wurde kein Angebot angelegt.' : `${r.mode === 'exists' ? 'Entwurf besteht bereits' : 'Vertragsentwurf angelegt'}: ${r.offerNumber}${r.rateCheck ? ' – Monatsrate/Finanzierung vor Unterschrift neu berechnen' : ''}`);
      onChanged(); events.refetch();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const accept = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await loCall('close', { id: lo.id, outcome: 'accepted', ...body });
      toast.success('Als angenommen abgeschlossen.'); setNote(''); onChanged();
      // Angenommen: sofort den verknüpften Entwurf für den Vertragsabschluss vorbereiten (ohne Unterschrift, ohne Auftrag).
      try { const r = await createContractDraft(lo.id); toast.success(r.mode === 'test' ? 'Test: Entwurf rechnerisch geprüft – es wurde kein Angebot angelegt.' : `Vertragsentwurf ${r.offerNumber} angelegt${r.rateCheck ? ' – Monatsrate/Finanzierung vor Unterschrift neu berechnen' : ''}`); }
      catch (e: any) { toast.error(`Entwurf nicht angelegt: ${e.message}`); }
      onChanged(); events.refetch();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const open = !lo.closed_at && !lo.outcome;
  const money = (n: unknown) => fmtMoney(n, lo.currency);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {lo.lo_number}
            <span className="rounded-full px-2 py-0.5 text-xs font-medium text-white" style={{ background: STATUS_META[lo.status].color }}>{STATUS_META[lo.status].label}</span>
            {lo.is_test && <span className="rounded-full border border-border px-2 py-0.5 text-xs">TEST</span>}
          </DialogTitle>
          <DialogDescription>Zu Angebot {lo.original_offer_number} · {lo.customer_name} · gültig bis {fmtDate(lo.valid_until)}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div><div className="text-xs text-muted-foreground">Bisher brutto</div>{money(lo.old_gross)}</div>
          <div><div className="text-xs text-muted-foreground">Zusatzrabatt netto</div>{money(lo.extra_discount_net)}</div>
          <div><div className="text-xs text-muted-foreground">Neu brutto</div><span className="font-semibold">{money(lo.new_gross)}</span></div>
          <div><div className="text-xs text-muted-foreground">Ersparnis</div>{money(lo.savings_gross)}</div>
          <div className="col-span-2"><div className="text-xs text-muted-foreground">Grund</div>{lo.reason}</div>
          <div><div className="text-xs text-muted-foreground">Wiedervorlage</div>{FOLLOWUP_LABEL[lo.followup_state]}{lo.followup_due_at ? ` · ${ts(lo.followup_due_at)}` : ''}</div>
          <div><div className="text-xs text-muted-foreground">Kanäle</div><ChannelChips channels={channels} /></div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={openPdf} disabled={!lo.pdf_path}>PDF ansehen</Button>
          {open && !lo.link_revoked_at && <Button size="sm" variant="outline" disabled={busy} onClick={() => run('revoke_link', { note }, 'Kundenlink widerrufen.')}>Kundenlink widerrufen</Button>}
          {lo.followup_state === 'due' || lo.followup_state === 'scheduled' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run('followup_done', { note }, 'Wiedervorlage erledigt.')}>Wiedervorlage erledigt</Button> : null}
        </div>

        {lo.outcome === 'accepted' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
            <span>{lo.contract_offer_number ? <>Vertragsentwurf <span className="font-medium">{lo.contract_offer_number}</span> ist angelegt – Unterschrift und Auftrag laufen wie gewohnt über das Angebot. Das Original bleibt unverändert.</> : 'Zu diesem angenommenen Sonderangebot gibt es noch keinen Vertragsentwurf.'}</span>
            {lo.contract_offer_number ? <Button size="sm" variant="outline" asChild><a href={`/verkauf/angebot/neu?edit=${encodeURIComponent(lo.contract_offer_number)}`}>Entwurf öffnen</a></Button> : <Button size="sm" disabled={busy} onClick={contract}>{lo.is_test ? 'Entwurf prüfen (Test)' : 'Vertragsentwurf anlegen'}</Button>}
          </div>
        )}

        {open && (
          <div className="space-y-2 rounded-md border border-border p-3">
            <Textarea rows={2} placeholder="Notiz zum Vorgang (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Antwort zuordnen:</span>
              {(['email', 'whatsapp', 'sms', 'telefon'] as const).map((c) => <Button key={c} size="sm" variant="secondary" disabled={busy || Boolean(lo.replied_at)} onClick={() => run('reply_assign', { channel: c, note }, 'Antwort zugeordnet.')}>{c === 'telefon' ? 'Telefon' : CHANNEL_LABEL[c as Channel]}</Button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Abschluss:</span>
              <Input className="h-8 w-36" inputMode="decimal" placeholder="Umsatz brutto" value={revenue} onChange={(e) => setRevenue(e.target.value)} aria-label="Tatsächlicher Umsatz brutto" />
              <Button size="sm" disabled={busy} onClick={() => { const v = revenue.trim() ? Number(revenue.replace(/\./g, '').replace(',', '.')) : undefined; if (v !== undefined && !(v >= 0)) { toast.error('Umsatz ungültig'); return; } accept({ note, ...(v !== undefined ? { revenue_gross: v } : {}) }); }}>Angenommen</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run('close', { outcome: 'declined', note }, 'Als abgelehnt abgeschlossen.')}>Abgelehnt</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => run('close', { outcome: 'withdrawn', note }, 'Sonderangebot zurückgezogen.')}>Zurückziehen</Button>
            </div>
          </div>
        )}

        {lo.is_test && messages.some((m) => m.provider === 'test' && m.provider_message_id) && (
          <div className="space-y-1.5 rounded-md border border-dashed border-border p-3 text-xs">
            <p className="font-medium">Testbereich: Anbieter-Rückmeldung simulieren</p>
            {messages.filter((m) => m.provider === 'test' && m.provider_message_id).map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-1.5">
                <span className="w-20">{CHANNEL_LABEL[m.channel]}</span>
                {['delivered', 'opened', 'read', 'failed', 'reply', 'stop'].filter((k) => !(m.channel === 'sms' && (k === 'read' || k === 'opened'))).map((k) => <Button key={k} size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => simulate(m, k)}>{{ delivered: 'zugestellt', opened: 'geöffnet', read: 'gelesen', failed: 'Fehler', reply: 'Antwort', stop: 'STOP' }[k]}</Button>)}
              </div>
            ))}
          </div>
        )}

        <div className="min-w-0">
          <p className="mb-1 text-sm font-medium">Aktenvermerk (chronologisch, unveränderbar)</p>
          <ol className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-border p-2 text-xs">
            {(events.data ?? []).map((e) => (
              <li key={e.id} className="grid grid-cols-1 gap-x-2 border-b border-border/40 pb-1 last:border-0 sm:grid-cols-[auto_minmax(0,1fr)]">
                <span className="whitespace-nowrap text-muted-foreground">{ts(e.occurred_at)}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{EVENT_LABEL[e.kind] ?? e.kind}</span> <span className="text-muted-foreground">· {SOURCE[e.source] ?? e.source}{detailText(e.detail) ? ` · ${detailText(e.detail)}` : ''}</span></span>
              </li>
            ))}
            {events.isLoading && <li className="text-muted-foreground">Lädt …</li>}
            {events.isError && <li className="text-destructive">Aktenvermerk konnte nicht geladen werden.</li>}
          </ol>
        </div>
      </DialogContent>
    </Dialog>
  );
}
