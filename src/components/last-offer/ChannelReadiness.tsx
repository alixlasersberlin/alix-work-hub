import { useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Info, Loader2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loCall } from '@/lib/last-offer/api';
import { CHANNEL_LABEL, CHANNELS, type Channel, type ChannelReadiness as Readiness } from '@/lib/last-offer/rules';

const PLACEHOLDER: Record<Channel, string> = { email: 'name@alix-lasers.com', sms: '+49 …', whatsapp: '+49 …' };

/** Anbieterprüfung, interner Test und Freigabe je Kanal. Ohne bestandene Prüfung lässt der Server keine Freigabe zu. */
export function ChannelReadinessPanel({ state, onChanged }: { state: any; onChanged: () => void }) {
  const s = state.settings;
  const [busy, setBusy] = useState<string | null>(null);
  const [phrase, setPhrase] = useState<Record<string, string>>({});
  const [testPhrase, setTestPhrase] = useState<Record<string, string>>({});
  const [recipients, setRecipients] = useState<Record<string, string>>({ ...(s.test_recipients ?? {}) });
  const [templates, setTemplates] = useState<any[] | null>(null);
  const readiness: Record<Channel, Readiness> | null = state.readiness ?? null;
  const act = async (key: string, action: string, body: Record<string, unknown>, ok: string) => {
    setBusy(key);
    try {
      const r = await loCall(action, body);
      if (r?.templates) setTemplates(r.templates);
      toast.success(ok); onChanged();
    } catch (e: any) { toast.error(e.message); }
    setBusy(null);
  };
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Versandkanäle – Voraussetzungen und Freigabe</h2>
          <p className="text-xs text-muted-foreground">Die Prüfung liest nur Einstellungen bei den Anbietern und sendet nichts. Stand: {s.readiness_at ? new Date(s.readiness_at).toLocaleString('de-DE') : 'noch nicht geprüft'}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act('check', 'readiness', {}, 'Anbieter geprüft.')}>{busy === 'check' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Anbieter jetzt prüfen</Button>
          {s.live_enabled && <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => act('stop', 'settings_update', { live_enabled: false }, 'Produktivversand für alle Kanäle gesperrt.')}>Alle Kanäle sperren</Button>}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {CHANNELS.map((ch) => {
          const r = readiness?.[ch];
          const live = s.live_channels?.[ch] === true;
          return (
            <section key={ch} aria-label={`Kanal ${CHANNEL_LABEL[ch]}`} className="min-w-0 space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">{CHANNEL_LABEL[ch]}</h3>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${live ? 'bg-green-700 text-white' : 'bg-muted text-muted-foreground'}`}>{live ? 'Produktiv freigegeben' : 'Produktiv gesperrt'}</span>
              </div>
              {!r ? <p className="text-xs text-muted-foreground">Noch nicht geprüft – bitte „Anbieter jetzt prüfen“.</p> : (
                <ul className="space-y-1 text-xs">
                  {r.checks.map((c) => (
                    <li key={c.key} className="flex gap-1.5">
                      {c.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" /> : c.blocking ? <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" /> : <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{c.label}:</span> {c.detail}{!c.ok && c.blocking ? ' (blockiert die Freigabe)' : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="space-y-1.5 border-t border-border/60 pt-2">
                <Label className="text-xs">Interner Testempfänger (kein Kunde)</Label>
                <div className="flex gap-1.5">
                  <Input className="h-8" value={recipients[ch] ?? ''} placeholder={PLACEHOLDER[ch]} onChange={(e) => setRecipients({ ...recipients, [ch]: e.target.value })} aria-label={`Testempfänger ${CHANNEL_LABEL[ch]}`} />
                  <Button size="sm" variant="outline" className="h-8" disabled={busy !== null} onClick={() => act(`rec-${ch}`, 'settings_update', { test_recipients: { [ch]: recipients[ch]?.trim() || null } }, 'Testempfänger gespeichert.')}>Speichern</Button>
                </div>
                {s.test_recipients?.[ch] && (
                  <div className="flex gap-1.5">
                    <Input className="h-8" value={testPhrase[ch] ?? ''} placeholder={state.test_send_phrase} onChange={(e) => setTestPhrase({ ...testPhrase, [ch]: e.target.value })} aria-label={`Bestätigung interner Test ${CHANNEL_LABEL[ch]}`} />
                    <Button size="sm" variant="secondary" className="h-8 whitespace-nowrap" disabled={busy !== null || testPhrase[ch] !== state.test_send_phrase} onClick={() => act(`test-${ch}`, 'channel_test_send', { channel: ch, confirm_phrase: testPhrase[ch] }, 'Interner Test gesendet – der Nachweis erscheint nach der Zustellmeldung des Anbieters.')}>Test senden</Button>
                  </div>
                )}
              </div>
              {ch === 'whatsapp' && (
                <div className="space-y-1.5 border-t border-border/60 pt-2 text-xs">
                  <p className="font-medium">Marketing-Vorlage</p>
                  <p className="text-muted-foreground [overflow-wrap:anywhere]">Fester Wortlaut: „{state.wa_template?.body}“</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" className="h-7" disabled={busy !== null} onClick={() => act('tpl', 'wa_templates', {}, 'Vorlagen gelesen.')}>Vorlagen prüfen</Button>
                    <Button size="sm" variant="outline" className="h-7" disabled={busy !== null} onClick={() => { if (window.confirm('Vorlage jetzt zur Prüfung bei WhatsApp einreichen? Es wird keine Nachricht gesendet. Genehmigt ist sie erst nach der Prüfung durch WhatsApp.')) act('tpl-submit', 'wa_template_submit', { confirm: true }, 'Vorlage eingereicht – Prüfung durch WhatsApp steht aus.'); }}>Vorlage einreichen</Button>
                  </div>
                  {templates && (templates.length === 0 ? <p className="text-muted-foreground">Beim Anbieter ist keine Vorlage vorhanden.</p> : (
                    <ul className="space-y-1">{templates.map((t) => (
                      <li key={t.sid} className="flex flex-wrap items-center justify-between gap-1.5"><span>{t.name} · {t.category || 'ohne Kategorie'} · Stand: {t.status}</span>
                        {s.whatsapp_content_sid === t.sid ? <span className="text-muted-foreground">ausgewählt</span> : <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => act('tpl-sel', 'wa_template_select', { sid: t.sid }, 'Vorlage ausgewählt.')}>Auswählen</Button>}</li>
                    ))}</ul>
                  ))}
                </div>
              )}
              <div className="space-y-1.5 border-t border-border/60 pt-2">
                {live ? <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => act(`off-${ch}`, 'channel_live_set', { channel: ch, enabled: false }, `${CHANNEL_LABEL[ch]} gesperrt.`)}>Kanal sperren</Button> : (
                  <>
                    <p className="text-xs text-muted-foreground">{r?.ready ? `Zur Freigabe exakt „${state.live_phrase}“ eingeben.` : 'Freigabe erst möglich, wenn alle blockierenden Punkte erfüllt sind.'}</p>
                    <div className="flex gap-1.5">
                      <Input className="h-8" value={phrase[ch] ?? ''} onChange={(e) => setPhrase({ ...phrase, [ch]: e.target.value })} disabled={!r?.ready} aria-label={`Bestätigung Freigabe ${CHANNEL_LABEL[ch]}`} />
                      <Button size="sm" className="h-8 whitespace-nowrap" disabled={busy !== null || !r?.ready || phrase[ch] !== state.live_phrase} onClick={() => act(`on-${ch}`, 'channel_live_set', { channel: ch, enabled: true, confirm_phrase: phrase[ch] }, `${CHANNEL_LABEL[ch]} für den Produktivversand freigegeben.`)}>Freigeben</Button>
                    </div>
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
