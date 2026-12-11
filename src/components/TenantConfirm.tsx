import { Checkbox } from '@/components/ui/checkbox';
import { Ban, Building2 } from 'lucide-react';
import { isTenantLocked, tenantLabel, TENANT_LOCK_MESSAGE } from '@/lib/tenant-lock';

type Props = {
  /** Quellen des Belegs, des Auftrags und des Kunden. */
  sources: Array<string | null | undefined>;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  /** z. B. „diese Rechnung“ */
  what: string;
  id?: string;
};

/** Zeigt den Mandanten eines neuen Belegs sichtbar an und verlangt eine bewusste Bestätigung. */
export function TenantConfirm({ sources, checked, onCheckedChange, what, id = 'tenant-confirm' }: Props) {
  if (isTenantLocked(...sources)) {
    return (
      <div role="alert" className="flex gap-3 rounded-lg border border-destructive/60 bg-destructive/10 p-3 text-sm">
        <Ban className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <div className="min-w-0">
          <p className="font-semibold text-foreground">Mandant: Alix Austria 🇦🇹 – gesperrt</p>
          <p className="text-muted-foreground">{TENANT_LOCK_MESSAGE}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-primary/40 bg-secondary/40 p-3 text-sm">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <Building2 className="h-4 w-4 shrink-0 text-primary" />
        <span>Mandant: {tenantLabel(...sources)} 🇩🇪 · Aussteller: Alix Lasers GmbH</span>
      </div>
      <label htmlFor={id} className="mt-2 flex cursor-pointer items-start gap-2 text-foreground/90">
        <Checkbox id={id} checked={checked} onCheckedChange={(v) => onCheckedChange(v === true)} className="mt-0.5" />
        <span>Ich bestätige, dass {what} unter diesem Mandanten angelegt wird.</span>
      </label>
    </div>
  );
}
