import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { toast } from '@/hooks/use-toast';
import { CONTACT_TYPES, contactLabel, type ViewRow } from '@/lib/sales/offer-control-view';
import { db, useContacts, useEvents } from './data';
import { fmtDate, fmtHours, fmtMoney, offerEditPath, UrgencyBadge } from './shared';

const EVENT_LABEL: Record<string, string> = {
  monitoring_started: 'Überwachung gestartet', monitoring_ended: 'Überwachung beendet', monitoring_paused: 'Überwachung pausiert', monitoring_resumed: 'Überwachung fortgesetzt',
  reminder_1_sent: '1. Erinnerung versendet', reminder_2_sent: '2. Erinnerung versendet', reminder_3_sent: '3. Erinnerung versendet', escalated: 'An Super Admin eskaliert',
  contact_documented: 'Kontakt dokumentiert', contact_edited: 'Kontakt geändert', contact_deleted: 'Kontakt gelöscht', responsibility_changed: 'Verantwortung übertragen',
  responsibility_resolved: 'Zuständigkeit ermittelt', advisor_changed: 'Verkaufsberater geändert',
};

const toLocalInput = (iso?: string | null) => iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';

export function OfferDetailDialog({ row, onClose, canReassign, employees, currentUserId }: {
  row: ViewRow | null; onClose: () => void; canReassign: boolean; employees: { id: string; name: string; isActive: boolean }[]; currentUserId: string | null;
}) {
  const qc = useQueryClient();
  const contacts = useContacts(row?.offer_id ?? null);
  const events = useEvents(row?.offer_id ?? null);
  const [form, setForm] = useState({ contact_type: 'angerufen', result: '', note: '', callback_at: '', next_action: '' });
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [assignee, setAssignee] = useState('');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ofc'] });
  };
  const reset = () => { setForm({ contact_type: 'angerufen', result: '', note: '', callback_at: '', next_action: '' }); setEditing(null); };

  const save = async () => {
    if (!row || !currentUserId) return;
    setSaving(true);
    const payload = {
      contact_type: form.contact_type, result: form.result.trim() || null, note: form.note.trim() || null,
      callback_at: form.callback_at ? new Date(form.callback_at).toISOString() : null, next_action: form.next_action.trim() || null,
    };
    const res = editing
      ? await db.from('ofc_contacts').update(payload).eq('id', editing)
      : await db.from('ofc_contacts').insert({ ...payload, offer_id: row.offer_id, employee_id: currentUserId });
    setSaving(false);
    if (res.error) { toast({ title: 'Kontakt konnte nicht gespeichert werden', description: 'Bitte Berechtigung prüfen und erneut versuchen.', variant: 'destructive' }); return; }
    toast({ title: editing ? 'Kontakt geändert' : 'Kontakt dokumentiert' });
    reset(); refresh();
  };

  const reassign = async () => {
    if (!row || !assignee) return;
    const { error } = await db.rpc('ofc_reassign_offer', { _offer_id: row.offer_id, _employee_id: assignee });
    if (error) { toast({ title: 'Neuzuordnung fehlgeschlagen', description: error.message, variant: 'destructive' }); return; }
    toast({ title: 'Verantwortung übertragen' }); setAssignee(''); refresh();
  };

  return <Dialog open={!!row} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
    <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
      {row && <>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-3">{row.offer_number} · {row.customerName} <UrgencyBadge urgency={row.urgency} label={row.urgencyLabel} /></DialogTitle>
          <DialogDescription>{row.device || 'Gerät –'} · {fmtMoney(Number(row.offer_value), row.currency)} · offen seit {fmtHours(row.age)} · Stufe {row.stage || '–'}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2 text-sm">
          <Button asChild size="sm" variant="outline"><Link to={offerEditPath(row.offer_number)}>Angebot jetzt bearbeiten</Link></Button>
          {row.offer?.phone && <Button asChild size="sm" variant="outline"><a href={`tel:${row.offer.phone}`}>Anrufen: {row.offer.phone}</a></Button>}
        </div>

        <section className="space-y-3 rounded-lg border p-3">
          <h3 className="font-semibold">{editing ? 'Kontakt bearbeiten' : 'Kontakt dokumentieren'}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Kontaktart</Label>
              <NativeSelect value={form.contact_type} onChange={(v) => setForm({ ...form, contact_type: v })}>
                {CONTACT_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </NativeSelect></div>
            <div className="space-y-1"><Label htmlFor="ofc-result">Kontaktergebnis</Label><Input id="ofc-result" maxLength={300} value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="ofc-callback">Vereinbarter Rückruftermin</Label><Input id="ofc-callback" type="datetime-local" value={form.callback_at} onChange={(e) => setForm({ ...form, callback_at: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="ofc-next">Nächste geplante Aktion</Label><Input id="ofc-next" maxLength={500} value={form.next_action} onChange={(e) => setForm({ ...form, next_action: e.target.value })} /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="ofc-note">Gesprächsnotiz</Label><Textarea id="ofc-note" maxLength={5000} rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
          <p className="text-xs text-muted-foreground">Ein dokumentierter Kontakt oder Rückruftermin beendet die Erinnerungen nicht; sie enden erst, wenn das Angebot angenommen, umgewandelt, abgelehnt oder storniert ist.</p>
          <div className="flex gap-2"><Button onClick={() => void save()} disabled={saving || !currentUserId}>{editing ? 'Änderung speichern' : 'Kontakt speichern'}</Button>
            {editing && <Button variant="ghost" onClick={reset}>Abbrechen</Button>}</div>
        </section>

        {canReassign && <section className="space-y-2 rounded-lg border p-3">
          <h3 className="font-semibold">Verantwortung übertragen</h3>
          <div className="flex flex-wrap gap-2">
            <div className="min-w-[240px] flex-1"><NativeSelect value={assignee} onChange={setAssignee} placeholder="Mitarbeiter wählen">
              {employees.filter((e) => e.isActive).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </NativeSelect></div>
            <Button variant="outline" disabled={!assignee} onClick={() => void reassign()}>Übertragen</Button>
          </div>
          <p className="text-xs text-muted-foreground">Das Angebotsalter bleibt erhalten; künftige Erinnerungen gehen an den neuen Verantwortlichen.</p>
        </section>}

        <section className="space-y-2">
          <h3 className="font-semibold">Kontakthistorie</h3>
          {contacts.isLoading ? <p className="text-sm text-muted-foreground">Wird geladen…</p> : (contacts.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Noch kein Kontakt dokumentiert.</p> :
            <ol className="space-y-2">{(contacts.data ?? []).map((c) => <li key={c.id} className="rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{contactLabel(c.contact_type)}</strong>
                <span className="text-xs text-muted-foreground">{fmtDate(c.contacted_at)} · {c.employee_name ?? '–'}{c.edited_at ? ` · geändert ${fmtDate(c.edited_at)} (${(c.revisions ?? []).length}×)` : ''}</span>
              </div>
              {c.result && <div>Ergebnis: {c.result}</div>}
              {c.note && <div className="whitespace-pre-wrap text-muted-foreground">{c.note}</div>}
              {c.callback_at && <div>Rückruf: {fmtDate(c.callback_at)}</div>}
              {c.next_action && <div>Nächste Aktion: {c.next_action}</div>}
              {c.employee_id === currentUserId && <Button size="sm" variant="link" className="h-auto px-0" onClick={() => { setEditing(c.id); setForm({ contact_type: c.contact_type, result: c.result ?? '', note: c.note ?? '', callback_at: toLocalInput(c.callback_at), next_action: c.next_action ?? '' }); }}>Bearbeiten</Button>}
            </li>)}</ol>}
        </section>

        <section className="space-y-2">
          <h3 className="font-semibold">Erinnerungs- und Eskalationshistorie</h3>
          {(events.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Keine Einträge.</p> :
            <ul className="space-y-1 text-sm">{(events.data ?? []).map((e) => <li key={e.id} className="flex justify-between gap-3 border-b py-1">
              <span>{EVENT_LABEL[e.event_type] ?? e.event_type}{e.details?.reason ? ` (${e.details.reason})` : ''}</span><span className="text-muted-foreground">{fmtDate(e.created_at)}</span>
            </li>)}</ul>}
        </section>
      </>}
    </DialogContent>
  </Dialog>;
}
