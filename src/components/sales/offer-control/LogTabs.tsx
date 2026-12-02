import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { NativeSelect } from '@/components/ui/native-select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { contactLabel } from '@/lib/sales/offer-control-view';
import { fetchSendHtml, useRecentContacts, useSendLog } from './data';
import { fmtDate, offerEditPath } from './shared';

const KIND: Record<string, string> = { reminder_1: '1. Erinnerung', reminder_2: '2. Erinnerung', reminder_3: '3. Erinnerung', escalation: 'Eskalation', daily_report: 'Tagesbericht', unassigned_report: 'Ohne Zuordnung', callback: 'Rückruf', test: 'Test-E-Mail' };
const STATUS: Record<string, string> = { preview: 'Vorschau (Testmodus)', queued: 'Wartet', sending: 'Wird versendet', sent: 'Versendet', failed: 'Fehlgeschlagen', cancelled: 'Storniert', skipped: 'Übersprungen' };
const STATUS_CLASS: Record<string, string> = { sent: 'text-emerald-400 border-emerald-500/40', failed: 'text-red-400 border-red-500/40', preview: 'text-sky-300 border-sky-500/40', cancelled: 'text-muted-foreground' };

export function SendLogTab() {
  const [status, setStatus] = useState('');
  const log = useSendLog(status || null);
  const [view, setView] = useState<{ subject: string; html: string } | null>(null);
  const open = async (r: any) => setView({ subject: r.subject ?? '', html: await fetchSendHtml(r.id) });
  return <div className="space-y-3">
    <div className="w-64"><NativeSelect value={status} onChange={setStatus} placeholder="Alle Versandstatus">
      {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </NativeSelect></div>
    <div className="overflow-x-auto rounded-lg border"><Table>
      <TableHeader><TableRow><TableHead>Zeitpunkt</TableHead><TableHead>Art</TableHead><TableHead>Empfänger</TableHead><TableHead>Betreff</TableHead><TableHead>Status</TableHead><TableHead>Versuche</TableHead><TableHead className="sr-only">Ansicht</TableHead></TableRow></TableHeader>
      <TableBody>
        {log.isLoading ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Wird geladen…</TableCell></TableRow>
          : (log.data ?? []).length === 0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Noch keine Einträge.</TableCell></TableRow>
          : (log.data ?? []).map((r) => <TableRow key={r.id}>
            <TableCell className="whitespace-nowrap">{fmtDate(r.sent_at ?? r.created_at)}</TableCell>
            <TableCell className="whitespace-nowrap">{KIND[r.kind] ?? r.kind}</TableCell>
            <TableCell>{r.recipient_email ?? '–'}</TableCell>
            <TableCell className="max-w-[360px] truncate" title={r.subject}>{r.subject}</TableCell>
            <TableCell><Badge variant="outline" className={STATUS_CLASS[r.status]}>{STATUS[r.status] ?? r.status}</Badge>{r.reason && r.status !== 'preview' && <div className="text-xs text-muted-foreground">{r.reason}</div>}</TableCell>
            <TableCell className="tabular-nums">{r.attempts}</TableCell>
            <TableCell><Button size="sm" variant="outline" onClick={() => void open(r)}>Ansehen</Button></TableCell>
          </TableRow>)}
      </TableBody>
    </Table></div>
    <MailPreviewDialog value={view} onClose={() => setView(null)} />
  </div>;
}

export function MailPreviewDialog({ value, onClose }: { value: { subject: string; html: string } | null; onClose: () => void }) {
  return <Dialog open={!!value} onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent className="max-h-[92vh] max-w-4xl">
      <DialogHeader><DialogTitle className="pr-6 text-base">{value?.subject}</DialogTitle></DialogHeader>
      {value && <iframe title="E-Mail-Vorschau" sandbox="" srcDoc={value.html} className="h-[70vh] w-full rounded border bg-white" />}
    </DialogContent>
  </Dialog>;
}

export function ContactsTab() {
  const q = useRecentContacts();
  return <div className="overflow-x-auto rounded-lg border"><Table>
    <TableHeader><TableRow><TableHead>Zeitpunkt</TableHead><TableHead>Angebot</TableHead><TableHead>Mitarbeiter</TableHead><TableHead>Kontaktart</TableHead><TableHead>Ergebnis / Notiz</TableHead><TableHead>Rückruf</TableHead><TableHead>Nächste Aktion</TableHead></TableRow></TableHeader>
    <TableBody>
      {q.isLoading ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Wird geladen…</TableCell></TableRow>
        : (q.data ?? []).length === 0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Noch keine Kontakte dokumentiert.</TableCell></TableRow>
        : (q.data ?? []).map((c) => <TableRow key={c.id}>
          <TableCell className="whitespace-nowrap">{fmtDate(c.contacted_at)}{c.edited_at && <div className="text-xs text-muted-foreground">geändert</div>}</TableCell>
          <TableCell className="whitespace-nowrap">{c.state?.offer_number ? <Link className="hover:underline" to={offerEditPath(c.state.offer_number)}>{c.state.offer_number}</Link> : '–'}</TableCell>
          <TableCell>{c.employee_name ?? '–'}</TableCell><TableCell>{contactLabel(c.contact_type)}</TableCell>
          <TableCell className="max-w-[320px]"><div>{c.result}</div><div className="truncate text-muted-foreground" title={c.note ?? ''}>{c.note}</div></TableCell>
          <TableCell className="whitespace-nowrap">{fmtDate(c.callback_at)}</TableCell><TableCell>{c.next_action ?? '–'}</TableCell>
        </TableRow>)}
    </TableBody>
  </Table></div>;
}
