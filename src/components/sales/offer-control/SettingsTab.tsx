import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from '@/hooks/use-toast';
import { normalizeAdvisorName } from '@/lib/sales/offer-control';
import { db, invokeScheduler, useAliases, useOfcSettings, type OfcSettings } from './data';
import { MailPreviewDialog } from './LogTabs';
import { fmtTotals } from './shared';

type Confirm = { title: string; text: string; run: () => Promise<void> } | null;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-3 rounded-lg border bg-card p-4"><h3 className="font-semibold">{title}</h3>{children}</section>;
}
function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 text-sm"><span>{label}</span><Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} /></label>;
}

export function SettingsTab({ canEdit, employees }: { canEdit: boolean; employees: { id: string; name: string; isActive: boolean }[] }) {
  const qc = useQueryClient();
  const settings = useOfcSettings(true);
  const aliases = useAliases(true);
  const inventory = useQuery({ queryKey: ['ofc', 'inventory'], queryFn: () => invokeScheduler<any>({ action: 'inventory' }) });
  const preview = useQuery({ queryKey: ['ofc', 'preview'], queryFn: () => invokeScheduler<any>({ action: 'preview' }) });
  const superAdmins = useQuery({
    queryKey: ['ofc', 'super-admins'],
    queryFn: async () => {
      const { data } = await db.from('user_roles').select('user_id, roles:role_id(name)');
      return new Set<string>((data ?? []).filter((r: any) => r.roles?.name === 'Super Admin').map((r: any) => r.user_id));
    },
  });
  const [params, setParams] = useSearchParams();
  const previewEmployee = params.get('pv') ?? '';
  const setPreviewEmployee = (v: string) => { const n = new URLSearchParams(params); if (v) n.set('pv', v); else n.delete('pv'); setParams(n, { replace: true }); };
  const real = useQuery({
    queryKey: ['ofc', 'real-preview', previewEmployee],
    queryFn: () => invokeScheduler<any>({ action: 'real_preview', ...(previewEmployee ? { employeeId: previewEmployee } : {}) }),
  });
  const [draft, setDraft] = useState<OfcSettings | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null);
  const [batch, setBatch] = useState({ limit: '25', employee: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (settings.data) setDraft(settings.data); }, [settings.data]);
  const active = useMemo(() => employees.filter((e) => e.isActive), [employees]);
  const mappedEmployees = useMemo(() => {
    const ids = new Set<string>((aliases.data ?? []).map((a: any) => a.employee_id));
    return employees.filter((e) => ids.has(e.id)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [aliases.data, employees]);
  const nameOf = (id?: string | null) => employees.find((e) => e.id === id)?.name ?? '–';

  const refresh = () => void qc.invalidateQueries({ queryKey: ['ofc'] });
  const patch = async (values: Partial<OfcSettings>, okText = 'Einstellungen gespeichert') => {
    const { error } = await db.from('ofc_settings').update(values).eq('id', 1);
    if (error) { toast({ title: 'Speichern fehlgeschlagen', description: error.message, variant: 'destructive' }); return; }
    toast({ title: okText }); refresh();
  };
  if (!draft) return <p className="text-muted-foreground">Einstellungen werden geladen…</p>;
  const d = draft;
  const set = (k: string, v: unknown) => setDraft({ ...d, [k]: v });
  const live = d.production_released && !d.test_mode;

  const saveForm = () => {
    const hours = (d.reminder_hours as number[]).map(Number);
    if (!(hours[0] > 0 && hours[0] < hours[1] && hours[1] < hours[2])) { toast({ title: 'Fristen müssen aufsteigend sein', variant: 'destructive' }); return; }
    const local = String(d.sender_local ?? (d.sender_email ?? '').split('@')[0] ?? '').trim();
    void patch({
      reminder_hours: hours, escalation_hours: Number(d.escalation_hours), daily_report_hour: Number(d.daily_report_hour), max_emails_per_run: Number(d.max_emails_per_run),
      sender_email: local ? `${local}@alixwork.de` : null, reply_to: (d.reply_to ?? '').trim() || null,
      escalation_recipient_mode: d.escalation_recipient_mode, escalation_recipient_ids: d.escalation_recipient_ids ?? [],
      collective_reports_enabled: d.collective_reports_enabled, daily_report_enabled: d.daily_report_enabled,
      internal_notifications_enabled: d.internal_notifications_enabled, callback_notifications_enabled: d.callback_notifications_enabled,
    });
  };

  const mapAlias = async (advisor: string, employeeId: string) => {
    const norm = normalizeAdvisorName(advisor);
    if (!norm) return;
    const res = employeeId
      ? await db.from('ofc_advisor_aliases').upsert({ alias: advisor, alias_normalized: norm, employee_id: employeeId }, { onConflict: 'alias_normalized' })
      : await db.from('ofc_advisor_aliases').delete().eq('alias_normalized', norm);
    if (res.error) { toast({ title: 'Zuordnung fehlgeschlagen', description: res.error.message, variant: 'destructive' }); return; }
    toast({ title: employeeId ? `„${advisor}“ → ${nameOf(employeeId)}` : `Zuordnung für „${advisor}“ entfernt` });
    refresh();
  };
  const aliasOf = (advisor: string) => (aliases.data ?? []).find((a: any) => a.alias_normalized === normalizeAdvisorName(advisor))?.employee_id ?? '';

  const runAction = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const inv = inventory.data;
  const legacy = inv?.legacyPending;

  return <div className="space-y-4">
    <Section title="Betrieb und Freigabe">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline" className={live ? 'border-emerald-500/40 text-emerald-400' : 'border-sky-500/40 text-sky-300'}>{live ? 'Produktiver Versand aktiv' : 'Testmodus – keine E-Mails'}</Badge>
        {d.emergency_stop && <Badge variant="outline" className="border-red-500/50 text-red-400">Notstopp aktiv</Badge>}
        {!d.service_active && <Badge variant="outline" className="text-muted-foreground">Dienst pausiert</Badge>}
        <Badge variant="outline">Kunden-E-Mails: deaktiviert</Badge>
        <Badge variant="outline">Prüfung alle {d.scheduler_interval_minutes} Min. · Zeitzone {d.timezone}</Badge>
      </div>
      {!canEdit && <p className="text-sm text-muted-foreground">Nur Super Admins können diese Einstellungen ändern.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <Toggle label="Angebotsüberwachung aktiv" checked={d.service_active} disabled={!canEdit} onChange={(v) => void patch({ service_active: v })} />
        <Toggle label="Globaler Notstopp für dieses Modul" checked={d.emergency_stop} disabled={!canEdit}
          onChange={(v) => setConfirm({ title: v ? 'Notstopp aktivieren?' : 'Notstopp aufheben?', text: v ? 'Es werden sofort keine Erinnerungen, Berichte oder Benachrichtigungen mehr erzeugt.' : 'Der Dienst arbeitet danach wieder nach den übrigen Einstellungen.', run: () => patch({ emergency_stop: v }) })} />
      </div>
      <div className="flex flex-wrap gap-2">
        {!live ? <Button disabled={!canEdit} onClick={() => setConfirm({
          title: 'Produktiven Versand freigeben?',
          text: 'Ab dem nächsten Prüflauf erhalten Verkäufer echte Erinnerungs-E-Mails und alle aktiven Super Admins die Eskalationsberichte. Die alte Nachfass-Automatik (Tag 2/4/7/14/21) stoppt gleichzeitig. Altangebote werden nur berücksichtigt, wenn sie in Gruppen freigegeben wurden.',
          run: () => patch({ production_released: true, test_mode: false }, 'Produktiver Versand freigegeben'),
        })}>Produktiven Versand freigeben</Button>
          : <Button variant="outline" disabled={!canEdit} onClick={() => setConfirm({ title: 'Zurück in den Testmodus?', text: 'Es werden wieder nur Vorschauen erzeugt. Die alte Nachfass-Automatik startet dabei wieder.', run: () => patch({ production_released: false, test_mode: true }, 'Testmodus aktiv') })}>Zurück in den Testmodus</Button>}
        <Button variant="outline" disabled={!canEdit || busy} onClick={() => void runAction(async () => { const r = await invokeScheduler<any>({ action: 'run' }); toast({ title: 'Prüflauf abgeschlossen', description: `${r.monitored ?? 0} überwacht · ${r.sent ?? 0} versendet · ${r.previews ?? 0} Vorschauen` }); refresh(); })}>Prüflauf jetzt starten</Button>
        <Button variant="outline" disabled={!canEdit || busy || d.emergency_stop} onClick={() => void runAction(async () => { try { const r = await invokeScheduler<any>({ action: 'test_email' }); toast({ title: r.ok ? `Test-E-Mail an ${r.recipient} versendet` : 'Test-E-Mail nicht versendet', description: r.ok ? undefined : r.result }); } catch { toast({ title: 'Test-E-Mail fehlgeschlagen', variant: 'destructive' }); } refresh(); })}>Test-E-Mail an mich senden</Button>
      </div>
      {d.production_released_at && <p className="text-xs text-muted-foreground">Freigegeben am {new Date(d.production_released_at).toLocaleString('de-DE')} von {nameOf(d.production_released_by)}</p>}
    </Section>

    <Section title="Fristen, Berichte und Versand">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[0, 1, 2].map((i) => <div key={i} className="space-y-1"><Label htmlFor={`ofc-h${i}`}>{i + 1}. Erinnerung (Std.)</Label>
          <Input id={`ofc-h${i}`} type="number" min={1} disabled={!canEdit} value={d.reminder_hours[i]} onChange={(e) => { const h = [...d.reminder_hours]; h[i] = Number(e.target.value); set('reminder_hours', h); }} /></div>)}
        <div className="space-y-1"><Label htmlFor="ofc-esc">Super-Admin-Eskalation (Std.)</Label><Input id="ofc-esc" type="number" min={1} disabled={!canEdit} value={d.escalation_hours} onChange={(e) => set('escalation_hours', e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ofc-hour">Versandzeit Tagesbericht (Uhr)</Label><Input id="ofc-hour" type="number" min={0} max={23} disabled={!canEdit} value={d.daily_report_hour} onChange={(e) => set('daily_report_hour', e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ofc-limit">Versandlimit je Lauf</Label><Input id="ofc-limit" type="number" min={1} max={500} disabled={!canEdit} value={d.max_emails_per_run} onChange={(e) => set('max_emails_per_run', e.target.value)} /></div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1"><Label htmlFor="ofc-sender">E-Mail-Absender</Label>
          <div className="flex items-center gap-1"><Input id="ofc-sender" disabled={!canEdit} placeholder="offer-control" value={d.sender_local ?? (d.sender_email ?? '').split('@')[0]} onChange={(e) => set('sender_local', e.target.value.replace(/[^a-zA-Z0-9._-]/g, ''))} /><span className="text-sm text-muted-foreground">@alixwork.de</span></div></div>
        <div className="space-y-1"><Label htmlFor="ofc-reply">Antwortadresse</Label><Input id="ofc-reply" type="email" disabled={!canEdit} value={d.reply_to ?? ''} onChange={(e) => set('reply_to', e.target.value)} /></div>
        <div className="space-y-1"><Label>Eskalationsempfänger</Label>
          <NativeSelect value={d.escalation_recipient_mode} disabled={!canEdit} onChange={(v) => set('escalation_recipient_mode', v)}>
            <option value="all_super_admins">Alle aktiven Super Admins</option><option value="selected_super_admins">Ausgewählte Super Admins</option>
          </NativeSelect></div>
      </div>
      {d.escalation_recipient_mode === 'selected_super_admins' && <div className="flex flex-wrap gap-4">
        {active.filter((e) => superAdmins.data?.has(e.id)).map((e) => <label key={e.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={(d.escalation_recipient_ids ?? []).includes(e.id)}
            onChange={(ev) => set('escalation_recipient_ids', ev.target.checked ? [...(d.escalation_recipient_ids ?? []), e.id] : (d.escalation_recipient_ids ?? []).filter((x: string) => x !== e.id))} />{e.name}</label>)}
      </div>}
      <div className="grid gap-3 md:grid-cols-2">
        <Toggle label="Mitarbeiterbezogene Sammelberichte" checked={d.collective_reports_enabled} disabled={!canEdit} onChange={(v) => set('collective_reports_enabled', v)} />
        <Toggle label="Täglicher Eskalationsbericht" checked={d.daily_report_enabled} disabled={!canEdit} onChange={(v) => set('daily_report_enabled', v)} />
        <Toggle label="Interne Benachrichtigungen" checked={d.internal_notifications_enabled} disabled={!canEdit} onChange={(v) => set('internal_notifications_enabled', v)} />
        <Toggle label="Rückrufbenachrichtigungen" checked={d.callback_notifications_enabled} disabled={!canEdit} onChange={(v) => set('callback_notifications_enabled', v)} />
      </div>
      {canEdit && <Button onClick={saveForm}>Einstellungen speichern</Button>}
    </Section>

    <Section title="Verkaufsberater den Mitarbeitern zuordnen">
      <p className="text-sm text-muted-foreground">Der Verkaufsberater ist im Angebot als Name gespeichert. Ordnen Sie jede Schreibweise einmalig einem Mitarbeiter zu. „Herr“/„Frau“ und Groß-/Kleinschreibung werden ignoriert. Angebote ohne Zuordnung meldet das System täglich dem Super Admin.</p>
      <div className="max-h-[420px] overflow-y-auto rounded border"><Table>
        <TableHeader><TableRow><TableHead>Beratername im Angebot</TableHead><TableHead className="text-right">Offene Angebote</TableHead><TableHead>Mitarbeiter</TableHead></TableRow></TableHeader>
        <TableBody>{inventory.isLoading ? <TableRow><TableCell colSpan={3} className="text-muted-foreground">Wird geladen…</TableCell></TableRow>
          : (inv?.advisors ?? []).map((a: any) => <TableRow key={a.normalized || 'none'}>
            <TableCell>{a.advisor || <span className="text-red-400">kein Berater eingetragen</span>}</TableCell>
            <TableCell className="text-right tabular-nums">{a.count}</TableCell>
            <TableCell className="min-w-[240px]">{a.normalized ? <NativeSelect value={aliasOf(a.advisor)} disabled={!canEdit} onChange={(v) => void mapAlias(a.advisor, v)} placeholder="– nicht zugeordnet –">
              {active.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </NativeSelect> : <span className="text-sm text-muted-foreground">Super Admin wird informiert; Angebot einzeln übertragen</span>}</TableCell>
          </TableRow>)}</TableBody>
      </Table></div>
    </Section>

    <Section title="Bestandsanalyse und Altangebote">
      {!legacy ? <p className="text-sm text-muted-foreground">Wird berechnet…</p> : <>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
          {[['Offene Altangebote', legacy.open], ['Älter als 24 Std.', legacy.over24], ['Älter als 48 Std.', legacy.over48], ['Älter als 72 Std.', legacy.over72], ['Älter als 7 Tage', legacy.over7d],
            ['Betroffene Mitarbeiter', legacy.employees], ['Ohne Zuordnung', legacy.unassigned], ['Erwartete Erinnerungen', legacy.expectedReminders], ['Erwartete Sammelberichte', legacy.expectedReports], ['Gesamtwert', fmtTotals(legacy.totals)]]
            .map(([k, v]) => <div key={k as string} className="rounded border p-2"><div className="text-xs text-muted-foreground">{k}</div><div className="font-semibold tabular-nums">{v}</div></div>)}
        </div>
        <p className="text-xs text-muted-foreground">Erwartete Erinnerungen: je Angebot nur die höchste fällige Stufe, keine Mailserie. Aktuell aktiv überwacht: {inv.active.open} Angebote.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label htmlFor="ofc-batch">Gruppengröße</Label><Input id="ofc-batch" className="w-28" type="number" min={1} max={500} disabled={!canEdit} value={batch.limit} onChange={(e) => setBatch({ ...batch, limit: e.target.value })} /></div>
          <div className="min-w-[240px] space-y-1"><Label>Nur Mitarbeiter (optional)</Label><NativeSelect value={batch.employee} disabled={!canEdit} onChange={(v) => setBatch({ ...batch, employee: v })} placeholder="Alle Mitarbeiter">
            {active.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</NativeSelect></div>
          <Button variant="outline" disabled={!canEdit || !legacy.open} onClick={() => setConfirm({
            title: 'Altangebote übernehmen?', text: `Bis zu ${batch.limit} der neuesten Altangebote${batch.employee ? ` von ${nameOf(batch.employee)}` : ''} werden in die Überwachung übernommen.${live ? ' Da der produktive Versand freigegeben ist, können beim nächsten Prüflauf E-Mails entstehen.' : ' Im Testmodus entstehen nur Vorschauen.'}`,
            run: async () => { const { data, error } = await db.rpc('ofc_release_legacy', { _limit: Number(batch.limit), _employee_id: batch.employee || null }); if (error) toast({ title: 'Übernahme fehlgeschlagen', description: error.message, variant: 'destructive' }); else { toast({ title: `${data} Altangebote übernommen` }); refresh(); } },
          })}>Gruppe übernehmen</Button>
        </div>
      </>}
    </Section>

    <Section title="E-Mail-Vorschau mit echten Angeboten">
      <p className="text-sm text-muted-foreground">Zeigt mit den aktuellen Zuordnungen, was nach der Freigabe versendet würde. Es wird dabei nichts versendet oder gespeichert. Altangebote sind eingerechnet, so wie sie nach der Übernahme behandelt würden.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label>Vorschau für Mitarbeiter</Label>
          <NativeSelect value={previewEmployee} onChange={setPreviewEmployee} placeholder="– Mitarbeiter wählen –">
            {mappedEmployees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isActive ? '' : ' (deaktiviert)'}</option>)}
          </NativeSelect></div>
        <div className="space-y-1 text-sm">
          <div className="text-muted-foreground">Eskalationsberichte gehen an</div>
          <div>{(real.data?.recipients ?? []).length ? real.data.recipients.map((r: any) => `${r.name} (${r.email})`).join(', ') : (real.isLoading ? 'Wird geladen…' : 'Kein aktiver Empfänger')}</div>
        </div>
      </div>
      {real.isError && <p className="text-sm text-red-400">Vorschau konnte nicht geladen werden.</p>}
      {previewEmployee && real.data?.employee && <div className="space-y-2 rounded border p-3 text-sm">
        <div>Erinnerungen gehen an <strong>{real.data.employee.email || 'keine E-Mail-Adresse hinterlegt'}</strong></div>
        <div className="text-muted-foreground">{real.data.counts.open} offene Angebote · davon {real.data.counts.monitored} bereits überwacht · {real.data.counts.legacy} Altangebote noch nicht übernommen</div>
        <div className="flex flex-wrap gap-2">
          {real.data.reminder ? <Button variant="outline" onClick={() => setMail(real.data.reminder)}>{real.data.reminder.stage}. Erinnerung zu {real.data.reminder.offerNumber} ansehen</Button>
            : <span className="text-muted-foreground">Keine offenen Angebote für eine Erinnerung.</span>}
          {real.data.escalation ? <Button variant="outline" onClick={() => setMail(real.data.escalation)}>Eskalationsbericht ansehen ({real.data.escalation.offers} Angebote)</Button>
            : <span className="text-muted-foreground">Derzeit keine Angebote über der Eskalationsfrist.</span>}
        </div>
        {real.data.reminder && !real.data.reminder.dueNow && <p className="text-xs text-muted-foreground">Dieses Angebot ist noch keine {d.reminder_hours?.[0] ?? 24} Stunden alt; gezeigt wird die erste Erinnerung, wie sie später käme.</p>}
      </div>}
      {previewEmployee && real.isFetching && !real.data?.employee && <p className="text-sm text-muted-foreground">Vorschau wird erstellt…</p>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {real.data?.unassigned?.mail ? <Button variant="outline" onClick={() => setMail(real.data.unassigned.mail)}>Meldung „ohne Zuordnung“ ansehen ({real.data.unassigned.count} Angebote)</Button>
          : real.data && <span className="text-muted-foreground">Alle offenen Angebote haben einen zugeordneten Mitarbeiter.</span>}
      </div>
    </Section>

    <Section title="Vorschau und Simulation">
      <div className="overflow-x-auto rounded border"><Table>
        <TableHeader><TableRow><TableHead>Simuliertes Angebotsalter</TableHead><TableHead>Erinnerungsstufe</TableHead><TableHead>Eskalation</TableHead><TableHead>Aktion</TableHead></TableRow></TableHeader>
        <TableBody>{(preview.data?.simulation ?? []).map((s: any) => <TableRow key={s.ageHours}><TableCell>{s.ageHours} Std.</TableCell><TableCell>{s.reminderStage || '–'}</TableCell><TableCell>{s.escalation ? 'ja' : 'nein'}</TableCell><TableCell>{s.action}</TableCell></TableRow>)}</TableBody>
      </Table></div>
      <div className="flex flex-wrap gap-2">
        {(preview.data?.reminders ?? []).map((m: any, i: number) => <Button key={i} variant="outline" onClick={() => setMail(m)}>{i + 1}. Erinnerung ansehen</Button>)}
        {preview.data?.escalation && <Button variant="outline" onClick={() => setMail(preview.data.escalation)}>Eskalationsbericht ansehen</Button>}
      </div>
    </Section>

    <MailPreviewDialog value={mail} onClose={() => setMail(null)} />
    <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{confirm?.title}</AlertDialogTitle><AlertDialogDescription>{confirm?.text}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel>
          <AlertDialogAction onClick={() => { const c = confirm; setConfirm(null); if (c) void c.run(); }}>Bestätigen</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
