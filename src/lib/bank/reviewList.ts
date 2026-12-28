/** Prüfliste entfernter Auszugszeilen (bank_audit_log, Aktion „auszugszeile_pruefliste“).
 *  Eine Zeile der Importvorschau gilt als Prüffall, wenn Datum und Bankbetrag einer offenen Listenzeile entsprechen.
 *  Die Kennzeichnung ist nur ein Hinweis: der Import bucht nichts und ändert keine Rechnung. */
export interface ReviewListEntry { datum?: string | null; bankbetrag?: number | string | null; pruefstatus?: string | null; csv_zeile?: number | null }

const key = (date: string | null | undefined, amount: number | string | null | undefined): string | null => {
  const d = String(date ?? '').slice(0, 10);
  const a = Number(amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(a)) return null;
  return `${d}|${a.toFixed(2)}`;
};

export function reviewListMatches(
  rows: { booking_date: string | null; amount: number }[],
  entries: ReviewListEntry[],
): Set<number> {
  const open = new Set<string>();
  for (const e of entries) {
    if (e.pruefstatus && e.pruefstatus !== 'offen') continue;
    const k = key(e.datum, e.bankbetrag);
    if (k) open.add(k);
  }
  const hit = new Set<number>();
  rows.forEach((r, i) => { const k = key(r.booking_date, r.amount); if (k && open.has(k)) hit.add(i); });
  return hit;
}

export const REVIEW_LIST_NOTICE =
  'Diese Datei enthält Zeilen der Prüfliste entfernter Auszugszeilen. Sie werden nur als offene Buchungen zur Prüfung übernommen: keine Verbuchung, keine Wiedereröffnung von Rechnungen, keine Gebühr und keine Mahnung, bis die Einzelprüfung abgeschlossen ist.';
