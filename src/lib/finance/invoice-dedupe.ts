/**
 * Quellenübergreifende Deduplizierung der Rechnungsliste: dieselbe Rechnung kann im regulären Abgleich,
 * bei den periodischen Rechnungen und in den offenen Posten liegen und soll nur einmal erscheinen.
 * Priorität: invoice > recurring > unpaid.
 *
 * Mandantentrennung: Gleiche Rechnungsnummern verschiedener Gesellschaften (belegtes, abweichendes
 * Quellsystem) sind verschiedene Rechnungen und bleiben getrennt. Fehlt die Quelle auf einer Seite,
 * gilt wie bisher die Nummer allein.
 */
type Source = 'invoice' | 'recurring' | 'unpaid';
type Dedupable = { invoice_number?: string | null; source_system?: string | null; source: Source };
const PRIO: Record<Source, number> = { invoice: 0, recurring: 1, unpaid: 2 };
const system = (r: Dedupable) => (r.source_system ?? '').trim().toLowerCase();

export function dedupeInvoiceRows<T extends Dedupable>(rows: readonly T[]): T[] {
  const unnumbered: T[] = [];
  const byNumber = new Map<string, T[]>();
  for (const r of rows) {
    const key = (r.invoice_number ?? '').trim().toLowerCase();
    if (!key) { unnumbered.push(r); continue; }
    const group = byNumber.get(key) ?? [];
    if (!byNumber.has(key)) byNumber.set(key, group);
    const at = group.findIndex((e) => !system(e) || !system(r) || system(e) === system(r));
    if (at < 0) group.push(r);
    else if (PRIO[r.source] < PRIO[group[at].source]) group[at] = r;
  }
  return [...unnumbered, ...[...byNumber.values()].flat()];
}
