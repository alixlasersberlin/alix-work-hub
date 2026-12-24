import { Button } from '@/components/ui/button';
import { formatUTC, type SyncStatus } from '@/lib/producthub/marketBulkPrice';
import type { SyncReport } from '@/lib/producthub/marketBulk';

/** Zeigt nur den geprüften Stand des letzten signierten Commerce/DE-Abgleichs; der gezielte Abgleich bleibt eine bewusste Handlung. */
export function MarketSyncStatus({ status, loading, error, sync, onRefresh, onSync }: {
  status?: SyncStatus | null; loading: boolean; error?: string | null; sync: SyncReport | 'running' | null; onRefresh: () => void; onSync: () => void;
}) {
  const faults = status && status.status === 'invalid'
    ? [!status.signature_ok && 'Signatur', !status.hash_ok && 'Prüfsumme', !status.contract_ok && 'Vertrag', !status.manifest_ok && 'Marktfreigabe-Liste'].filter(Boolean).join(', ')
    : '';
  const health = status?.health;
  return <section aria-label="Abgleichstatus" className="space-y-2 rounded-md border border-border p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Signierter Abgleich mit ALIX Commerce (Deutschland)</h3>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" disabled={loading} onClick={onRefresh}>Status aktualisieren</Button>
        <Button size="sm" variant="outline" disabled={sync === 'running'} onClick={onSync}>{sync === 'running' ? 'Abgleich läuft …' : 'Jetzt gezielt abgleichen'}</Button>
      </div>
    </div>
    {loading && <p>Abgleichstatus wird geprüft …</p>}
    {!loading && error && <p role="alert" className="text-destructive">Abgleichstatus nicht abrufbar. Der Exportstand in der Tabelle zeigt deshalb nur den erwarteten Stand.</p>}
    {!loading && !error && status?.status === 'valid' && <p role="status">
      Letzter gültiger Abgleich: Nr. {status.seq} vom {formatUTC(status.issued_at)} · Signatur und Prüfsumme gültig · {status.releases_de} Marktfreigaben Deutschland, davon {status.with_price} mit Preis{typeof status.with_uvp === 'number' ? `, ${status.with_uvp} mit UVP für den Beauty Shop` : ''}{status.beauty_excluded ? `, ${status.beauty_excluded} für Beauty ausgeschlossen` : ''} · {status.products} Geräte im Katalog{status.pinned ? ' · Katalogstand festgehalten' : ''}
    </p>}
    {!loading && !error && status?.status === 'invalid' && <p role="alert" className="text-destructive">Letzter Abgleich Nr. {status.seq ?? '—'} ist nicht gültig ({faults || 'unlesbar'}). Der Exportstand wird nicht daraus übernommen.</p>}
    {!loading && !error && status?.status === 'missing' && <p role="status">Es liegt noch kein signierter Abgleich vor.</p>}
    {!loading && !error && health && <p className="text-muted-foreground">
      Automatischer Abgleich (bestehender Lauf alle 5 Minuten): letzter vollständiger Lauf {formatUTC(health.checked_at)} – {health.fresh ? 'in Ordnung' : health.healthy ? 'älter als 12 Minuten' : 'nicht bestätigt'}.
    </p>}
    {sync && sync !== 'running' && <p role="status">{sync.ok ? `${sync.message} (Versuch ${sync.attempts})` : `Marktabgleich nach ${sync.attempts} Versuchen nicht bestätigt: ${sync.message}`}</p>}
    <p className="text-xs text-muted-foreground">Quelle ist ausschließlich ALIX Work. Der Abgleich schaltet keinen Shop-Checkout frei und erzeugt keine Bestellungen.</p>
  </section>;
}
