import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CheckCircle2, CircleDashed, Copy, FlaskConical, PhoneCall, ShieldCheck, Trash2 } from 'lucide-react';
import { PageHeader, PageLoading, PageError, DataCard } from '@/components/PageShell';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { voiceAdmin, type VoiceCallback, type VoiceOverview } from '@/lib/voice-connect/api';
import { connectionState, endpointState, endpointUrl, ENDPOINTS, type VoiceSettings, type VoiceState } from '@/lib/voice-connect/status';

const TABS = ['uebersicht', 'konfiguration', 'setup', 'test', 'rueckrufe', 'historie', 'roadmap'] as const;
const DEPARTMENTS: Record<string, string> = { sales: 'Sales', lieferungen: 'Lieferungen', technik: 'Technik', finance: 'Finance', allgemein: 'Allgemein' };
const CALLBACK_STATUS: Record<VoiceCallback['status'], string> = { new: 'Neu', in_progress: 'In Bearbeitung', done: 'Erledigt', dismissed: 'Verworfen' };
const LOOKUP_LABEL: Record<string, string> = { known: 'Nummer bekannt', unknown: 'Unbekannt', ambiguous: 'Mehrdeutig' };
const MODE_LABEL = { off: 'Aus', test: 'Test', active: 'Aktiv' } as const;

// Bestehende 3CX-Einrichtung – reine Dokumentation, AlixWork ändert und prüft diese Werte nicht.
const PBX = [
  ['Hauptnummer', '+49 30 57712745'], ['Interner KI-Benutzer', '114'], ['ElevenLabs SIP-Endpunkt (intern)', '99114001'],
  ['Warteschlange Sales', '806'], ['Warteschlange Lieferungen', '810'], ['Warteschlange Technik', '812'], ['Warteschlange Finance', '816'],
];

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function StateBadge({ state }: { state: VoiceState }) {
  const cls = state === 'aktiv' ? 'bg-primary text-primary-foreground' : state === 'Test' ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground';
  return <Badge className={cls}>{state}</Badge>;
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" aria-label={label} />
        <Button type="button" variant="outline" size="icon" aria-label={`${label} kopieren`}
          onClick={() => navigator.clipboard.writeText(value).then(() => toast.success('Kopiert'), () => toast.error('Kopieren nicht möglich'))}>
          <Copy className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

export default function VoiceConnect() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab') as any) ? params.get('tab')! : 'uebersicht';
  const qc = useQueryClient();
  const overview = useQuery({ queryKey: ['voice-connect'], queryFn: () => voiceAdmin<VoiceOverview>({ action: 'overview' }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['voice-connect'] });

  const [form, setForm] = useState<VoiceSettings | null>(null);
  useEffect(() => { if (overview.data?.settings) setForm(overview.data.settings); }, [overview.data?.settings]);

  const save = useMutation({
    mutationFn: (s: VoiceSettings) => voiceAdmin({ action: 'save_settings', settings: {
      mode: s.mode, lookup_enabled: s.lookup_enabled, callback_enabled: s.callback_enabled, summary_enabled: s.summary_enabled,
      expected_agent_id: s.expected_agent_id?.trim() || null, summary_retention_days: Number(s.summary_retention_days),
    } }),
    onSuccess: () => { toast.success('Einstellungen gespeichert'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const updateCallback = useMutation({
    mutationFn: (v: { id: string; status: VoiceCallback['status'] }) => voiceAdmin({ action: 'callback_update', ...v }),
    onSuccess: () => { toast.success('Rückruf aktualisiert'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const deleteTests = useMutation({
    mutationFn: () => voiceAdmin<{ callbacks: number; events: number }>({ action: 'delete_test_data' }),
    onSuccess: (r) => { toast.success(`${r.callbacks + r.events} Testeinträge gelöscht`); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const [testNumber, setTestNumber] = useState('030 23125 001');
  const [lookupResult, setLookupResult] = useState<any>(null);
  const testLookup = useMutation({
    mutationFn: () => voiceAdmin({ action: 'test_lookup', caller_id: testNumber }),
    onSuccess: setLookupResult, onError: (e: Error) => { setLookupResult(null); toast.error(e.message); },
  });
  const [cb, setCb] = useState({ phone: '030 23125 007', name: 'Erika Beispiel', concern: 'Rückruf zum Testgerät', department: 'technik', conversation_id: 'konsole-1' });
  const [cbResult, setCbResult] = useState<any>(null);
  const testCallback = useMutation({
    mutationFn: () => voiceAdmin({ action: 'test_callback', ...cb }),
    onSuccess: (r) => { setCbResult(r); refresh(); }, onError: (e: Error) => { setCbResult(null); toast.error(e.message); },
  });

  if (overview.isLoading) return <PageLoading />;
  if (overview.isError || !overview.data) return <PageError message={(overview.error as Error)?.message ?? 'Daten konnten nicht geladen werden.'} onRetry={() => overview.refetch()} />;

  const { settings, secrets, can_edit, live_released, callbacks, events } = overview.data;
  const link = connectionState(settings, secrets);
  const mode = settings?.mode ?? 'off';
  const moduleState: VoiceState = mode === 'active' ? 'aktiv' : mode === 'test' ? 'Test' : 'nicht konfiguriert';
  const realCallbacks = callbacks.filter((c) => !c.is_test);
  const hasTests = callbacks.some((c) => c.is_test) || events.some((e) => e.is_test);

  return (
    <div className="space-y-6">
      <PageHeader icon={PhoneCall} title="ALIX Voice Connect"
        subtitle="Sprachagent „Alex Lasers“ (ElevenLabs) über 3CX mit AlixWork verbinden – ALIX LASERS Deutschland, Ausbaustufe 1"
        actions={<Badge variant="outline">Betriebsart: {MODE_LABEL[mode]}</Badge>} />

      <Tabs value={tab} onValueChange={(v) => setParams((p) => { p.set('tab', v); return p; })}>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="uebersicht">Übersicht</TabsTrigger>
          <TabsTrigger value="konfiguration">Konfiguration</TabsTrigger>
          <TabsTrigger value="setup">Webhooks &amp; Setup</TabsTrigger>
          <TabsTrigger value="test">Testkonsole</TabsTrigger>
          <TabsTrigger value="rueckrufe">Rückruf-Queue{realCallbacks.filter((c) => c.status === 'new').length ? ` (${realCallbacks.filter((c) => c.status === 'new').length})` : ''}</TabsTrigger>
          <TabsTrigger value="historie">Anrufhistorie</TabsTrigger>
          <TabsTrigger value="roadmap">Nächste Phasen</TabsTrigger>
        </TabsList>

        <TabsContent value="uebersicht" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch">
            <DataCard title="3CX Telefonanlage">
              <p className="text-sm text-muted-foreground mb-2">Läuft außerhalb von AlixWork. AlixWork hat keinen Zugriff auf 3CX und prüft diese Verbindung nicht.</p>
              <Badge variant="outline">von AlixWork nicht geprüft</Badge>
            </DataCard>
            <ArrowRight className="hidden md:block self-center text-muted-foreground" />
            <DataCard title="ElevenLabs · Agent „Alex Lasers“">
              <p className="text-sm text-muted-foreground mb-2">Verbindung zu AlixWork über drei getrennte, einzeln abgesicherte Webhooks.</p>
              <StateBadge state={link} />
            </DataCard>
            <ArrowRight className="hidden md:block self-center text-muted-foreground" />
            <DataCard title="ALIXWork">
              <p className="text-sm text-muted-foreground mb-2">Modul für ALIX LASERS Deutschland. Standard: ausgeschaltet.</p>
              <StateBadge state={moduleState} />
            </DataCard>
          </div>
          <DataCard title="Webhooks im Einzelnen">
            <Table>
              <TableHeader><TableRow><TableHead>Funktion</TableHead><TableHead>Secret hinterlegt</TableHead><TableHead>Schalter</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {ENDPOINTS.map((e) => (
                  <TableRow key={e.key}>
                    <TableCell>{e.title}</TableCell>
                    <TableCell>{secrets[e.secret] ? <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-4 h-4 text-primary" /> ja</span> : <span className="inline-flex items-center gap-1 text-muted-foreground"><CircleDashed className="w-4 h-4" /> nein</span>}</TableCell>
                    <TableCell>{settings?.[e.flag] ? 'ein' : 'aus'}</TableCell>
                    <TableCell><StateBadge state={endpointState(settings, secrets, e)} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataCard>
          <div className="grid gap-4 md:grid-cols-2">
            <DataCard title="Bisher erfasst">
              <p className="text-sm">Echte Rückrufwünsche: <strong>{realCallbacks.length}</strong> · Echte Gespräche: <strong>{events.filter((e) => !e.is_test).length}</strong></p>
              <p className="text-xs text-muted-foreground mt-1">Gezählt wird nur, was tatsächlich eingegangen ist. Testeinträge sind nicht enthalten.</p>
            </DataCard>
            <DataCard title="Bestehende 3CX-Einrichtung (Dokumentation)">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                {PBX.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-mono">{v}</dd></div>))}
              </dl>
              <p className="text-xs text-muted-foreground mt-2">Diese Werte werden von AlixWork weder geändert noch verwendet.</p>
            </DataCard>
          </div>
        </TabsContent>

        <TabsContent value="konfiguration">
          <DataCard title="Betriebsart und Schalter">
            {form && (
              <form className="space-y-5 max-w-2xl" onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}>
                {!can_edit && <p className="text-sm text-muted-foreground">Nur Super Admin darf diese Einstellungen ändern.</p>}
                <div className="space-y-1">
                  <Label htmlFor="vc-mode">Betriebsart</Label>
                  <Select value={form.mode} onValueChange={(v) => setForm({ ...form, mode: v as VoiceSettings['mode'] })} disabled={!can_edit}>
                    <SelectTrigger id="vc-mode" className="w-64"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="off">Aus (Notschalter)</SelectItem>
                      <SelectItem value="test">Test – nur erfundene Nummern</SelectItem>
                      <SelectItem value="active" disabled={!live_released}>Aktiv – echte Anrufer{live_released ? '' : ' (nicht freigegeben)'}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">Im Testbetrieb greift das Modul nie auf echte Kunden zu. Der Livebetrieb ist bis zur Datenschutzprüfung gesperrt.</p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="vc-agent">Erwartete Agent-Kennung (ElevenLabs)</Label>
                  <Input id="vc-agent" value={form.expected_agent_id ?? ''} disabled={!can_edit} maxLength={100} placeholder="agent_…"
                    onChange={(e) => setForm({ ...form, expected_agent_id: e.target.value })} />
                  <p className="text-xs text-muted-foreground">Anfragen eines anderen Agenten werden abgewiesen.</p>
                </div>
                {ENDPOINTS.map((e) => (
                  <div key={e.key} className="flex items-center justify-between gap-4">
                    <Label htmlFor={`vc-${e.key}`}>{e.title}</Label>
                    <Switch id={`vc-${e.key}`} checked={form[e.flag]} disabled={!can_edit} onCheckedChange={(v) => setForm({ ...form, [e.flag]: v })} />
                  </div>
                ))}
                <div className="space-y-1">
                  <Label htmlFor="vc-days">Löschfrist für Zusammenfassungen (Tage)</Label>
                  <Input id="vc-days" type="number" min={1} max={365} className="w-32" disabled={!can_edit} value={form.summary_retention_days}
                    onChange={(e) => setForm({ ...form, summary_retention_days: Number(e.target.value) })} />
                  <p className="text-xs text-muted-foreground">Audio und Volltranskript werden nie gespeichert – nur eine Kurzfassung mit höchstens 600 Zeichen.</p>
                </div>
                <Button type="submit" disabled={!can_edit || save.isPending}>{save.isPending ? 'Speichert…' : 'Speichern'}</Button>
              </form>
            )}
          </DataCard>
        </TabsContent>

        <TabsContent value="setup" className="space-y-4">
          <DataCard title="Webhook-Adressen">
            <div className="space-y-4">
              {ENDPOINTS.map((e) => (<CopyField key={e.key} label={`${e.title} · Secret ${e.secret}`} value={endpointUrl(e.fn)} />))}
            </div>
          </DataCard>
          <DataCard title="Einrichtung Schritt für Schritt">
            <ol className="list-decimal pl-5 space-y-2 text-sm">
              <li>Zwei eigene, zufällige Schlüssel mit mindestens 32 Zeichen erzeugen und in den Projekteinstellungen unter „Secrets“ als <code>VOICE_LOOKUP_SECRET</code> und <code>VOICE_CALLBACK_SECRET</code> speichern. Je Zweck ein anderer Wert.</li>
              <li>In ElevenLabs beim Agenten „Alex Lasers“ den Webhook zum Gesprächsbeginn auf die Adresse „Kundenabgleich“ setzen und den ersten Schlüssel als geheimen Header <code>x-voice-secret</code> hinterlegen.</li>
              <li>In ElevenLabs ein Server-Werkzeug „Rückruf aufnehmen“ auf die Adresse „Rückrufwunsch“ anlegen, mit dem zweiten Schlüssel im Header <code>x-voice-secret</code>. Felder: <code>agent_id</code>, <code>conversation_id</code>, <code>explicit_request</code> (immer <code>true</code>, nur nach ausdrücklichem Wunsch), <code>phone</code>, <code>name</code>, <code>concern</code>, <code>department</code> (sales, lieferungen, technik, finance, allgemein).</li>
              <li>Optional und erst nach Datenschutzfreigabe: in ElevenLabs den Post-Call-Webhook auf die Adresse „Zusammenfassung“ setzen und das von ElevenLabs angezeigte Signatur-Secret als <code>VOICE_SUMMARY_HMAC_SECRET</code> speichern.</li>
              <li>Unter „Konfiguration“ die Agent-Kennung eintragen, Betriebsart „Test“ wählen und die gewünschten Schalter einschalten.</li>
              <li>Mit einer erfundenen Nummer aus 030 23125 000–999 prüfen. Erst nach Test und Datenschutzprüfung wird der Livebetrieb freigegeben.</li>
            </ol>
          </DataCard>
          <DataCard title="Was der Sprachagent erhält" icon={<ShieldCheck className="w-4 h-4" />}>
            <p className="text-sm">Beim Gesprächsbeginn ausschließlich <code>lookup_status</code> (known, unknown, ambiguous, disabled, unavailable), <code>identity_verified: false</code> und die Betriebsart. Eine Rufnummer ist kein Identitätsnachweis: Namen, Aufträge, Adressen, Rechnungen oder Bankdaten werden nicht übertragen.</p>
          </DataCard>
        </TabsContent>

        <TabsContent value="test" className="space-y-4">
          <p className="text-sm text-muted-foreground flex items-center gap-2"><FlaskConical className="w-4 h-4" /> Die Testkonsole arbeitet nur mit erfundenen Nummern (030 23125 000–999) und greift nie auf echte Kunden zu. Es wird nichts an ElevenLabs oder 3CX gesendet.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <DataCard title="Kundenabgleich testen">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); testLookup.mutate(); }}>
                <div className="space-y-1">
                  <Label htmlFor="vc-test-number">Erfundene Anrufernummer</Label>
                  <Input id="vc-test-number" value={testNumber} onChange={(e) => setTestNumber(e.target.value)} />
                  <p className="text-xs text-muted-foreground">…001 = ein erfundener Kontakt, …002 = zwei Kontakte (mehrdeutig), alle anderen = unbekannt.</p>
                </div>
                <Button type="submit" disabled={testLookup.isPending}>Abgleich prüfen</Button>
              </form>
              {lookupResult && (
                <div className="mt-3 space-y-1 text-sm">
                  <p>Normalisiert: <span className="font-mono">{lookupResult.normalized}</span> · Intern: <strong>{LOOKUP_LABEL[lookupResult.internal_status]}</strong></p>
                  <Label className="text-xs text-muted-foreground">Antwort an den Sprachagenten</Label>
                  <pre className="text-xs bg-muted rounded p-2 overflow-auto">{JSON.stringify(lookupResult.response_to_agent, null, 2)}</pre>
                </div>
              )}
            </DataCard>
            <DataCard title="Rückrufwunsch testen">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); testCallback.mutate(); }}>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1"><Label htmlFor="vc-cb-phone">Erfundene Nummer</Label><Input id="vc-cb-phone" value={cb.phone} onChange={(e) => setCb({ ...cb, phone: e.target.value })} /></div>
                  <div className="space-y-1"><Label htmlFor="vc-cb-name">Name</Label><Input id="vc-cb-name" value={cb.name} maxLength={120} onChange={(e) => setCb({ ...cb, name: e.target.value })} /></div>
                  <div className="space-y-1"><Label htmlFor="vc-cb-conv">Gesprächskennung</Label><Input id="vc-cb-conv" value={cb.conversation_id} maxLength={100} onChange={(e) => setCb({ ...cb, conversation_id: e.target.value })} /></div>
                  <div className="space-y-1">
                    <Label htmlFor="vc-cb-dep">Abteilung</Label>
                    <Select value={cb.department} onValueChange={(v) => setCb({ ...cb, department: v })}>
                      <SelectTrigger id="vc-cb-dep"><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(DEPARTMENTS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1"><Label htmlFor="vc-cb-concern">Anliegen</Label><Textarea id="vc-cb-concern" value={cb.concern} maxLength={500} onChange={(e) => setCb({ ...cb, concern: e.target.value })} /></div>
                <Button type="submit" disabled={testCallback.isPending}>Testrückruf anlegen</Button>
              </form>
              {cbResult && <p className="mt-3 text-sm">{cbResult.duplicate ? 'Bereits vorhanden – kein zweiter Eintrag angelegt.' : 'Testeintrag angelegt.'}{cbResult.reference ? ` Referenz ${cbResult.reference}` : ''}</p>}
            </DataCard>
          </div>
          {can_edit && hasTests && (
            <Button variant="outline" disabled={deleteTests.isPending} onClick={() => { if (window.confirm('Alle Testeinträge von ALIX Voice Connect löschen? Echte Einträge bleiben erhalten.')) deleteTests.mutate(); }}>
              <Trash2 className="w-4 h-4 mr-2" /> Testeinträge löschen
            </Button>
          )}
        </TabsContent>

        <TabsContent value="rueckrufe">
          <DataCard title="Rückruf-Queue">
            {callbacks.length === 0 ? <p className="text-sm text-muted-foreground">Noch keine Rückrufwünsche eingegangen.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Eingang</TableHead><TableHead>Name</TableHead><TableHead>Telefon</TableHead><TableHead>Abteilung</TableHead><TableHead>Anliegen</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {callbacks.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="whitespace-nowrap">{fmt(c.created_at)}{c.is_test && <Badge variant="outline" className="ml-2">Test</Badge>}</TableCell>
                      <TableCell>{c.caller_name ?? '—'}</TableCell>
                      <TableCell className="font-mono whitespace-nowrap">{c.phone_e164}</TableCell>
                      <TableCell>{DEPARTMENTS[c.department] ?? c.department}</TableCell>
                      <TableCell className="max-w-xs">{c.concern ?? '—'}</TableCell>
                      <TableCell>
                        <Select value={c.status} onValueChange={(v) => updateCallback.mutate({ id: c.id, status: v as VoiceCallback['status'] })}>
                          <SelectTrigger className="w-40" aria-label={`Status für Rückruf ${c.phone_e164}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{Object.entries(CALLBACK_STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground mt-3">Rückrufwünsche lösen keine E-Mail, WhatsApp oder andere Nachricht aus. Unbekannte Anrufer werden nicht als Kunden angelegt.</p>
          </DataCard>
        </TabsContent>

        <TabsContent value="historie">
          <DataCard title="Anrufhistorie">
            {events.length === 0 ? <p className="text-sm text-muted-foreground">Noch keine Gespräche erfasst. Die Historie füllt sich erst, wenn die Webhooks eingerichtet und eingeschaltet sind.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Zeit</TableHead><TableHead>Gespräch</TableHead><TableHead>Abgleich</TableHead><TableHead>Dauer</TableHead><TableHead>Kurzfassung</TableHead><TableHead>Löschung</TableHead></TableRow></TableHeader>
                <TableBody>
                  {events.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="whitespace-nowrap">{fmt(e.created_at)}{e.is_test && <Badge variant="outline" className="ml-2">Test</Badge>}</TableCell>
                      <TableCell className="font-mono text-xs">{e.conversation_id}</TableCell>
                      <TableCell>{e.lookup_status ? LOOKUP_LABEL[e.lookup_status] : '—'}</TableCell>
                      <TableCell>{e.duration_seconds != null ? `${e.duration_seconds} s` : '—'}</TableCell>
                      <TableCell className="max-w-md">{e.summary ?? '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{fmt(e.purge_after)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </DataCard>
        </TabsContent>

        <TabsContent value="roadmap">
          <DataCard title="Nächste Phasen – nicht aktiviert">
            <ul className="space-y-2 text-sm">
              {['Auftrags-, Geräte- und Lieferstatus nach sicherer Identitätsprüfung', 'Service-Ticket aus dem Gespräch anlegen', 'Terminvereinbarung', '3CX CRM Contact Lookup mit Mitarbeiterberechtigungen', 'Finance-Auskünfte ausschließlich nach stärkerer Verifizierung'].map((t) => (
                <li key={t} className="flex items-center gap-2"><Badge variant="outline">nicht gebaut</Badge>{t}</li>
              ))}
            </ul>
          </DataCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}
