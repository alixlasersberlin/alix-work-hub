import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, ShieldCheck, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toDecisionError, type CommerceAction, type CommerceDecisionError } from '@/lib/producthub/commerceDecision';
import type { CommerceRow } from '@/lib/producthub/commerceReadiness';
import { pmComplianceLabel } from '@/lib/produktmaster/config';
import { productStatusLabel } from './ProductHubWorkspace';

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const commerceChannelLabel = (v: string | null) => ({ published: 'Veröffentlicht', not_published: 'Nicht veröffentlicht', draft: 'Entwurf', inactive: 'Inaktiv' }[v ?? ''] ?? (v || '—'));

export type CommerceDecide = (row: CommerceRow, action: CommerceAction, confirm: boolean) => Promise<unknown>;
type Props = {
  row: CommerceRow | null; action: CommerceAction; onClose: () => void;
  decide: CommerceDecide; getAal: () => Promise<string | null>;
  /** Lädt den Zustand frisch vom Server. */
  reload: () => Promise<unknown>;
  /** Startet den vorhandenen Authenticator-Ablauf; fehlt er, bleibt es bei der Meldung. */
  onNeedMfa?: () => void;
};

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 border-b border-border py-1.5 text-sm">
    <dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{children}</dd>
  </div>;
}

export function CommerceReviewDialog({ row, action, onClose, decide, getAal, reload, onNeedMfa }: Props) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CommerceDecisionError | null>(null);
  const productId = row?.product.id ?? null;
  const stamp = `${row?.product.updated_at ?? ''}|${row?.channelUpdatedAt ?? ''}`;
  // Jede Bestätigung gilt nur für genau den angezeigten Stand dieses einen Produkts.
  useEffect(() => { setConfirm(false); }, [productId, action, stamp]);
  useEffect(() => { setFailure(null); }, [productId, action]);
  const aal = useQuery({ queryKey: ['ph-commerce-aal', productId, action], queryFn: getAal, enabled: !!row, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true });
  if (!row) return null;

  const p = row.product, price = row.price, release = action === 'release';
  const mfaOk = aal.data === 'aal2';
  const blocked = release && !row.releasable;
  const canSubmit = confirm && mfaOk && !blocked && !busy;
  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true); setFailure(null);
    try {
      await decide(row, action, true);
      await reload();
      toast.success(release ? `„${p.name || 'Produkt'}“ ist für den ALIX-Commerce-Shop freigegeben.` : `„${p.name || 'Produkt'}“ ist im ALIX-Commerce-Shop gesperrt.`);
      onClose();
    } catch (e) {
      const err = toDecisionError(e);
      setFailure(err); setConfirm(false);
      if (err.authProblem) void aal.refetch();
      if (err.needsReload) await reload().catch(() => undefined);
    } finally { setBusy(false); }
  };

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{release ? 'Shop-Freigabe prüfen' : 'Shop sperren'}</DialogTitle>
        <DialogDescription>
          {release
            ? 'Gilt nur für dieses eine Produkt und nur für den ALIX-Commerce-Shop. Master, Compliance, Preisfreigabe und Webseiten bleiben unverändert.'
            : 'Setzt nur für dieses eine Produkt den Hold im ALIX-Commerce-Shop und nimmt es dort aus der Veröffentlichung. Sonst wird nichts geändert.'}
        </DialogDescription>
      </DialogHeader>

      <dl>
        <Line label="Produkt">{p.name || 'Ohne Namen'}</Line>
        <Line label="Artikelnummer">{p.sku || 'fehlt'}{row.skuDuplicate && <span className="text-destructive"> · mehrfach vergeben</span>}</Line>
        <Line label="Master">{productStatusLabel(p.status || '')}</Line>
        <Line label="Compliance">{row.complianceStatus === null ? 'Kein Datensatz' : pmComplianceLabel(row.complianceStatus)}</Line>
        <Line label="Preisstatus">
          {price.internalValue !== null
            ? `${money.format(price.internalValue)}${price.inputMode ? (price.inputMode === 'net' ? ' netto' : ' brutto') : ''} intern`
            : price.hasInternalPrice ? 'Intern vorhanden, nicht eindeutig fest' : 'Kein DE-Preis'}
          {' · '}{price.isPublic ? 'öffentlich freigegeben' : 'nicht öffentlich'}
        </Line>
        <Line label="Steuer">{price.vatDocumented ? `MwSt. ${price.vatRate} %` : 'MwSt.-Satz fehlt'}</Line>
        <Line label="Kanalstatus">
          {row.hasChannel
            ? `${commerceChannelLabel(row.channelStatus)} / ${commerceChannelLabel(row.channelPublishState)} · ${row.hold ? 'Hold aktiv' : 'kein Hold'}`
            : 'Kein Commerce-Eintrag'}
        </Line>
        <Line label={release ? 'Verkauf nach Freigabe' : 'Verkaufsart'}>
          {row.plannedSalesMode === 'fixed_price'
            ? `Kauf zum Festpreis DE (${price.internalValue !== null ? money.format(price.internalValue) : ''})`
            : <>Auf Anfrage, kein Kauf<span className="block text-xs text-muted-foreground">Grund: {price.reasons.join(' · ')}</span></>}
        </Line>
      </dl>

      {blocked && <div role="alert" className="rounded-md border border-destructive/50 p-3 text-sm">
        <p className="font-medium text-destructive">Freigabe gesperrt</p>
        <ul className="mt-1 list-disc pl-5 text-muted-foreground">{row.releaseBlockers.map(b => <li key={b.code}>{b.text}</li>)}</ul>
      </div>}

      <div className="flex items-start gap-2 text-sm" data-testid="commerce-mfa">
        {mfaOk ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
        <div className="min-w-0 space-y-2">
          {aal.isLoading ? <p className="text-muted-foreground">Zweiter Faktor wird geprüft …</p>
            : mfaOk ? <p>Zweiter Faktor in dieser Sitzung bestätigt.</p>
            : <>
              <p>{aal.isError
                ? 'Der Stand des zweiten Faktors konnte nicht gelesen werden. Ohne bestätigten zweiten Faktor ist keine Entscheidung möglich.'
                : 'Diese Sitzung ist nicht mit der Authenticator-App bestätigt. Der Server nimmt die Entscheidung nur mit bestätigtem zweitem Faktor an; ein SMS-Code reicht dafür nicht.'}</p>
              {onNeedMfa && <Button type="button" size="sm" variant="outline" onClick={onNeedMfa}>Mit Authenticator-Code bestätigen</Button>}
            </>}
        </div>
      </div>

      {!blocked && <label className="flex items-start gap-3 rounded-md border border-border p-3 text-sm">
        <Switch checked={confirm} onCheckedChange={setConfirm} disabled={busy} aria-label="Entscheidung bestätigen" />
        <span>{release
          ? 'Ich habe dieses Produkt geprüft und gebe genau dieses eine Produkt für den ALIX-Commerce-Shop frei.'
          : 'Ich sperre genau dieses eine Produkt im ALIX-Commerce-Shop.'}</span>
      </label>}

      {failure && <div role="alert" className="rounded-md border border-destructive/50 p-3 text-sm text-destructive">
        <p>{failure.message}</p>
        <p className="mt-1 break-all text-xs text-muted-foreground">Meldung des Servers: {failure.code}</p>
      </div>}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button type="button" variant={release ? 'default' : 'destructive'} disabled={!canSubmit} onClick={() => void submit()}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{release ? 'Für den Shop freigeben' : 'Shop sperren'}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
