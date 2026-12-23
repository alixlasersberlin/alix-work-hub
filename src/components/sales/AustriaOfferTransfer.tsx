import { Button } from '@/components/ui/button';

export function AustriaOfferTransfer({ onPrepare, disabled }: { onPrepare: () => void; disabled?: boolean }) {
  return <div className="rounded-lg border border-border bg-card p-4 space-y-3">
    <p className="text-sm text-muted-foreground">Für diesen Kunden können Sie bewusst einen neuen Vorgang unter Alix Deutschland vorbereiten. Dafür wird ein separater deutscher Kunde angelegt. Austria-Kunde und bisherige Angebote und Belege bleiben unverändert. Prüfen Sie vorher, ob bereits ein deutscher Kunde existiert.</p>
    <Button type="button" variant="outline" disabled={disabled} onClick={onPrepare}>Neuen deutschen Vorgang vorbereiten</Button>
  </div>;
}