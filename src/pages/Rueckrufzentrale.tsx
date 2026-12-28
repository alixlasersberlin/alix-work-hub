import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, BellOff, Clock, ExternalLink, FlaskConical, Phone, PhoneIncoming, RefreshCw, Search, Settings2, Trash2, UserCheck } from 'lucide-react';
import { PageHeader, PageLoading, PageError, PageEmpty, DataCard } from '@/components/PageShell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { voiceAdmin } from '@/lib/voice-connect/api';
import {
  conversationUrl, DEPARTMENTS, departmentsWithoutRecipients, filterCalls, filterCallbacks, formatBerlin, historyText, isOpen, priorityOf, sortCallbacks,
  STATUS_LABEL, VIEW_LABEL, VIEWS, type Callback, type CallbackConfig, type CallbackOverview, type CallbackStatus, type Priority, type View,
} from '@/lib/voice-connect/callbacks';

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const QUERY_KEY = ['voice-callbacks'];

function PriorityBadge({ priority }: { priority: Priority }) {
  if (priority === 'ueberfaellig') return <Badge variant="destructive">Überfällig</Badge>;
  if (priority === 'bald') return <Badge className="bg-primary text-primary-foreground">Bald fällig</Badge>;
  if (priority === 'normal') return <Badge variant="outline">In der Frist</Badge>;
  return <span className="text-muted-foreground">—</span>;
}
const StatusBadge = ({ status }: { status: CallbackStatus }) => (
  <Badge variant={status === 'new' ? 'default' : 'outline'} className={status === 'in_progress' ? 'border-primary text-primary' : ''}>{STATUS_LABEL[status]}</Badge>
);
const TestBadge = () => <Badge variant="outline" className="border-dashed gap-1"><FlaskConical className="w-3 h-3" /> Test</Badge>;

function StaffPicker({ label, staff, value, onChange, disabled, assignment = false }: { label: string; staff: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; disabled: boolean; assignment?: boolean }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{label}</legend>
      {staff.length === 0 && <p className="text-xs text-muted-foreground">Keine berechtigten Mitarbeiter vorhanden.</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {staff.map((s) => (
          <label key={s.id} className="flex items-center gap-2 text-sm">
            <Checkbox checked={value.includes(s.id)} disabled={disabled}
              onCheckedChange={(on) => onChange(on ? [...value, s.id] : value.filter((id) => id !== s.id))} />
            {s.name}
          </label>
        ))}
      </div>
      {value.length === 0 && <p className="text-xs text-muted-foreground">{assignment ? 'Keine Mitarbeiter zugewiesen – Zugriff bleibt Admin und Super Admin vorbehalten.' : 'Niemand hinterlegt – für diesen Bereich geht keine Benachrichtigung raus.'}</p>}
    </fieldset>
  );
}

function RulesDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: CallbackOverview }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<CallbackConfig>(data.config);
  useEffect(() => { if (open) setForm(data.config); }, [open, data.config]);
  const locked = !data.can_configure;
  const save = useMutation({
    mutationFn: () => voiceAdmin({ action: 'callback_config_save', config: { ...form, deadline_hours: Number(form.deadline_hours) } }),
    onSuccess: () => { toast.success('Regeln gespeichert'); qc.invalidateQueries({ queryKey: QUERY_KEY }); onOpenChange(false); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Regeln &amp; Empfänger</DialogTitle>
          <DialogDescription>
            Auswählbar sind alle aktiven internen Mitarbeiter von ALIX LASERS Deutschland. Die Abteilungszuordnung erteilt nur Zugriff auf Rückrufe dieser Abteilung, keine weiteren CRM-Rechte. Benachrichtigt wird ausschließlich intern – keine E-Mail, keine SMS.
            {locked && ' Nur Super Admin darf diese Regeln ändern.'}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Abteilungen mit Mitarbeitern belegen</h3>
            <p className="text-xs text-muted-foreground">Zugewiesene Mitarbeiter dürfen Rückrufe ihrer Abteilungen ansehen, übernehmen und bearbeiten. Admin und Super Admin behalten Zugriff auf alle Abteilungen. Die Zuordnung allein versendet keine Nachrichten.</p>
            {Object.entries(DEPARTMENTS).map(([key, label]) => (
              <StaffPicker key={key} label={`Zugriff · ${label}`} assignment staff={data.staff} disabled={locked} value={form.department_members?.[key] ?? []}
                onChange={(v) => setForm({ ...form, department_members: { ...form.department_members, [key]: v } })} />
            ))}
          </section>
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="rz-notify">Bei neuem echtem Rückrufwunsch die Abteilung benachrichtigen</Label>
              <Switch id="rz-notify" checked={form.notify_enabled} disabled={locked} onCheckedChange={(v) => setForm({ ...form, notify_enabled: v })} />
            </div>
            {Object.entries(DEPARTMENTS).map(([key, label]) => (
              <StaffPicker key={key} label={label} staff={data.staff} disabled={locked} value={form.recipients?.[key] ?? []}
                onChange={(v) => setForm({ ...form, recipients: { ...form.recipients, [key]: v } })} />
            ))}
          </section>
          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">Frist</h3>
            {!data.config_confirmed && <p className="text-xs text-muted-foreground">Vorschlag: 2 Geschäftsstunden, Montag bis Freitag 10–17 Uhr (Europe/Berlin). Gilt erst nach dem Speichern als bestätigt. Feiertage werden nicht berücksichtigt.</p>}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1"><Label htmlFor="rz-hours">Stunden</Label><Input id="rz-hours" type="number" min={0.5} max={72} step={0.5} disabled={locked} value={form.deadline_hours} onChange={(e) => setForm({ ...form, deadline_hours: Number(e.target.value) })} /></div>
              <div className="space-y-1"><Label htmlFor="rz-start">Geschäftsbeginn</Label><Input id="rz-start" type="time" disabled={locked} value={form.business_start} onChange={(e) => setForm({ ...form, business_start: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="rz-end">Geschäftsende</Label><Input id="rz-end" type="time" disabled={locked} value={form.business_end} onChange={(e) => setForm({ ...form, business_end: e.target.value })} /></div>
            </div>
            <div className="flex flex-wrap gap-3">
              {WEEKDAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1.5 text-sm">
                  <Checkbox checked={form.business_days.includes(i + 1)} disabled={locked}
                    onCheckedChange={(on) => setForm({ ...form, business_days: on ? [...form.business_days, i + 1].sort() : form.business_days.filter((x) => x !== i + 1) })} />
                  {d}
                </label>
              ))}
            </div>
          </section>
          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="rz-esc">Überfällige Rückrufe eskalieren</Label>
              <Switch id="rz-esc" checked={form.escalation_enabled} disabled={locked} onCheckedChange={(v) => setForm({ ...form, escalation_enabled: v })} />
            </div>
            <p className="text-xs text-muted-foreground">Eskaliert wird nur, was nach dem Einschalten eingeht. Der automatische Prüflauf ist noch nicht eingeplant; bis dahin zeigt die Liste Überfälliges an, ohne jemanden zu benachrichtigen.</p>
            <StaffPicker label="Empfänger der Eskalation" staff={data.staff} disabled={locked} value={form.escalation_recipients}
              onChange={(v) => setForm({ ...form, escalation_recipients: v })} />
          </section>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Schließen</Button>
            {!locked && <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Speichert…' : 'Speichern'}</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Detail({ c, data, onClose, onDelete }: { c: Callback; data: CallbackOverview; onClose: () => void; onDelete: () => void }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: QUERY_KEY });
  const [note, setNote] = useState(c.internal_note ?? '');
  const [suggestions, setSuggestions] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => { setNote(c.internal_note ?? ''); setSuggestions(null); }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const staff = useMemo(() => new Map(data.staff.map((s) => [s.id, s.name])), [data.staff]);
  const update = useMutation({
    mutationFn: (change: { status?: CallbackStatus; internal_note?: string; take_over?: boolean }) =>
      voiceAdmin({ action: 'callback_update', id: c.id, expected_updated_at: c.updated_at, ...change }),
    onSuccess: () => { toast.success('Gespeichert'); refresh(); },
    onError: (e: Error) => { toast.error(e.message); refresh(); },
  });
  const suggest = useMutation({
    mutationFn: () => voiceAdmin<{ suggestions: { id: string; name: string }[] }>({ action: 'callback_customer_suggest', id: c.id }),
    onSuccess: (r) => setSuggestions(r.suggestions), onError: (e: Error) => toast.error(e.message),
  });
  const link = useMutation({
    mutationFn: (customer_id: string | null) => voiceAdmin({ action: 'callback_link_customer', id: c.id, customer_id }),
    onSuccess: () => { toast.success('Kundenzuordnung gespeichert'); setSuggestions(null); refresh(); },
    onError: (e: Error) => { toast.error(e.message); refresh(); },
  });
  const url = conversationUrl(c);
  const history = [...(c.history ?? [])].reverse();
  const row = (label: string, value: React.ReactNode) => (<div className="grid grid-cols-[8rem_1fr] gap-2 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>);

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto space-y-6">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 flex-wrap">Rückruf {c.caller_name ?? 'ohne Namen'} {c.is_test && <TestBadge />}</SheetTitle>
          <SheetDescription>Eingegangen über den Sprachagenten. Die Rufnummer ist kein Identitätsnachweis.</SheetDescription>
        </SheetHeader>

        <dl className="space-y-2">
          {row('Name', c.caller_name ?? '—')}
          {row('Rufnummer', <a className="font-mono text-primary hover:underline inline-flex items-center gap-1.5" href={`tel:${c.phone_e164}`}><Phone className="w-3.5 h-3.5" />{c.phone_e164}</a>)}
          {row('Abteilung', DEPARTMENTS[c.department] ?? c.department)}
          {row('Anliegen', <span className="whitespace-pre-wrap">{c.concern ?? '—'}</span>)}
          {row('Eingang', `${formatBerlin(c.created_at)} Uhr`)}
          {row('Fällig', isOpen(c) ? <span className="inline-flex items-center gap-2 flex-wrap">{formatBerlin(c.due_at)} Uhr <PriorityBadge priority={priorityOf(c, Date.now())} /></span> : `abgeschlossen ${formatBerlin(c.handled_at)} Uhr`)}
          {row('Bearbeiter', c.handler_name ?? 'noch niemand')}
          {row('Benachrichtigt', c.notified_at ? `${formatBerlin(c.notified_at)} Uhr` : 'nein')}
          {row('Gespräch', url
            ? <a className="text-primary hover:underline inline-flex items-center gap-1.5" href={url} target="_blank" rel="noopener noreferrer">Bei ElevenLabs öffnen <ExternalLink className="w-3.5 h-3.5" /></a>
            : <span className="text-muted-foreground">kein Gespräch (Testeintrag)</span>)}
        </dl>
        {url && <p className="text-xs text-muted-foreground -mt-4">Der Link öffnet sich nur mit eigener ElevenLabs-Anmeldung.</p>}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Bearbeitung</h3>
          <div className="flex flex-wrap items-center gap-2">
            {c.handled_by !== data.me && (
              <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ take_over: true })}><UserCheck className="w-4 h-4 mr-2" /> Übernehmen</Button>
            )}
            <Select value={c.status} onValueChange={(v) => update.mutate({ status: v as CallbackStatus })} disabled={update.isPending}>
              <SelectTrigger className="w-44" aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(STATUS_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="rz-note">Interne Notiz</Label>
            <Textarea id="rz-note" value={note} maxLength={1000} rows={3} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" variant="outline" disabled={update.isPending || note.trim() === (c.internal_note ?? '')} onClick={() => update.mutate({ internal_note: note })}>Notiz speichern</Button>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Kundenzuordnung</h3>
          {c.is_test ? <p className="text-sm text-muted-foreground">Testeinträge werden keinem Kunden zugeordnet.</p> : (
            <>
              {c.customer_id ? (
                <div className="flex items-center gap-2 flex-wrap text-sm">
                  {c.customer_name ? <Link className="text-primary hover:underline" to={`/kunden/${c.customer_id}`}>{c.customer_name}</Link> : <span className="text-muted-foreground">Zugeordnet – der Kunde ist für Ihre Anmeldung nicht einsehbar.</span>}
                  <Badge variant="outline">manuell bestätigt</Badge>
                  <Button size="sm" variant="ghost" disabled={link.isPending} onClick={() => link.mutate(null)}>Zuordnung lösen</Button>
                </div>
              ) : <p className="text-sm text-muted-foreground">Noch keinem Kunden zugeordnet.</p>}
              <Button size="sm" variant="outline" disabled={suggest.isPending} onClick={() => suggest.mutate()}><Search className="w-4 h-4 mr-2" /> {suggest.isPending ? 'Sucht…' : 'Vorschläge zur Rufnummer suchen'}</Button>
              {suggestions && (suggestions.length === 0
                ? <p className="text-sm text-muted-foreground">Kein für Sie einsehbarer Kunde mit dieser Rufnummer.</p>
                : <ul className="space-y-1.5">{suggestions.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 text-sm rounded-md border border-border px-3 py-2">
                      <Link className="text-primary hover:underline min-w-0 truncate" to={`/kunden/${s.id}`} target="_blank">{s.name}</Link>
                      <Button size="sm" disabled={link.isPending || s.id === c.customer_id}
                        onClick={() => { if (window.confirm(`Rückruf dem Kunden „${s.name}“ zuordnen? Die gleiche Rufnummer beweist nicht, dass es dieselbe Person ist.`)) link.mutate(s.id); }}>Zuordnen</Button>
                    </li>))}</ul>)}
              <p className="text-xs text-muted-foreground">Ein Treffer über die Rufnummer ist nur ein Vorschlag. An den Sprachagenten werden keine Kundendaten übermittelt.</p>
            </>
          )}
        </section>

        {data.can_delete && <Button variant="destructive" size="sm" onClick={onDelete}><Trash2 className="w-4 h-4 mr-2" /> Anruf löschen</Button>}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Verlauf</h3>
          <ol className="space-y-1.5 text-sm">
            {history.map((h, i) => (<li key={i} className="flex justify-between gap-3"><span>{historyText(h, staff)} · {h.by_name}</span><span className="text-muted-foreground whitespace-nowrap">{formatBerlin(h.at)}</span></li>))}
            <li className="flex justify-between gap-3"><span>Rückrufwunsch eingegangen</span><span className="text-muted-foreground whitespace-nowrap">{formatBerlin(c.created_at)}</span></li>
          </ol>
        </section>
      </SheetContent>
    </Sheet>
  );
}

export default function Rueckrufzentrale() {
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string | null) => setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });
  const callsView = params.get('status') === 'anrufe';
  const view = (VIEWS.includes(params.get('status') as View) ? params.get('status') : 'offen') as View;
  const department = params.get('abteilung') && DEPARTMENTS[params.get('abteilung')!] ? params.get('abteilung')! : 'alle';
  const q = params.get('q') ?? '';
  const showTests = params.get('tests') === '1';
  const selectedId = params.get('id');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Callback | null>(null);
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (c: Callback) => voiceAdmin({ action: 'callback_delete', id: c.id, expected_updated_at: c.updated_at, confirmed: true }),
    retry: false,
    onSuccess: (_, c) => {
      qc.setQueryData<CallbackOverview>(QUERY_KEY, (old) => old ? { ...old, callbacks: old.callbacks.filter((r) => r.id !== c.id) } : old);
      setDeleteTarget(null);
      if (selectedId === c.id) set('id', null);
      qc.invalidateQueries({ queryKey: QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['customer-voice-calls'] });
      qc.invalidateQueries({ queryKey: ['voice-connect'] });
      toast.success('Anruf gelöscht');
    },
    onError: (e: Error) => { toast.error(e.message); qc.invalidateQueries({ queryKey: QUERY_KEY }); },
  });

  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => voiceAdmin<CallbackOverview>({ action: 'callbacks_list' }), retry: false, refetchInterval: (query) => query.state.error ? false : 30_000, refetchOnWindowFocus: true });

  if (query.isLoading) return <PageLoading />;
  if (query.isError || !query.data) return <PageError message={(query.error as Error)?.message ?? 'Daten konnten nicht geladen werden.'} onRetry={() => query.refetch()} />;

  const data = query.data;
  const now = Date.now();
  const scope = { department, q, showTests };
  const rows = sortCallbacks(filterCallbacks(data.callbacks, { view, ...scope }));
  const count = (v: View) => filterCallbacks(data.callbacks, { view: v, ...scope }).length;
  const calls = filterCalls(data.calls ?? [], scope);
  const real = data.callbacks.filter((c) => !c.is_test);
  const overdue = real.filter((c) => c.overdue).length;
  const tests = data.callbacks.length - real.length;
  const selected = selectedId ? data.callbacks.find((c) => c.id === selectedId) ?? null : null;
  const uncovered = departmentsWithoutRecipients(data.config).filter((d) => !data.departments || data.departments.includes(d));

  return (
    <div className="space-y-6">
      <PageHeader icon={PhoneIncoming} title="Rückrufzentrale"
        subtitle="Rückrufwünsche aus ALIX Voice Connect · ALIX LASERS Deutschland"
        actions={<>
          <span className="text-xs text-muted-foreground hidden sm:inline">Stand {formatBerlin(data.loaded_at)} · aktualisiert sich alle 30 Sekunden</span>
          <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className={`w-4 h-4 mr-2 ${query.isFetching ? 'animate-spin' : ''}`} /> Aktualisieren</Button>
          {data.can_configure && <Button variant="outline" size="sm" onClick={() => setRulesOpen(true)}><Settings2 className="w-4 h-4 mr-2" /> Regeln &amp; Empfänger</Button>}
        </>} />

      {data.departments && <p className="text-sm text-muted-foreground">Ihr Zugriff: {data.departments.map((d) => DEPARTMENTS[d]).join(', ')}. Sie sehen ausschließlich Rückrufe dieser Abteilungen.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <DataCard><p className="text-xs text-muted-foreground">Neu</p><p className="text-2xl font-display font-bold">{real.filter((c) => c.status === 'new').length}</p></DataCard>
        <DataCard><p className="text-xs text-muted-foreground">In Bearbeitung</p><p className="text-2xl font-display font-bold">{real.filter((c) => c.status === 'in_progress').length}</p></DataCard>
        <DataCard><p className="text-xs text-muted-foreground flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Überfällig</p><p className={`text-2xl font-display font-bold ${overdue ? 'text-destructive' : ''}`}>{overdue}</p></DataCard>
      </div>

      {(!data.config.notify_enabled || uncovered.length > 0) && (
        <Alert>
          <BellOff className="h-4 w-4" />
          <AlertTitle>{data.config.notify_enabled ? 'Nicht jede Abteilung hat Empfänger' : 'Automatische Benachrichtigung ist aus'}</AlertTitle>
          <AlertDescription>
            {data.config.notify_enabled
              ? `Für ${uncovered.map((d) => DEPARTMENTS[d]).join(', ')} ist niemand hinterlegt. Neue Rückrufwünsche dieser Abteilungen erscheinen nur hier in der Liste.`
              : 'Es gibt keine eindeutige Zuordnung von Mitarbeitern zu den Abteilungen des Sprachagenten. Neue Rückrufwünsche erscheinen deshalb nur hier in der Liste, bis unter „Regeln & Empfänger“ Empfänger hinterlegt und die Benachrichtigung eingeschaltet ist.'}
          </AlertDescription>
        </Alert>
      )}
      {!data.config_confirmed && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Frist noch nicht bestätigt</AlertTitle>
          <AlertDescription>„Überfällig“ rechnet mit dem Vorschlag von 2 Geschäftsstunden (Mo–Fr 10–17 Uhr). Eine Eskalation findet nicht statt.</AlertDescription>
        </Alert>
      )}

      <DataCard>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <Tabs value={callsView ? 'anrufe' : view} onValueChange={(v) => set('status', v === 'offen' ? null : v)}>
            <TabsList className="flex flex-wrap h-auto">
              {VIEWS.map((v) => <TabsTrigger key={v} value={v}>{VIEW_LABEL[v]} ({count(v)})</TabsTrigger>)}
              {data.calls && (!data.departments || data.departments.includes('allgemein')) && <TabsTrigger value="anrufe">Anrufe ohne Rückrufwunsch ({calls.length})</TabsTrigger>}
            </TabsList>
          </Tabs>
          <Select value={department} onValueChange={(v) => set('abteilung', v === 'alle' ? null : v)}>
            <SelectTrigger className="w-44" aria-label="Abteilung"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="alle">Alle zugänglichen Abteilungen</SelectItem>
              {Object.entries(DEPARTMENTS).filter(([k]) => !data.departments || data.departments.includes(k)).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Name, Rufnummer, Anliegen, Notiz…" aria-label="Suche" value={q} onChange={(e) => set('q', e.target.value || null)} />
          </div>
          <label className="flex items-center gap-2 text-sm whitespace-nowrap">
            <Switch checked={showTests} onCheckedChange={(v) => set('tests', v ? '1' : null)} aria-label="Testeinträge anzeigen" />
            Testeinträge anzeigen{tests ? ` (${tests})` : ''}
          </label>
        </div>

        {callsView ? (calls.length === 0 ? <PageEmpty icon={PhoneIncoming} message="Keine Anrufe ohne Rückrufwunsch." /> : (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Eingang</TableHead><TableHead>Rufnummer</TableHead><TableHead>Anrufer</TableHead><TableHead>Dauer</TableHead><TableHead>Gespräch</TableHead></TableRow></TableHeader>
              <TableBody>
                {calls.map((c) => {
                  const url = conversationUrl(c);
                  return (
                    <TableRow key={c.id} className={c.is_test ? 'opacity-70' : undefined}>
                      <TableCell className="whitespace-nowrap">{formatBerlin(c.created_at)}{c.is_test && <span className="ml-2"><TestBadge /></span>}</TableCell>
                      <TableCell className="whitespace-nowrap">{c.phone_e164
                        ? <a className="font-mono text-primary hover:underline" href={`tel:${c.phone_e164}`}>{c.phone_e164}</a>
                        : <span className="text-muted-foreground">nicht gespeichert</span>}</TableCell>
                      <TableCell>
                        {c.customer_id && c.customer_name
                          ? <><Link className="text-primary hover:underline" to={`/kunden/${c.customer_id}`}>{c.customer_name}</Link><div className="text-xs text-muted-foreground">Vorschlag über die Rufnummer – kein Identitätsnachweis</div></>
                          : c.known ? <span className="text-muted-foreground">Bekannte Rufnummer – Kunde für Ihre Anmeldung nicht einsehbar</span>
                          : <span className="text-muted-foreground">Unbekannter Anrufer</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{c.duration_seconds != null ? `${Math.floor(c.duration_seconds / 60)}:${String(c.duration_seconds % 60).padStart(2, '0')} min` : '—'}</TableCell>
                      <TableCell>{url ? <a className="text-primary hover:underline inline-flex items-center gap-1.5" href={url} target="_blank" rel="noopener noreferrer">Bei ElevenLabs öffnen <ExternalLink className="w-3.5 h-3.5" /></a> : <span className="text-muted-foreground">—</span>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground mt-3">Diese Anrufer haben keinen Rückruf gewünscht oder vorher aufgelegt. Dafür gibt es keine Frist und keine Benachrichtigung. Die Rufnummer wird seit dem 28.12.2026 gespeichert; bei älteren Anrufen und unterdrückter Nummer fehlt sie. Sie ist kein Identitätsnachweis.</p>
          </>
        )) : rows.length === 0 ? <PageEmpty icon={PhoneIncoming} message="Keine Rückrufwünsche für diese Auswahl." /> : (
          <Table>
            <TableHeader><TableRow>
              <TableHead>Eingang</TableHead><TableHead>Frist</TableHead><TableHead>Name</TableHead><TableHead>Rufnummer</TableHead>
              <TableHead>Abteilung</TableHead><TableHead>Anliegen</TableHead><TableHead>Bearbeiter</TableHead><TableHead>Status</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id} className={c.is_test ? 'opacity-70' : undefined}>
                  <TableCell className="whitespace-nowrap">{formatBerlin(c.created_at)}{c.is_test && <span className="ml-2"><TestBadge /></span>}</TableCell>
                  <TableCell className="whitespace-nowrap"><PriorityBadge priority={priorityOf(c, now)} />{isOpen(c) && <div className="text-xs text-muted-foreground mt-0.5">bis {formatBerlin(c.due_at)}</div>}</TableCell>
                  <TableCell>{c.caller_name ?? '—'}{c.customer_name && <div className="text-xs text-muted-foreground">{c.customer_name}</div>}</TableCell>
                  <TableCell className="whitespace-nowrap"><a className="font-mono text-primary hover:underline" href={`tel:${c.phone_e164}`}>{c.phone_e164}</a></TableCell>
                  <TableCell>{DEPARTMENTS[c.department] ?? c.department}</TableCell>
                  <TableCell className="max-w-xs"><span className="line-clamp-2">{c.concern ?? '—'}</span></TableCell>
                  <TableCell>{c.handler_name ?? <span className="text-muted-foreground">offen</span>}</TableCell>
                  <TableCell><StatusBadge status={c.status} /></TableCell>
                  <TableCell><div className="flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => set('id', c.id)} aria-label={`Rückruf ${c.caller_name ?? c.phone_e164} öffnen`}>Öffnen</Button>
                    {data.can_delete && <Button size="icon" variant="ghost" className="text-destructive" onClick={() => setDeleteTarget(c)} aria-label={`Anruf ${c.caller_name ?? c.phone_e164} löschen`}><Trash2 className="w-4 h-4" /></Button>}
                  </div></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="text-xs text-muted-foreground mt-3">Alle Zeiten in Europe/Berlin. Rückrufwünsche lösen keine E-Mail, SMS oder WhatsApp aus; unbekannte Anrufer werden nicht als Kunden angelegt.</p>
      </DataCard>

      {selected && <Detail c={selected} data={data} onClose={() => set('id', null)} onDelete={() => setDeleteTarget(selected)} />}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !remove.isPending) setDeleteTarget(null); }}>
        <DialogContent onEscapeKeyDown={(e) => { if (remove.isPending) e.preventDefault(); }} onInteractOutside={(e) => { if (remove.isPending) e.preventDefault(); }}>
          <DialogHeader><DialogTitle>Anruf endgültig löschen?</DialogTitle>
            <DialogDescription>Dieser Rückrufwunsch wird aus AlixWork und der verknüpften Kundenansicht entfernt. Das kann nicht rückgängig gemacht werden. Das Gespräch bei ElevenLabs und bereits versendete interne Hinweise bleiben unverändert.</DialogDescription>
          </DialogHeader>
          {deleteTarget && <p className="text-sm">{deleteTarget.caller_name ?? 'Ohne Namen'} · {formatBerlin(deleteTarget.created_at)} · {DEPARTMENTS[deleteTarget.department]}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={remove.isPending} onClick={() => setDeleteTarget(null)}>Abbrechen</Button>
            <Button variant="destructive" disabled={remove.isPending || !data.can_delete} onClick={() => { if (deleteTarget) remove.mutate(deleteTarget); }}>{remove.isPending ? 'Löscht…' : 'Endgültig löschen'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} data={data} />
    </div>
  );
}
