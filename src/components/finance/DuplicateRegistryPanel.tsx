import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { loadDuplicateRegistry, reviewReasonText, type DuplicateLink } from '@/lib/finance/invoiceDuplicates';

type Info = { id: string; invoice_number: string | null; customer_name: string | null; total: number | null; balance: number | null; currency: string | null };
const COLS = 'id,invoice_number,customer_name,total,balance,currency';

async function invoiceInfo(table: 'zoho_invoices' | 'zoho_recurring_invoices', ids: string[]): Promise<Map<string, Info>> {
  const out = new Map<string, Info>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await (supabase.from(table as any) as any).select(COLS).in('id', ids.slice(i, i + 100));
    if (error) throw new Error('Rechnungen zum Dublettenverzeichnis sind nicht lesbar.');
    for (const r of (data ?? []) as Info[]) out.set(String(r.id), r);
  }
  return out;
}

/** Liest Verzeichnis und Belege nur lesend; die Original-Dublette kommt bewusst aus der Originaltabelle. */
export async function loadDuplicateOverview() {
  const links = await loadDuplicateRegistry();
  const dupIds = [...new Set(links.map((l) => String(l.duplicate_recurring_id)))];
  const canIds = [...new Set(links.map((l) => l.canonical_invoice_id).filter(Boolean).map(String))];
  const [originals, standard, recurring] = await Promise.all([
    invoiceInfo('zoho_recurring_invoices', dupIds),
    invoiceInfo('zoho_invoices', canIds),
    invoiceInfo('zoho_recurring_invoices', canIds),
  ]);
  return links.map((link) => ({
    link,
    original: originals.get(String(link.duplicate_recurring_id)) ?? null,
    canonical: (link.canonical_invoice_id && (standard.get(String(link.canonical_invoice_id)) ?? recurring.get(String(link.canonical_invoice_id)))) || null,
  }));
}

const money = (v: number | null | undefined, c?: string | null) =>
  v == null ? '–' : new Intl.NumberFormat('de-DE', { style: 'currency', currency: c || 'EUR' }).format(Number(v));

/** Nachvollziehbarkeit für Super Admin: führende Rechnung ↔ erhaltene Original-Dublette. Keine Aktion. */
export default function DuplicateRegistryPanel() {
  const query = useQuery({ queryKey: ['invoice-duplicate-registry'], queryFn: loadDuplicateOverview });
  const rows = query.data ?? [];
  const review = rows.filter((r) => r.link.requires_review).length;
  return (
    <section className="border rounded-md p-3 text-sm space-y-2" aria-label="Registrierte Rechnungsdubletten">
      <h2 className="font-semibold">Registrierte Rechnungsdubletten</h2>
      <p className="text-muted-foreground">
        Die Original-Dublette bleibt unverändert erhalten und erscheint nicht mehr als offener Posten. Maßgeblich ist die führende Rechnung.
        Diese Übersicht ist nur lesend: Hier wird nichts gebucht, umgebucht, gemahnt oder gelöscht.
      </p>
      {query.isPending && <p role="status">Dublettenverzeichnis wird geladen …</p>}
      {query.isError && <p role="alert">{(query.error as Error).message}</p>}
      {query.isSuccess && (
        <>
          <p>{rows.length} registrierte Dubletten · {review} mit Prüfpflicht</p>
          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left border-b">
                    <th className="p-2">Führende Rechnung</th><th className="p-2">Erhaltene Original-Dublette</th>
                    <th className="p-2">Quelle</th><th className="p-2">Prüfung</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ link, original, canonical }: { link: DuplicateLink; original: Info | null; canonical: Info | null }) => (
                    <tr key={link.duplicate_recurring_id} className="border-b align-top">
                      <td className="p-2">
                        {canonical?.invoice_number ?? '–'}
                        <p className="text-xs text-muted-foreground">{canonical?.customer_name ?? 'nicht lesbar'} · offen {money(canonical?.balance, canonical?.currency)}</p>
                      </td>
                      <td className="p-2">
                        {original?.invoice_number ?? '–'}
                        <p className="text-xs text-muted-foreground">Original erhalten · {money(original?.total, original?.currency)} · Kennung {link.duplicate_recurring_id}</p>
                      </td>
                      <td className="p-2">
                        {link.source_system ?? '–'}
                        <p className="text-xs text-muted-foreground">Zoho {link.zoho_invoice_id ?? '–'}{link.source_export_sha256 ? ` · Export ${link.source_export_sha256.slice(0, 12)}…` : ''}</p>
                      </td>
                      <td className="p-2">
                        {link.requires_review ? 'Prüfpflicht – führende Rechnung gesperrt' : 'keine Abweichung'}
                        {link.requires_review && <p className="text-xs text-muted-foreground">{reviewReasonText(link.review_reasons) || 'Grund nicht angegeben'}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
