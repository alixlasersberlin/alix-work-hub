/** Umfang, Dateiname und Kopfangaben des Exports der Buchungsliste. Die Zeilen selbst kommen aus provenList. */
export type ExportScope = 'alle' | 'seite';
export const SCOPE_LABEL: Record<ExportScope, string> = { alle: 'Alle gefilterten Buchungen', seite: 'Aktuelle Seite' };

export const berlinDay = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);

/** Dateiname nennt Region, Umfang, Zeilenzahl und Tag – z. B. bankbuchungen_EU_alle-gefilterten_110-zeilen_2026-12-29.csv */
export function exportFileName(o: { region: string; scope: ExportScope; rows: number; ext: string; page?: number; day?: string }): string {
  const scope = o.scope === 'alle' ? 'alle-gefilterten' : `seite-${(o.page ?? 0) + 1}`;
  return `bankbuchungen_${o.region}_${scope}_${o.rows}-zeilen_${o.day ?? berlinDay()}.${o.ext}`;
}

export function csvText(records: Record<string, unknown>[]): string {
  if (!records.length) return '';
  const head = Object.keys(records[0]);
  return [head.join(';'), ...records.map(r => head.map(h => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
}

/** Sichtbarer Filter in Worten, für PDF-Kopf, Excel-Infoblatt und Rückmeldung. */
export function filterSummary(f: { status?: string; direction?: string; account?: string; search?: string; from?: string; to?: string; amountMin?: string; amountMax?: string }): string {
  const parts = [
    f.status && `Status ${f.status === 'einzelpruefung' ? 'Einzelprüfung' : f.status}`,
    f.direction && (f.direction === 'eingang' ? 'nur Eingänge' : 'nur Ausgänge'),
    f.account && `Konto ${f.account}`,
    f.search && `Suche „${f.search}“`,
    (f.from || f.to) && `Zeitraum ${f.from || '…'} bis ${f.to || '…'}`,
    (f.amountMin || f.amountMax) && `Betrag ${f.amountMin || '…'} bis ${f.amountMax || '…'}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'kein Filter';
}
