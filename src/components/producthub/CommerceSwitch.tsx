import { useEffect, useState, type ComponentType } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  runCommerceSwitchBulk, switchCommerce, switchSummary, toSwitchError,
  type SwitchDeps, type SwitchItem, type SwitchReport,
} from '@/lib/producthub/commerceSwitch';

export type CommerceMfaDialog = ComponentType<{ open: boolean; onClose: () => void; onSuccess: () => void; purpose: string; reason?: string }>;
const MFA_PURPOSE = 'commerce_channel_review';
const MFA_REASON = 'Für den ALIX-Commerce-Schalter bitte mit dem 6-stelligen Authenticator-Code bestätigen.';

type SwitchProps = {
  productId: string; name: string; on: boolean;
  /** Ohne Anbindung (kein Super Admin) wird der Schalter nur angezeigt. */
  deps?: SwitchDeps; MfaDialog?: CommerceMfaDialog;
  onChanged?: (enabled: boolean) => void; showLabel?: boolean;
};

/** Schalter „ALIX Commerce“ je Gerät: grün = an, grau = aus. Der Server prüft Super Admin und zweiten Faktor. */
export function CommerceSwitch({ productId, name, on, deps, MfaDialog, onChanged, showLabel }: SwitchProps) {
  const [value, setValue] = useState(on);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<boolean | null>(null); // wartet auf den zweiten Faktor
  useEffect(() => { setValue(on); }, [on]);

  const change = async (next: boolean, afterMfa = false) => {
    if (!deps || busy) return;
    setBusy(true); setError(null);
    try {
      await switchCommerce(deps, productId, next);
      setValue(next);
      onChanged?.(next);
    } catch (e) {
      const err = toSwitchError(e);
      if (err.authProblem && MfaDialog && !afterMfa) setPending(next);
      else setError(err.message);
    } finally { setBusy(false); }
  };

  return <span className="inline-flex flex-col gap-1" onClick={e => e.stopPropagation()}>
    <span className="inline-flex items-center gap-2">
      <Switch aria-label={`ALIX Commerce für ${name}`} checked={value} disabled={!deps || busy}
        title={!deps ? 'Umschalten nur durch Super Admin' : value ? 'Im Shop – ausschalten' : 'Nicht im Shop – einschalten'}
        className="data-[state=checked]:bg-success" onCheckedChange={next => void change(next)} />
      {showLabel && <span className="text-xs font-medium">ALIX Commerce</span>}
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
    </span>
    {error && <span role="alert" className="max-w-[16rem] break-words text-xs text-destructive">{error}</span>}
    {MfaDialog && pending !== null && <MfaDialog open purpose={MFA_PURPOSE} reason={MFA_REASON}
      onClose={() => setPending(null)} onSuccess={() => { const next = pending; setPending(null); void change(next, true); }} />}
  </span>;
}

type BulkProps = {
  enabled: boolean; items: SwitchItem[]; deps: SwitchDeps; MfaDialog?: CommerceMfaDialog;
  onClose: () => void; onDone?: () => void;
};

/** Sammelaktion „Alle Geräte an/aus“: zeigt Anzahl und Liste, läuft erst nach Bestätigung und berichtet je Gerät. */
export function CommerceSwitchBulkDialog({ enabled, items, deps, MfaDialog, onClose, onDone }: BulkProps) {
  const [list] = useState(items); // Stand beim Öffnen
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<SwitchReport | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [mfaOpen, setMfaOpen] = useState(false);
  const busy = progress !== null && !report;
  const verb = enabled ? 'einschalten' : 'ausschalten';

  const run = async (afterMfa = false) => {
    if (busy || report || !list.length) return;
    setFailure(null); setProgress([0, list.length]);
    try {
      setReport(await runCommerceSwitchBulk(list, enabled, deps, (done, total) => setProgress([done, total])));
      onDone?.();
    } catch (e) {
      const err = toSwitchError(e);
      setProgress(null);
      if (err.authProblem && MfaDialog && !afterMfa) setMfaOpen(true); else setFailure(err.message);
    }
  };

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" onEscapeKeyDown={e => { if (busy) e.preventDefault(); }} onInteractOutside={e => { if (busy) e.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>ALIX Commerce: alle Geräte {verb}</DialogTitle>
        <DialogDescription>
          {enabled
            ? 'Die Geräte erscheinen danach im Shop – ohne festen öffentlichen Preis mit „Preis auf Anfrage“. Kaufen bleibt ausgeschaltet. Webseiten, Preise und andere Kanäle bleiben unverändert.'
            : 'Die Geräte werden aus dem Shop genommen. Webseiten, Preise und andere Kanäle bleiben unverändert.'}
          {' '}Jede Änderung wird je Gerät einzeln geprüft und protokolliert.
        </DialogDescription>
      </DialogHeader>
      {!report && <>
        <p className="text-sm font-medium" data-testid="commerce-switch-bulk-count">{list.length} {list.length === 1 ? 'Gerät ist' : 'Geräte sind'} betroffen</p>
        {list.length > 0
          ? <ul aria-label="Betroffene Geräte" className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
            {list.map(item => <li key={item.id} className="flex justify-between gap-3 px-3 py-1.5"><span className="min-w-0 break-words">{item.name}</span><span className="shrink-0 text-muted-foreground">{item.sku || 'ohne Artikelnummer'}</span></li>)}
          </ul>
          : <p className="text-sm text-muted-foreground">Alle Geräte der aktuellen Auswahl stehen bereits auf „{enabled ? 'an' : 'aus'}“.</p>}
        {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Gerät {progress![0]} von {progress![1]} …</p>}
        {failure && <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />{failure}</p>}
      </>}
      {report && <div className="space-y-3 text-sm">
        <p className="font-medium" data-testid="commerce-switch-bulk-result">{switchSummary(report)}</p>
        {report.stoppedBy && <p role="alert" className="text-destructive">Der Lauf wurde abgebrochen, weil der Server die Änderung grundsätzlich abgelehnt hat.</p>}
        {report.skipped.length > 0 && <ul aria-label="Übersprungene Geräte" className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {report.skipped.map(s => <li key={s.id} className="px-3 py-1.5"><span className="font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.reason}</span></li>)}
        </ul>}
      </div>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>{report ? 'Schließen' : 'Abbrechen'}</Button>
        {!report && <Button disabled={busy || !list.length} variant={enabled ? 'default' : 'destructive'} onClick={() => void run()}>
          {list.length} {list.length === 1 ? 'Gerät' : 'Geräte'} {verb}
        </Button>}
      </DialogFooter>
      {MfaDialog && mfaOpen && <MfaDialog open purpose={MFA_PURPOSE} reason={MFA_REASON}
        onClose={() => setMfaOpen(false)} onSuccess={() => { setMfaOpen(false); void run(true); }} />}
    </DialogContent>
  </Dialog>;
}
