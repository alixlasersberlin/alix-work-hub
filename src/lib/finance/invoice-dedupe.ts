/**
 * Quellenübergreifende Deduplizierung der Rechnungsliste: dieselbe Rechnung kann im regulären Abgleich,
 * bei den periodischen Rechnungen und in den offenen Posten liegen und soll nur einmal erscheinen.
 * Priorität: invoice > recurring > unpaid.
 *
 * Mandantentrennung: Gleiche Rechnungsnummern verschiedener Gesellschaften (belegter, abweichender
 * Mandant, sonst belegtes, abweichendes Quellsystem) sind verschiedene Rechnungen und bleiben getrennt.
 * Lässt sich die Gesellschaft auf einer Seite nicht bestimmen, gilt wie bisher die Nummer allein.
 */
type Source = 'invoice' | 'recurring' | 'unpaid';
type Dedupable = { invoice_number?: string | null; source_system?: string | null; tenant_id?: string | null; source: Source };
const PRIO: Record<Source, number> = { invoice: 0, recurring: 1, unpaid: 2 };
const system = (r: Dedupable) => (r.source_system ?? '').trim().toLowerCase();
const tenant = (r: Dedupable) => (r.tenant_id ?? '').trim().toLowerCase();
const sameCompany = (a: Dedupable, b: Dedupable) =>
  tenant(a) && tenant(b) ? tenant(a) === tenant(b) : !system(a) || !system(b) || system(a) === system(b);

export function dedupeInvoiceRows<T extends Dedupable>(rows: readonly T[]): T[] {
  const unnumbered: T[] = [];
  const byNumber = new Map<string, T[]>();
  for (const r of rows) {
    const key = (r.invoice_number ?? '').trim().toLowerCase();
    if (!key) { unnumbered.push(r); continue; }
    const group = byNumber.get(key) ?? [];
    if (!byNumber.has(key)) byNumber.set(key, group);
    const at = group.findIndex((e) => sameCompany(e, r));
    if (at < 0) group.push(r);
    else if (PRIO[r.source] < PRIO[group[at].source]) group[at] = r;
  }
  return [...unnumbered, ...[...byNumber.values()].flat()];
}
