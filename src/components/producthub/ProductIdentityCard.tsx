import { Fingerprint, Copy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

/** Zeigt die eine ALIX-Produktkennung des Geräts, die für alle Länder und Webseiten gilt (nur Anzeige). */
export function ProductIdentityCard({ productId, sites }: { productId?: string | null; sites: { code: string; label: string }[] }) {
  const value = (productId ?? '').trim();
  return (
    <section aria-label="Produktkennung" className="border border-border rounded-lg p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Fingerprint className="h-4 w-4 text-primary" />
        <div className="font-medium">Produktkennung · gilt für alle Länder</div>
        {value
          ? <code className="rounded bg-muted px-2 py-1 text-xs font-mono">{value}</code>
          : <span className="text-xs text-muted-foreground">wird beim ersten Speichern automatisch vergeben</span>}
        {value && (
          <Button size="sm" variant="ghost" aria-label="Produktkennung kopieren" onClick={() => {
            navigator.clipboard?.writeText(value).then(() => toast.success('Produktkennung kopiert'), () => toast.error('Kopieren nicht möglich'));
          }}><Copy className="h-4 w-4" /></Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Die Kennung wird automatisch vergeben und einmal am Gerät gespeichert. Alle Webseiten rufen das Gerät unter genau dieser Kennung ab – eine eigene Kennung je Land ist nicht nötig.
      </p>
      {value && sites.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sites.map(site => <Badge key={site.code} variant="outline" className="text-xs">{site.label} · übernommen</Badge>)}
        </div>
      )}
    </section>
  );
}
