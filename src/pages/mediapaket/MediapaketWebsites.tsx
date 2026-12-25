import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Globe, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { websiteCall, type WebsiteApiError, type WebsiteContract, type WebsiteOverview } from '@/lib/mediapaket/website-api';
import { DOMAIN_FEE_EUR, feeAmounts } from '@/lib/mediapaket/website';

const DOMAIN_STATUS: Record<string, string> = { reserved: 'reserviert, nicht verbunden', connecting: 'wird verbunden', reachable: 'antwortet, Zuordnung unbestätigt', live: 'live' };
const STATUS: Record<string, string> = { active: 'Aktiv', paused: 'Pausiert', cancelled: 'Gekündigt' };
const day = (s?: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('.') : '–');
const when = (s?: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Lovable wurde autorisiert und die Verbindung zum Workspace ist geprüft.' },
  stored_unverified: { ok: false, text: 'Die Autorisierung wurde gespeichert, aber die Prüfung des Workspace ist fehlgeschlagen. Details stehen unten.' },
  denied: { ok: false, text: 'Die Autorisierung wurde bei Lovable abgelehnt. Es wurde nichts gespeichert.' },
  invalid_state: { ok: false, text: 'Die Autorisierung ist abgelaufen oder wurde bereits verwendet. Bitte neu starten.' },
  exchange_failed: { ok: false, text: 'Lovable hat die Autorisierung nicht bestätigt. Bitte Client-ID, Client-Secret, Rückleitungsadresse und Scopes prüfen.' },
  not_configured: { ok: false, text: 'Client-ID und Client-Secret sind noch nicht hinterlegt.' },
};
const SCOPES = ['offline', 'projects:read', 'projects:write', 'workspaces:read', 'workspaces:write'];

export default function MediapaketWebsites() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const result = params.get('lovable');
  const { data, isLoading, error } = useQuery({ queryKey: ['mediapaket-website-overview'], queryFn: () => websiteCall<WebsiteOverview>({ action: 'overview' }) });
  useEffect(() => { if (result && RESULT[result]) (RESULT[result].ok ? toast.success : toast.error)(RESULT[result].text); }, [result]);

  const act = async (name: string, body: Record<string, unknown>, ok?: string) => {
    setBusy(name);
    try { const r = await websiteCall<any>(body); if (ok) toast.success(ok); await qc.invalidateQueries({ queryKey: ['mediapaket-website-overview'] }); return r; }
    catch (e) { toast.error((e as WebsiteApiError).message); return null; }
    finally { setBusy(null); }
  };
  const copy = async (text: string) => { await navigator.clipboard.writeText(text); toast.success('Kopiert'); };
  const change = (c: WebsiteContract, status: string, question: string) => { if (window.confirm(question)) act(`c-${c.id}`, { action: 'billing_status', mp_id: c.media_package_id, status, confirm: true }, 'Vertrag aktualisiert'); };
  const conn = data?.connection;

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-6xl mx-auto">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-foreground flex items-center gap-2"><Globe className="w-5 h-5 text-primary" /> Mediapaket-Websites</h1>
        <p className="text-sm text-muted-foreground">Lovable-Verbindung und Jahresverträge „Jahresgebühr Domain“ ({DOMAIN_FEE_EUR.toFixed(2).replace('.', ',')} € netto zzgl. MwSt., bei 19 % {feeAmounts(19).gross.toFixed(2).replace('.', ',')} € brutto).</p>
      </header>
      {result && RESULT[result] && (
        <div className={`rounded-lg border p-3 text-sm flex gap-2 ${RESULT[result].ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-amber-500/40 bg-amber-500/10'}`}>
          {RESULT[result].ok ? <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" /> : <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />}
          <span className="flex-1">{RESULT[result].text}</span>
          <button type="button" className="text-xs underline" onClick={() => setParams((p) => { p.delete('lovable'); return p; }, { replace: true })}>Schließen</button>
        </div>
      )}
      {isLoading && <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Wird geladen …</p>}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}

      {data && conn && (
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-foreground">Lovable-Verbindung · Workspace „{data.workspace_name}“</h2>
            <Badge variant={conn.connected ? 'default' : 'destructive'}>{conn.connected ? 'Verbunden und geprüft' : 'Nicht verbunden'}</Badge>
          </div>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div><dt className="text-muted-foreground">Verfahren</dt><dd className="text-foreground">{conn.method === 'oauth' ? 'Administrator-Autorisierung' : conn.method === 'api_key' ? 'Workspace-Schlüssel' : '–'}</dd></div>
            <div><dt className="text-muted-foreground">Autorisiert am</dt><dd className="text-foreground">{when(conn.authorized_at)}</dd></div>
            <div><dt className="text-muted-foreground">Letzte Prüfung</dt><dd className="text-foreground">{when(conn.last_checked_at)}</dd></div>
            <div><dt className="text-muted-foreground">Erfolgreich geprüft</dt><dd className="text-foreground">{when(conn.verified_at)}</dd></div>
          </dl>
          {!conn.connected && <p className="text-xs text-destructive">{conn.last_error ?? 'Die Verbindung wurde noch nicht erfolgreich geprüft. Website-Aufträge bleiben gesperrt.'}</p>}
          <div className="flex gap-2 flex-wrap items-center">
            {conn.can_check && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act('check', { action: 'connection' })}><RefreshCw className={`w-4 h-4 mr-2 ${busy === 'check' ? 'animate-spin' : ''}`} />Verbindung jetzt prüfen</Button>}
            {conn.can_manage && conn.oauth_configured && !authorizeUrl && <Button size="sm" disabled={!!busy} onClick={async () => { const r = await act('oauth', { action: 'oauth_start' }); if (r?.authorize_url) setAuthorizeUrl(r.authorize_url); }}>{conn.oauth_authorized ? 'Neu autorisieren' : 'Autorisierung vorbereiten'}</Button>}
            {authorizeUrl && <a className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground" href={authorizeUrl} rel="noopener noreferrer">Bei Lovable anmelden und freigeben <ExternalLink className="w-3 h-3" /></a>}
            {conn.can_manage && conn.oauth_authorized && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { if (window.confirm('Lovable-Verbindung trennen? Website-Aufträge und der automatische Statusabgleich sind danach gesperrt, bis neu autorisiert wird.')) { setAuthorizeUrl(null); act('disconnect', { action: 'oauth_disconnect', confirm: true }, 'Verbindung getrennt'); } }}>Verbindung trennen</Button>}
          </div>
          {authorizeUrl && <p className="text-xs text-muted-foreground">Der Freigabelink gilt 10 Minuten und nur einmal. Bitte mit dem Lovable-Konto anmelden, das Zugriff auf „{data.workspace_name}“ hat.</p>}
          {conn.can_manage && !conn.connected && (
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-2">
              <p className="font-medium text-foreground">Einmalige Einrichtung (nur Super Admin)</p>
              <ol className="list-decimal pl-4 space-y-1.5">
                <li>In Lovable den Workspace „{data.workspace_name}“ wählen → Einstellungen → Build → Developer → OAuth clients → „New OAuth client“, Typ <strong>Web server</strong>.</li>
                <li>Als Redirect URI genau diese Adresse eintragen: <code className="break-all">{conn.redirect_uri}</code> <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => copy(conn.redirect_uri ?? '')}><Copy className="w-3 h-3" />kopieren</button></li>
                <li>Scopes auswählen: {SCOPES.map((s) => <code key={s} className="mr-1">{s}</code>)}</li>
                <li>Client-ID und Client-Secret nicht in den Chat schreiben, sondern in AlixWork unter Projekteinstellungen → Secrets speichern als <code>MEDIAPAKET_LOVABLE_OAUTH_CLIENT_ID</code> und <code>MEDIAPAKET_LOVABLE_OAUTH_CLIENT_SECRET</code>. {conn.oauth_configured ? <span className="text-emerald-500">Beide sind hinterlegt.</span> : <span className="text-destructive">Noch nicht hinterlegt.</span>}</li>
                <li>Danach hier „Autorisierung vorbereiten“ wählen und bei Lovable freigeben. Erst nach erfolgreicher Prüfung werden Website-Aufträge freigeschaltet.</li>
              </ol>
            </div>
          )}
        </section>
      )}

      {data && (
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Jahresverträge ({data.contracts.length})</h2>
          <p className="text-xs text-muted-foreground">Die Erstrechnung entsteht mit der bestätigten Fertigstellung, jede Jahresrechnung 10 Kalendertage vor dem Jahrestag. Rechnungen stehen in der Rechnungsliste und den offenen Posten; es wird nichts automatisch versendet oder abgebucht. Diese Verträge laufen nicht über den Monatslauf.</p>
          {data.contracts.length === 0 ? <p className="text-sm text-muted-foreground">Noch kein Jahresvertrag vorhanden.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3">Kunde</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Adresse</th><th className="py-2 pr-3">Leistungsbeginn</th><th className="py-2 pr-3">Berechnete Jahre</th><th className="py-2 pr-3">Nächste Erzeugung</th><th className="py-2 pr-3">Nächste Fälligkeit</th><th className="py-2 pr-3">Hinweis</th><th className="py-2">Aktion</th>
                </tr></thead>
                <tbody>
                  {data.contracts.map((c) => (
                    <tr key={c.id} className="border-b border-border/60 align-top">
                      <td className="py-2 pr-3 text-foreground">{c.order_id ? <Link className="underline" to={`/auftraege/${c.order_id}`}>{c.customer_name}</Link> : c.customer_name}</td>
                      <td className="py-2 pr-3"><Badge variant={c.status === 'active' ? 'default' : c.status === 'paused' ? 'secondary' : 'destructive'}>{STATUS[c.status]}</Badge></td>
                      <td className="py-2 pr-3 break-all">{c.domain ? <>{c.domain.host}<br /><span className="text-muted-foreground">{DOMAIN_STATUS[c.domain.status]}</span></> : '–'}</td>
                      <td className="py-2 pr-3">{day(c.service_start)}</td>
                      <td className="py-2 pr-3">{c.billed_cycles.length}</td>
                      <td className="py-2 pr-3">{c.status === 'paused' ? 'pausiert' : day(c.next_generate_on)}</td>
                      <td className="py-2 pr-3">{day(c.next_due_date)}</td>
                      <td className="py-2 pr-3 text-destructive">{c.last_error ?? ''}</td>
                      <td className="py-2">
                        {data.can_change && c.status !== 'cancelled' && (
                          <div className="flex gap-1 flex-wrap">
                            {c.status === 'active' && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => change(c, 'paused', 'Jahresvertrag pausieren? Solange er pausiert ist, wird keine Jahresrechnung erzeugt.')}>Pausieren</Button>}
                            {c.status === 'paused' && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => change(c, 'active', 'Jahresvertrag fortsetzen? Bereits fällige, noch nicht berechnete Jahre werden beim nächsten Lauf nachgeholt.')}>Fortsetzen</Button>}
                            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => change(c, 'cancelled', 'Jahresvertrag endgültig kündigen? Das lässt sich nicht rückgängig machen.')}>Kündigen</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
