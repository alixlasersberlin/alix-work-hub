import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Send, ShieldCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { loCall } from '@/lib/last-offer/api';
import { CHANNELS, CHANNEL_LABEL, PLACEHOLDERS, TEXT_LIMIT, type Channel } from '@/lib/last-offer/rules';
import type { LoOffer } from '@/lib/last-offer/view';

type Tpl = Record<Channel, { subject?: string; body: string }>;
type Prepared = { channel: Channel; gate: { ok: boolean; reason?: string; recipient: string | null }; error: string | null; body: string; subject: string | null };
type Result = { lo: string; channel: Channel; status: string; error?: string | null };
const RESULT_LABEL: Record<string, string> = { accepted: 'vom Anbieter angenommen', failed: 'Fehler', unknown: 'unklar – nicht erneut senden', blocked: 'gesperrt', duplicate: 'bereits gesendet', invalid: 'Text ungültig', rejected: 'abgelehnt' };

export function SendDialog({ open, onClose, los, templates, liveEnabled, onDone }: { open: boolean; onClose: () => void; los: LoOffer[]; templates: Tpl; liveEnabled: boolean; onDone: () => void }) {
  const isTest = los[0]?.is_test !== false;
  const [chosen, setChosen] = useState<Record<Channel, boolean>>({ email: true, whatsapp: false, sms: false });
  const [texts, setTexts] = useState<Tpl>(templates);
  const [sample, setSample] = useState('');
  const [checks, setChecks] = useState<Record<string, Prepared[]>>({});
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<Result[] | null>(null);
  const [proof, setProof] = useState({ basis: 'angebotsanfrage', evidence: '', openTracking: false });

  useEffect(() => { if (open) { setTexts(templates); setChecks({}); setConfirmed(false); setResults(null); setProgress(0); setSample(los[0]?.id ?? ''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const channels = CHANNELS.filter((c) => chosen[c]);
  const payload = () => channels.map((c) => ({ channel: c, body: texts[c].body, ...(c === 'email' ? { subject: texts.email.subject } : {}) }));

  const runCheck = async () => {
    if (!channels.length) { toast.error('Bitte mindestens einen Kanal wählen.'); return; }
    setChecking(true); setConfirmed(false);
    const next: Record<string, Prepared[]> = {};
    try {
      for (const lo of los) next[lo.id] = (await loCall('send_preview', { id: lo.id, channels: payload() })).channels;
      setChecks(next);
    } catch (e: any) { toast.error(e.message); }
    setChecking(false);
  };

  const summary = useMemo(() => channels.map((c) => {
    const all = los.map((l) => checks[l.id]?.find((p) => p.channel === c)).filter(Boolean) as Prepared[];
    return { channel: c, ready: all.filter((p) => p.gate.ok && !p.error).length, blocked: all.filter((p) => !p.gate.ok || p.error), total: all.length };
  }), [checks, channels.join(','), los]); // eslint-disable-line react-hooks/exhaustive-deps
  const checked = los.length > 0 && los.every((l) => checks[l.id]);
  const ready = summary.reduce((s, x) => s + x.ready, 0);
  const missingProof = los.flatMap((l) => (checks[l.id] ?? []).filter((p) => !p.gate.ok && /Nachweis/.test(p.gate.reason ?? '') && p.gate.recipient).map((p) => ({ customer_id: l.customer_id, channel: p.channel, contact: p.gate.recipient! })));

  /** Sagt in einem Satz, welcher Schritt vor dem Versand noch fehlt. */
  const blocker = sending ? null
    : !checked ? 'Nächster Schritt: „Vorschau und Prüfung“ anklicken. Nach jeder Änderung an Text oder Kanal ist die Prüfung erneut nötig.'
    : ready === 0 && missingProof.length > 0 ? 'Versand gesperrt: Für den Empfänger fehlt der Nachweis der zulässigen Ansprache. Bitte oben Grundlage wählen, Fundstelle eintragen und „Nachweis speichern“ anklicken.'
    : ready === 0 ? 'Versand gesperrt: Kein Kanal ist versandbereit. Der Grund steht oben im Prüfergebnis.'
    : !confirmed ? 'Nächster Schritt: den Haken bei „Ich habe Texte und Empfänger geprüft …“ setzen.'
    : null;

  const saveProof = async () => {
    if (proof.evidence.trim().length < 5) { toast.error('Bitte den Nachweis beschreiben (mindestens 5 Zeichen).'); return; }
    try {
      const r = await loCall('permission_set', { test: isTest, entries: missingProof.map((m) => ({ ...m, basis: proof.basis, evidence: proof.evidence.trim(), open_tracking: m.channel === 'email' && proof.basis === 'einwilligung' && proof.openTracking })) });
      toast.success(`${r.saved} Nachweis(e) gespeichert.`);
      if (r.errors?.length) toast.error(r.errors.slice(0, 3).join('; '));
      await runCheck();
    } catch (e: any) { toast.error(e.message); }
  };

  const send = async () => {
    setSending(true);
    const out: Result[] = [];
    for (let i = 0; i < los.length; i++) {
      const lo = los[i];
      try {
        const r = await loCall('send', { id: lo.id, confirm: true, channels: payload() });
        for (const x of r.results) out.push({ lo: lo.lo_number, channel: x.channel, status: x.status, error: x.error });
      } catch (e: any) {
        // Antwort unklar: nichts automatisch wiederholen. Der gespeicherte Stand zeigt, was wirklich geschah.
        for (const c of channels) out.push({ lo: lo.lo_number, channel: c, status: 'unknown', error: `${e.message} – bitte Stand in der Liste prüfen` });
      }
      setProgress(i + 1);
    }
    setResults(out); setSending(false); onDone();
  };

  const sampleRows = checks[sample] ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !sending) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Sonderangebote versenden · {los.length} {los.length === 1 ? 'Kunde' : 'Kunden'}</DialogTitle>
          <DialogDescription>
            {isTest ? 'Testbereich: Es wird garantiert kein Versandanbieter aufgerufen. Alle Ergebnisse sind simuliert.' : liveEnabled ? 'Produktivversand: Nachrichten gehen an echte Kunden.' : 'Produktivversand ist noch nicht freigegeben – der Versand wird gesperrt.'}
          </DialogDescription>
        </DialogHeader>

        {results ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">Ergebnis je Kunde und Kanal</p>
            <div className="max-h-80 overflow-y-auto rounded-md border border-border">
              <table className="w-full text-xs">
                <tbody>
                  {results.map((r, i) => (
                    <tr key={i} className="border-b border-border/50">
                      <td className="p-2">{r.lo}</td><td className="p-2">{CHANNEL_LABEL[r.channel]}</td>
                      <td className="p-2" style={{ color: r.status === 'accepted' ? '#eab308' : r.status === 'blocked' || r.status === 'duplicate' ? '#9ca3af' : '#ef4444' }}>{RESULT_LABEL[r.status] ?? r.status}</td>
                      <td className="p-2 text-muted-foreground">{r.error ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <DialogFooter><Button onClick={onClose}>Schließen</Button></DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4">
              {CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={chosen[c]} onCheckedChange={(v) => { setChosen({ ...chosen, [c]: v === true }); setChecks({}); setConfirmed(false); }} disabled={sending} />
                  {CHANNEL_LABEL[c]}
                </label>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">Platzhalter: {PLACEHOLDERS.map((p) => `{{${p}}}`).join(' ')}</p>
            {channels.map((c) => (
              <div key={c} className="space-y-1.5 rounded-md border border-border p-3">
                <Label className="text-xs font-semibold">{CHANNEL_LABEL[c]}{c === 'email' ? ' · mit PDF im Anhang' : ' · mit geschütztem Link'}</Label>
                {c === 'email' && <Input value={texts.email.subject ?? ''} maxLength={200} onChange={(e) => { setTexts({ ...texts, email: { ...texts.email, subject: e.target.value } }); setChecks({}); }} aria-label="Betreff" />}
                <Textarea rows={c === 'email' ? 9 : 4} value={texts[c].body} maxLength={TEXT_LIMIT[c] + 400} onChange={(e) => { setTexts({ ...texts, [c]: { ...texts[c], body: e.target.value } }); setChecks({}); }} aria-label={`Text ${CHANNEL_LABEL[c]}`} />
              </div>
            ))}

            <Button variant={checked ? 'outline' : 'default'} onClick={runCheck} disabled={checking || sending}>
              {checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />} Vorschau und Prüfung
            </Button>

            {checked && (
              <div className="space-y-3 rounded-md border border-border p-3 text-sm">
                {summary.map((s) => (
                  <div key={s.channel}>
                    <span className="font-medium">{CHANNEL_LABEL[s.channel]}:</span> {s.ready} von {s.total} versandbereit
                    {s.blocked.length > 0 && (
                      <ul className="ml-4 list-disc text-xs text-muted-foreground">
                        {[...new Set(s.blocked.map((b) => b.error ?? b.gate.reason))].map((r) => <li key={r}>{s.blocked.filter((b) => (b.error ?? b.gate.reason) === r).length}× {r}</li>)}
                      </ul>
                    )}
                  </div>
                ))}
                {missingProof.length > 0 && (
                  <div className="space-y-2 rounded-md bg-muted/40 p-3">
                    <p className="text-xs font-medium">Nachweis der zulässigen Ansprache für {missingProof.length} Kontakt(e) erfassen</p>
                    <Select value={proof.basis} onValueChange={(v) => setProof({ ...proof, basis: v })}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="einwilligung">Ausdrückliche Einwilligung liegt vor</SelectItem>
                        <SelectItem value="angebotsanfrage">Kunde hat das Angebot selbst angefragt</SelectItem>
                        <SelectItem value="bestandskunde">Bestandskunde, ähnliche Leistung, kein Widerspruch</SelectItem>
                      </SelectContent>
                    </Select>
                    <Textarea rows={2} placeholder="Wo ist der Nachweis dokumentiert? (z. B. Anfrage vom …, Einwilligung vom …)" value={proof.evidence} onChange={(e) => setProof({ ...proof, evidence: e.target.value })} />
                    {proof.basis === 'einwilligung' && missingProof.some((m) => m.channel === 'email') && (
                      <label className="flex items-start gap-2 text-xs">
                        <Checkbox checked={proof.openTracking} onCheckedChange={(v) => setProof({ ...proof, openTracking: v === true })} />
                        <span>Die dokumentierte Einwilligung umfasst ausdrücklich die Erfassung, ob die E-Mail geöffnet wurde. Ohne diesen Haken wird kein Öffnungssignal erfasst.</span>
                      </label>
                    )}
                    <Button size="sm" variant="secondary" onClick={saveProof}>Nachweis speichern</Button>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Select value={sample} onValueChange={setSample}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Vorschau für Kunde" /></SelectTrigger>
                    <SelectContent>{los.map((l) => <SelectItem key={l.id} value={l.id}>{l.lo_number} · {l.customer_name}</SelectItem>)}</SelectContent>
                  </Select>
                  {sampleRows.map((p) => (
                    <div key={p.channel} className="rounded-md bg-muted/40 p-2 text-xs">
                      <div className="mb-1 font-medium">{CHANNEL_LABEL[p.channel]} → {p.gate.recipient ?? 'kein Empfänger'} {p.gate.ok && !p.error ? '' : `· gesperrt: ${p.error ?? p.gate.reason}`}</div>
                      {p.subject && <div className="mb-1 font-medium">{p.subject}</div>}
                      <pre className="whitespace-pre-wrap font-sans [overflow-wrap:anywhere]">{p.body}</pre>
                    </div>
                  ))}
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} disabled={ready === 0 || sending} />
                  <span>Ich habe Texte und Empfänger geprüft und gebe den Versand von {ready} Nachricht(en) frei{isTest ? ' (Test, simuliert)' : ''}.</span>
                </label>
              </div>
            )}
            {sending && <p className="text-sm text-muted-foreground">Versand läuft: {progress} von {los.length} …</p>}
            {blocker && <p role="status" data-testid="send-blocker" className="rounded-md border border-primary/40 bg-primary/10 p-3 text-sm font-medium text-foreground">{blocker}</p>}
            <DialogFooter>
              <Button variant="ghost" onClick={onClose} disabled={sending}>Abbrechen</Button>
              <Button onClick={send} disabled={!checked || !confirmed || sending || ready === 0}>
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} Jetzt senden
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
