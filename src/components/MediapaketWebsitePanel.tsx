import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Globe, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { billingCycle, buildBrief, feeAmounts, completeness as localCompleteness, fallbackPrompt, DOMAIN_FEE_EUR, normalizeWebsiteDomain, projectEditorUrl, WEB_DOMAIN, type WebsiteBrief } from '@/lib/mediapaket/website';
import { websiteApi, websiteCall, WebsiteApiError, type WebsiteView } from '@/lib/mediapaket/website-api';

const STATUS_LABEL: Record<string, string> = {
  idle: 'Noch nicht gestartet', starting: 'Wird an Lovable übergeben …', building: 'Website wird gebaut …', awaiting_input: 'Wartet auf Prüfung in Lovable',
  built: 'Website erfolgreich erstellt', failed: 'Fehlgeschlagen', uncertain: 'Ergebnis ungewiss – vor erneutem Auftrag in Lovable prüfen',
};
const DOMAIN_LABEL: Record<string, string> = { reserved: 'Reserviert – noch nicht verbunden', connecting: 'Wird verbunden – noch nicht erreichbar', reachable: 'Antwortet – Zuordnung nicht bestätigt', live: 'Live – bestätigt' };
const CONTRACT_LABEL: Record<string, string> = { active: 'Aktiv', paused: 'Pausiert', cancelled: 'Gekündigt' };
const eur = (n: number | null | undefined) => `${Number(n ?? 0).toFixed(2).replace('.', ',')} €`;
const SOURCE_LABEL: Record<string, string> = { ai: 'KI', manual: 'Bearbeitet', fallback: 'Entwurf ohne KI' };
const date = (s?: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const day = (s: string) => s.split('-').reverse().join('.');

interface Props { mpId: string; customerId: string | null; sections: Record<string, any>; root: any }

export default function MediapaketWebsitePanel({ mpId, customerId, sections, root }: Props) {
  const [view, setView] = useState<WebsiteView | null>(null);
  const [serverNote, setServerNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [extras, setExtras] = useState('');
  const [change, setChange] = useState('');
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [customer, setCustomer] = useState<any>(null);
  const [link, setLink] = useState({ project_id: '', editor_url: '' });
  const [showData, setShowData] = useState(false);
  const [domainEditing, setDomainEditing] = useState(false);
  const [domainDraft, setDomainDraft] = useState('');

  const apply = useCallback((v: WebsiteView, keepSelection = false) => {
    setView(v); setServerNote(null);
    const latest = [...v.versions].sort((a, b) => b.version - a.version)[0];
    if (!keepSelection && latest) { setSelected(latest.version); setDraft(latest.prompt); setExtras((e) => e || latest.extras || ''); }
  }, []);
  const run = async (name: string, body: Record<string, unknown>, ok?: string) => {
    setBusy(name);
    try { apply(await websiteApi({ ...body, mp_id: mpId }), name === 'sync'); if (ok) toast.success(ok); return true; }
    catch (e) {
      const err = e as WebsiteApiError;
      if (err.code === 'not_deployed') setServerNote(err.message); else toast.error(err.message);
      if (['busy', 'uncertain', 'remote_failed', 'connection_required'].includes(err.code)) websiteApi({ action: 'state', mp_id: mpId }).then((v) => apply(v, true)).catch(() => {});
      return false;
    } finally { setBusy(null); }
  };
  useEffect(() => { run('load', { action: 'state' }); /* eslint-disable-next-line */ }, [mpId]);
  useEffect(() => {
    if (!customerId) return;
    supabase.from('customers').select('company_name,phone,email,billing_address').eq('id', customerId).maybeSingle().then(({ data }) => setCustomer(data));
  }, [customerId]);
  useEffect(() => {
    const ids = [...new Set((view?.versions ?? []).map((v) => v.user_id).filter(Boolean) as string[])].filter((id) => !names[id]);
    if (!ids.length) return;
    supabase.from('user_profiles').select('id,full_name').in('id', ids).then(({ data }) => setNames((n) => ({ ...n, ...Object.fromEntries((data ?? []).map((u: any) => [u.id, u.full_name || 'Unbekannt'])) })));
  }, [view?.versions, names]);

  // Without the server the data check still works from the already loaded, access-controlled package data.
  const localBrief: WebsiteBrief = useMemo(() => buildBrief({ root: root ?? {}, studio: sections.studio, contact: sections.contact, branding: sections.branding, hours: sections.hours, treatments: sections.treatments, prices: sections.prices, team: sections.team, files: sections.files, customer }), [root, sections, customer]);
  const brief = view?.brief ?? localBrief;
  const check = view?.completeness ?? localCompleteness(brief);
  const state = view?.state;
  const versions = [...(view?.versions ?? [])].sort((a, b) => b.version - a.version);
  const current = versions.find((v) => v.version === selected);
  const working = !!busy || state?.status === 'starting' || state?.status === 'building' || (state?.status === 'uncertain' && !!state.project);
  const copy = async (text: string, done = 'Prompt kopiert') => { await navigator.clipboard.writeText(text); toast.success(done); };
  const firstCycle = state?.billing.service_start ? billingCycle(state.billing.service_start, 0) : null;
  const secondCycle = state?.billing.service_start ? billingCycle(state.billing.service_start, 1) : null;

  return (
    <div id="mp-section-website" className="rounded-xl border border-border bg-card p-4 card-glow space-y-5 scroll-mt-24">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="text-sm font-semibold text-foreground flex items-center gap-2"><Globe className="w-4 h-4 text-primary" /> Website</h4>
        <div className="flex items-center gap-2 flex-wrap">
          {state && <Badge variant={state.status === 'built' ? 'default' : state.status === 'failed' || state.status === 'uncertain' ? 'destructive' : 'secondary'}>{STATUS_LABEL[state.status]}</Badge>}
          {view && <Badge variant="outline">{view.config.lovable_connected ? `Lovable verbunden · ${view.config.workspace_name}` : 'Lovable-Verbindung erforderlich'}</Badge>}
        </div>
      </div>

      {serverNote && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
          <span>{serverNote} Datenprüfung und ein kopierbarer Entwurf ohne KI stehen unten bereit; Speichern, KI-Prompt, Verlauf und Lovable-Übergabe werden erst nach der Bereitstellung aktiv.</span>
        </div>
      )}

      {/* 1 Daten prüfen */}
      <section className="space-y-2">
        <div className="flex items-center justify-between text-xs"><span className="font-medium text-foreground">1 · Daten prüfen</span><span className="text-muted-foreground">{check.percent} % vollständig</span></div>
        <Progress value={check.percent} className="h-1.5" />
        {check.missing_required.length > 0
          ? <p className="text-xs text-destructive">Pflichtdaten fehlen: {check.missing_required.join(' · ')}</p>
          : <p className="text-xs text-emerald-500 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Alle Pflichtdaten vorhanden</p>}
        {check.missing_optional.length > 0 && <p className="text-xs text-muted-foreground">Empfohlen: {check.missing_optional.join(' · ')}</p>}
        {brief.from_master.length > 0 && <p className="text-xs text-muted-foreground">Aus dem Kundenstamm ergänzt: {brief.from_master.join(', ')}</p>}
        <p className="text-xs text-muted-foreground">Rechtliche Angaben, die in der Website als „Noch zu ergänzen“ gekennzeichnet werden: {brief.legal.missing.join(' · ')}</p>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setShowData((s) => !s)}>{showData ? 'Datenvorschau ausblenden' : 'Datenvorschau anzeigen'}</Button>
        {showData && <pre className="text-[11px] leading-relaxed bg-muted/40 rounded-lg p-3 max-h-72 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(brief, null, 2)}</pre>}
      </section>

      {/* 2 Zusätze */}
      <section className="space-y-2">
        <label htmlFor="mpw-extras" className="text-xs font-medium text-foreground">2 · Zusätzliche Wünsche vor Prompt-Erstellung (optional)</label>
        <Textarea id="mpw-extras" value={extras} onChange={(e) => setExtras(e.target.value)} maxLength={4000} rows={3} placeholder="z. B. ruhige, helle Anmutung; Schwerpunkt Haarentfernung; Online-Terminbuchung hervorheben" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" disabled={working || !view || !view.config.ai_available} onClick={() => {
            if (!check.ready) { toast.error(`Prompt noch nicht möglich: Bitte ${check.missing_required.join(' · ')} im Mediapaket ergänzen.`); return; }
            run('generate', { action: 'generate', extras }, 'Prompt erstellt und gespeichert');
          }}>
            {busy === 'generate' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}{versions.length ? 'Prompt neu generieren' : 'Prompt generieren'}
          </Button>
          {view && <Button size="sm" variant="outline" disabled={working} onClick={() => run('fallback', { action: 'generate', extras, fallback: true }, 'Entwurf ohne KI gespeichert')}>Entwurf ohne KI speichern</Button>}
          {!view && <Button size="sm" variant="outline" onClick={() => copy(fallbackPrompt(brief, extras))}><Copy className="w-4 h-4 mr-2" />Entwurf ohne KI kopieren</Button>}
        </div>
        {view && !check.ready && <p className="text-xs text-destructive" role="status">KI-Prompt noch nicht möglich: Bitte {check.missing_required.join(' · ')} im Mediapaket ergänzen. Ein Entwurf ohne KI ersetzt diese Pflichtangaben nicht.</p>}
        {view && !view.config.ai_available && <p className="text-xs text-destructive">Die KI-Anbindung ist derzeit nicht verfügbar. Der Entwurf ohne KI bleibt nutzbar.</p>}
      </section>

      {/* 3 Prompt + Verlauf */}
      {versions.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label htmlFor="mpw-prompt" className="text-xs font-medium text-foreground">3 · Lovable-Prompt · Version {current?.version} ({SOURCE_LABEL[current?.source ?? 'ai']})</label>
            <div className="flex gap-2 flex-wrap min-w-0">
              <Button size="sm" variant="outline" onClick={() => copy(draft)}><Copy className="w-4 h-4 mr-2" />Kopieren</Button>
              <Button size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={working || !current || draft === current.prompt || draft.length < 50} onClick={() => run('save', { action: 'save_prompt', prompt: draft, based_on: current!.version }, 'Als neue Version gespeichert')}><Save className="w-4 h-4 mr-2 shrink-0" />Als neue Version speichern</Button>
            </div>
          </div>
          <Textarea id="mpw-prompt" value={draft} onChange={(e) => setDraft(e.target.value)} rows={12} className="font-mono text-xs" />
          <div className="rounded-lg border border-border divide-y divide-border">
            {versions.map((v) => (
              <button key={v.version} type="button" onClick={() => { setSelected(v.version); setDraft(v.prompt); }} className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 hover:bg-muted/40 ${v.version === selected ? 'bg-muted/50' : ''}`}>
                <span className="font-medium text-foreground">Version {v.version} · {SOURCE_LABEL[v.source]}{v.based_on ? ` (aus V${v.based_on})` : ''}{v.change_request ? ' · Änderung' : ''}</span>
                <span className="text-muted-foreground">{date(v.created_at)} · {v.user_id ? names[v.user_id] ?? '…' : 'System'}</span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">Jede Version speichert Datum, Bearbeiter, Zusätze und den Datenstand, aus dem sie entstanden ist.</p>
        </section>
      )}

      {/* 4 Lovable */}
      {view && state && (
        <section className="space-y-2">
          <span className="text-xs font-medium text-foreground">4 · Website in Lovable</span>
          {!view.config.lovable_connected && (
            <p className="text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">{view.config.connection_error ?? `Die automatische Projektanlage ist noch nicht aktiv: Der Zugang zum Workspace „${view.config.workspace_name}“ ist noch nicht autorisiert.`} Ein manuell angelegtes Projekt kann erst nach bestätigtem Workspace-Zugang verknüpft werden.</p>
          )}
          <div className="flex gap-2 flex-wrap items-center">
            <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => {
              // Administrators trigger the real read-only check; everyone else reloads its stored result.
              if (view.connection?.can_check) { setBusy('check'); try { await websiteCall({ action: 'connection' }); } catch (e) { toast.error((e as WebsiteApiError).message); } finally { setBusy(null); } }
              run('load', { action: 'state' });
            }}>Verbindung prüfen</Button>
            {view.connection?.can_manage && !view.config.lovable_connected && <Link className="text-xs text-primary underline" to="/mediapaket/websites">Lovable-Verbindung einrichten</Link>}
            <Button size="sm" className="h-auto min-h-9 whitespace-normal" disabled={working || !versions.length || !view.config.lovable_connected} onClick={() => run('start', { action: 'start', version: selected ?? undefined }, state.project ? 'Änderung an das bestehende Projekt gesendet' : 'Website-Auftrag gestartet')}>
              {busy === 'start' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Globe className="w-4 h-4 mr-2" />}{state.project ? `Version ${selected ?? ''} an bestehendes Projekt senden` : 'Website erstellen'}
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy || !state.message} onClick={() => run('sync', { action: 'sync' })}><RefreshCw className={`w-4 h-4 mr-2 ${busy === 'sync' ? 'animate-spin' : ''}`} />Status aktualisieren</Button>
            {state.project?.editor_url && <a className="text-xs text-primary inline-flex items-center gap-1 underline" href={state.project.editor_url} target="_blank" rel="noopener noreferrer">In Lovable öffnen <ExternalLink className="w-3 h-3" /></a>}
            {state.project?.preview_url && <a className="text-xs text-primary inline-flex items-center gap-1 underline" href={state.project.preview_url} target="_blank" rel="noopener noreferrer">Vorschau <ExternalLink className="w-3 h-3" /></a>}
          </div>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div><dt className="text-muted-foreground">Projekt</dt><dd className="text-foreground break-all">{state.project ? `${state.project.name}${state.project.manual ? ' (manuell verknüpft)' : ''}` : '–'}</dd></div>
            <div><dt className="text-muted-foreground">Projektkennung</dt><dd className="text-foreground break-all">{state.project?.id ?? '–'}</dd></div>
            <div><dt className="text-muted-foreground">Angelegt</dt><dd className="text-foreground">{date(state.project?.created_at)}</dd></div>
            <div><dt className="text-muted-foreground">Letzter Abgleich</dt><dd className="text-foreground">{date(state.last_sync)}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">Bis zu 10 Originalbilder werden beim Start übergeben. Weitere Bilder folgen automatisch am selben Projekt nach bestätigtem Abschluss des vorherigen Schritts. Die Rechnung entsteht erst nach Abschluss aller Bildpakete.</p>
          {!!state.media_pending?.length && <p className="text-xs text-foreground">Noch {state.media_pending.reduce((n, batch) => n + batch.length, 0)} Originalbilder zur Nachlieferung vorgemerkt.</p>}
          {state.last_error && <p className="text-xs text-destructive">Letzte Meldung: {state.last_error}</p>}
          {state.status === 'uncertain' && state.project && <Button size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={!!busy} onClick={() => {
            if (window.confirm('Haben Sie den ungewissen Änderungsauftrag direkt in Lovable geprüft? Diese Bestätigung hebt nur die Sperre auf und sendet nichts erneut.')) run('acknowledge', { action: 'acknowledge_uncertain', checked_in_lovable: true });
          }}>Auftrag in Lovable geprüft – Sperre aufheben</Button>}

          {state.project && (
            <div className="space-y-2 pt-1">
              <label htmlFor="mpw-change" className="text-xs font-medium text-foreground">Änderung anfordern</label>
              <Textarea id="mpw-change" value={change} onChange={(e) => setChange(e.target.value)} rows={2} maxLength={4000} placeholder="Was soll an der bestehenden Website geändert werden?" />
              <Button size="sm" variant="outline" disabled={working || !change.trim() || !view.config.ai_available} onClick={async () => { if (await run('generate', { action: 'generate', extras, change_request: change }, 'Änderungs-Prompt gespeichert – bitte prüfen und senden')) setChange(''); }}>Änderungs-Prompt erstellen</Button>
            </div>
          )}
          {!state.project && (
            <div className="space-y-2 pt-1">
              <span className="text-xs font-medium text-foreground">Notfallweg: von Hand angelegtes Projekt verknüpfen</span>
              <div className="flex gap-2 flex-wrap">
                <Input className="h-8 text-xs max-w-[220px]" placeholder="Lovable-Projektkennung" value={link.project_id} onChange={(e) => setLink({ ...link, project_id: e.target.value.trim() })} />
                <Input className="h-8 text-xs max-w-[320px]" placeholder="https://lovable.dev/projects/…" value={link.editor_url} onChange={(e) => setLink({ ...link, editor_url: e.target.value.trim() })} />
                <Button size="sm" variant="outline" disabled={working || !view.config.lovable_connected || link.project_id.length < 6} onClick={() => run('link', { action: 'link_project', project_id: link.project_id, ...(link.editor_url ? { editor_url: link.editor_url } : {}) }, 'Projekt verknüpft')}>Verknüpfen</Button>
              </div>
              <p className="text-[11px] text-muted-foreground">Ein verknüpftes Projekt gilt nicht automatisch als fertiggestellt; es wird nichts veröffentlicht und keine Domain registriert.</p>
            </div>
          )}
        </section>
      )}

      {/* Adresse unter alix-web.com */}
      {view && state && (
        <section className="space-y-2" aria-label="Adresse der Website">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-medium text-foreground">Website-Domain</span>
            {state.domain && <Badge variant={state.domain.status === 'live' ? 'default' : 'secondary'}>{DOMAIN_LABEL[state.domain.status]}</Badge>}
          </div>
          <div className="space-y-2">
            {!domainEditing ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setDomainDraft(state.domain?.host ?? ''); setDomainEditing(true); }}>Domain ändern</Button> : (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <label htmlFor="mpw-new-domain" className="text-xs font-medium">Neue Domain</label>
                <Input id="mpw-new-domain" value={domainDraft} onChange={(e) => setDomainDraft(e.target.value)} placeholder="z. B. hairlessone.de" disabled={!!busy} />
                <p className="text-xs text-muted-foreground">Ändert nur die Ziel-Adresse dieses Mediapakets. Keine Domainregistrierung, keine Änderung von DNS oder E-Mail. Projekt, Rechnung und Jahresvertrag bleiben unverändert; die neue Adresse muss erneut geprüft werden.</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!!busy || !normalizeWebsiteDomain(domainDraft) || normalizeWebsiteDomain(domainDraft) === state.domain?.host} onClick={async () => {
                    const host = normalizeWebsiteDomain(domainDraft);
                    if (!host || !window.confirm(`Ziel-Domain von ${state.domain?.host ?? 'noch keiner Adresse'} auf ${host} ändern? Die neue Adresse ist zunächst nicht als aktiv bestätigt. DNS, E-Mail und Abrechnung bleiben unverändert.`)) return;
                    if (await run('domain-change', { action: 'domain_change', host, expected_host: state.domain?.host ?? null, confirm: true }, 'Neue Ziel-Domain gespeichert – bitte Verbindung prüfen')) setDomainEditing(false);
                  }}>Domain speichern</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setDomainEditing(false)}>Abbrechen</Button>
                </div>
                {domainDraft && !normalizeWebsiteDomain(domainDraft) && <p className="text-xs text-destructive">Bitte eine gültige Domain ohne Pfad oder Port eingeben.</p>}
              </div>
            )}
          </div>
          {!state.domain ? (
            <div className="flex gap-2 flex-wrap items-center">
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('domain', { action: 'domain_reserve' }, 'Adresse reserviert')}>Adresse reservieren</Button>
              <span className="text-xs text-muted-foreground">Wird aus Studioname und Ort gebildet und beim Start des Website-Auftrags automatisch reserviert.</span>
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div><dt className="text-muted-foreground">Ziel-Adresse (reserviert)</dt>
                  <dd className="text-foreground break-all flex items-center gap-2 flex-wrap">
                    <span data-testid="mpw-domain-host">{state.domain.host}</span>
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => copy(state.domain!.host, 'Adresse kopiert')}><Copy className="w-3.5 h-3.5 mr-1" />Adresse kopieren</Button>
                  </dd></div>
                <div><dt className="text-muted-foreground">Tatsächlich aktive Adresse</dt>
                  <dd className="text-foreground break-all" data-testid="mpw-domain-active">{state.domain.active_url ? <a className="text-primary underline" href={state.domain.active_url} target="_blank" rel="noopener noreferrer">{state.domain.active_url}</a> : 'Noch keine – die Ziel-Adresse ist nicht als live bestätigt'}</dd></div>
                <div><dt className="text-muted-foreground">Lovable-Projekt</dt><dd className="text-foreground break-all">{state.project?.id ?? 'Noch kein Projekt'}</dd></div>
                <div><dt className="text-muted-foreground">Letzte Statusprüfung</dt><dd className="text-foreground">{date(state.domain.checked_at)}</dd></div>
              </dl>
              {state.domain.last_error && <p className="text-xs text-foreground" role="status">{state.domain.last_error}</p>}
              <div className="flex gap-2 flex-wrap items-center">
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('domain', { action: 'domain_check' }, 'Adressstatus geprüft')}><RefreshCw className={`w-4 h-4 mr-2 ${busy === 'domain' ? 'animate-spin' : ''}`} />Adressstatus prüfen</Button>
                {state.project && <a className="text-xs text-primary inline-flex items-center gap-1 underline" href={projectEditorUrl(state.project)} target="_blank" rel="noopener noreferrer">Projekt in Lovable öffnen <ExternalLink className="w-3 h-3" /></a>}
              </div>
              {state.domain.status !== 'live' && (
                <div className="text-xs rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                  <p className="font-medium text-foreground">Verbinden von Hand – Lovable bietet dafür keine automatische Schnittstelle an</p>
                  <ol className="list-decimal pl-4 space-y-0.5 text-muted-foreground">
                    <li>Projekt in Lovable öffnen und veröffentlichen.</li>
                    <li>Dort unter Project Settings → Domains „Connect Domain“ wählen.</li>
                    <li>Die kopierte Adresse einfügen. {state.domain.host.endsWith(`.${WEB_DOMAIN}`) ? `Die DNS-Einträge setzt Lovable für ${WEB_DOMAIN} selbst.` : 'Die angezeigten Einrichtungsschritte für diese Domain befolgen. Bestehende E-Mail-Einträge erhalten.'}</li>
                    <li>Hier „Adressstatus prüfen“ wählen. Der Hintergrundlauf prüft zusätzlich stündlich.</li>
                  </ol>
                  <p className="text-muted-foreground">Bestehende Adressen des Kunden werden nicht umgestellt. Die Adresse gilt erst als live, wenn sie antwortet und nachweislich dieses Projekt zeigt.</p>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* 5 Abrechnung */}
      {view && state && (
        <section className="space-y-1.5">
          <span className="text-xs font-medium text-foreground">5 · Abrechnung: Erstellung Webseite 0,00 € · Jahresgebühr Domain {DOMAIN_FEE_EUR.toFixed(2).replace('.', ',')} € netto zzgl. MwSt. (bei 19 %: {feeAmounts(19).gross.toFixed(2).replace('.', ',')} € brutto)</span>
          {!view.config.billing_active && (
            <p className="text-xs rounded-lg border border-border bg-muted/30 p-3">
              Nicht aktiv – es wird keine Rechnung und keine jährliche Abrechnung erzeugt. Offen: {view.config.billing_blockers.join(' · ')}.
              {firstCycle && secondCycle && <> Vorgesehener Ablauf nach Freischaltung: Erstrechnung {day(firstCycle.due_date)} (Erstellung Webseite 0,00 € + Jahresgebühr Domain), Folgerechnung wird am {day(secondCycle.generate_on)} erzeugt und ist am {day(secondCycle.due_date)} fällig.</>}
            </p>
          )}
          {view.config.billing_active && !view.billing?.contract && (
            <div className="text-xs rounded-lg border border-border bg-muted/30 p-3 space-y-2">
              <p>Sobald Lovable die Website als erfolgreich erstellt meldet, entstehen automatisch genau einmal die Erstrechnung und der Jahresvertrag. Es wird nichts versendet und nichts abgebucht; fehlgeschlagene oder ungeprüfte Aufträge erzeugen keine Rechnung.</p>
              {state.billing.blockers.length > 0 && <p className="text-destructive">Noch keine Rechnung: {state.billing.blockers.join(' · ')}</p>}
              {state.status === 'built' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('billing', { action: 'billing_retry' }, 'Abrechnung geprüft')}>Abrechnung erneut prüfen</Button>}
            </div>
          )}
          {view.config.billing_active && view.billing?.contract && (() => {
            const c = view.billing.contract; const change = (status: string, question: string) => { if (window.confirm(question)) run('billing', { action: 'billing_status', status, confirm: true }, 'Vertrag aktualisiert'); };
            return (
              <div className="text-xs rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant={c.status === 'active' ? 'default' : c.status === 'paused' ? 'secondary' : 'destructive'}>Jahresvertrag: {CONTRACT_LABEL[c.status]}</Badge>
                  <span>Leistungsbeginn {day(c.service_start)}</span>
                  {c.next_generate_on && c.next_due_date && <span>· Nächste Rechnung wird am {day(c.next_generate_on)} erzeugt, fällig am {day(c.next_due_date)}{c.status === 'paused' ? ' (pausiert – keine Erzeugung)' : ''}</span>}
                  {c.ended_on && <span>· Beendet zum {day(c.ended_on)}</span>}
                </div>
                {c.last_error && <p className="text-destructive">Letzter Abrechnungslauf: {c.last_error}</p>}
                <ul className="divide-y divide-border rounded-md border border-border">
                  {view.billing.invoices.map((i) => (
                    <li key={i.id} className="px-2 py-1.5 flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-medium text-foreground">{i.invoice_number ?? 'Ohne Nummer'} · {i.cycle === 0 ? 'Erstrechnung' : 'Jahresrechnung'}</span>
                      <span className="text-muted-foreground">{i.invoice_date ? day(i.invoice_date) : '–'} · fällig {i.due_date ? day(i.due_date) : '–'} · {eur(i.total)} · {i.payment_status ?? '–'}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground">Rechnungen stehen in der Rechnungsliste und den offenen Posten; Versand und Zahlung erfolgen dort von Hand.</p>
                {view.config.can_change_billing && c.status !== 'cancelled' && (
                  <div className="flex gap-2 flex-wrap">
                    {c.status === 'active' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => change('paused', 'Jahresvertrag pausieren? Solange er pausiert ist, wird keine Jahresrechnung erzeugt.')}>Pausieren</Button>}
                    {c.status === 'paused' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => change('active', 'Jahresvertrag fortsetzen? Bereits fällige, noch nicht berechnete Jahre werden beim nächsten Lauf nachgeholt.')}>Fortsetzen</Button>}
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => change('cancelled', 'Jahresvertrag endgültig kündigen? Es werden keine weiteren Jahresrechnungen erzeugt. Das lässt sich nicht rückgängig machen.')}>Kündigen</Button>
                  </div>
                )}
              </div>
            );
          })()}
        </section>
      )}
    </div>
  );
}
