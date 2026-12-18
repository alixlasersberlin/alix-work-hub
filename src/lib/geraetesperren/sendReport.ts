// Versandbericht der Kundenmitteilungen aus den Gerätesperren.
// Jeder Versandlauf schreibt nur anfügende Ereignisse (Start, Ergebnis je Kunde, Ende) ins
// revisionssichere Finanzprotokoll. Der Bericht wird daraus berechnet, damit auch ein mitten
// im Lauf abgebrochener Versand vollständig nachvollziehbar bleibt.
export const SEND_REPORT_MODULE = 'geraetesperren_versand';
export const SEND_ACTION = { start: 'versand_start', result: 'versand_ergebnis', end: 'versand_ende' } as const;
// Ohne neues Ereignis in dieser Zeit gilt ein Lauf ohne Abschluss als abgebrochen.
export const RUNNING_GRACE_MS = 3 * 60 * 1000;

export type SendChannel = 'email' | 'sms';
export type RunRecipient = { key: string; name: string; address: string; invoices: string[]; total: number; ref?: string };
export type SendEvent = { action: string; created_at: string; user_id?: string | null; new_data: any };
export type MailLogEntry = { source_id: string; status: string; error?: string | null };

export type RowStatus = 'sent' | 'failed' | 'skipped' | 'uncertain' | 'not_attempted' | 'pending';
export type ReportRow = RunRecipient & { status: RowStatus; detail: string; at: string | null };
export type RunState = 'complete' | 'stopped' | 'aborted' | 'running';
export type SendReport = {
  runId: string;
  channel: SendChannel;
  startedAt: string;
  endedAt: string | null;
  userId: string | null;
  subject: string;
  text: string;
  state: RunState;
  rows: ReportRow[];
  notSelected: RunRecipient[];
  counts: Record<RowStatus, number>;
};

export const ROW_STATUS_LABEL: Record<RowStatus, string> = {
  sent: 'Gesendet',
  failed: 'Fehlgeschlagen',
  skipped: 'Übersprungen',
  uncertain: 'Unbestätigt',
  not_attempted: 'Nicht versucht',
  pending: 'Ausstehend',
};
export const RUN_STATE_LABEL: Record<RunState, string> = {
  complete: 'Abgeschlossen',
  stopped: 'Angehalten',
  aborted: 'Abgebrochen',
  running: 'Läuft',
};

export function buildSendReports(events: SendEvent[], mailLog: MailLogEntry[] = [], now = Date.now()): SendReport[] {
  const logByRef = new Map(mailLog.map((l) => [l.source_id, l]));
  const runs = new Map<string, SendEvent[]>();
  for (const e of events) {
    const id = e.new_data?.run_id;
    if (!id) continue;
    runs.set(id, [...(runs.get(id) ?? []), e]);
  }
  const reports: SendReport[] = [];
  for (const [runId, list] of runs) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const start = list.find((e) => e.action === SEND_ACTION.start);
    if (!start) continue;
    const end = list.find((e) => e.action === SEND_ACTION.end);
    const results = new Map<string, SendEvent>();
    for (const e of list) if (e.action === SEND_ACTION.result) results.set(String(e.new_data.key), e);
    const last = Date.parse(list[list.length - 1].created_at);
    const state: RunState = end
      ? (end.new_data?.reason === 'complete' ? 'complete' : 'stopped')
      : now - last > RUNNING_GRACE_MS ? 'aborted' : 'running';
    const channel: SendChannel = start.new_data.channel === 'sms' ? 'sms' : 'email';
    const missing = channel === 'sms' ? 'Keine Telefonnummer hinterlegt' : 'Keine E-Mail-Adresse hinterlegt';

    let firstOpenSeen = false;
    const rows: ReportRow[] = (start.new_data.recipients ?? []).map((r: RunRecipient): ReportRow => {
      if (!r.address) return { ...r, status: 'skipped', detail: missing, at: null };
      const res = results.get(String(r.key));
      if (res) {
        const d = res.new_data;
        if (d.status === 'sent') return { ...r, status: 'sent', detail: d.plain ? 'Über den Ersatzweg ohne Priorität und Lesebestätigung' : 'Vom Versanddienst angenommen', at: res.created_at };
        return { ...r, status: 'failed', detail: d.error || 'Unbekannter Fehler', at: res.created_at };
      }
      const log = r.ref ? logByRef.get(r.ref) : undefined;
      if (log) {
        return log.status === 'sent'
          ? { ...r, status: 'sent', detail: 'Laut Versandprotokoll angenommen, Ergebnis im Bericht fehlte', at: null }
          : { ...r, status: 'failed', detail: log.error || 'Laut Versandprotokoll fehlgeschlagen', at: null };
      }
      if (state === 'running') return { ...r, status: 'pending', detail: 'Versand läuft noch', at: null };
      // Der erste Kunde ohne Ergebnis kann beim Abbruch gerade in Arbeit gewesen sein.
      if (!firstOpenSeen) {
        firstOpenSeen = true;
        return { ...r, status: 'uncertain', detail: 'Beim Abbruch möglicherweise in Arbeit – kein Ergebnis gespeichert. Nicht ungeprüft erneut senden.', at: null };
      }
      return { ...r, status: 'not_attempted', detail: 'Versand endete vor diesem Kunden', at: null };
    });

    const counts: Record<RowStatus, number> = { sent: 0, failed: 0, skipped: 0, uncertain: 0, not_attempted: 0, pending: 0 };
    for (const r of rows) counts[r.status]++;
    reports.push({
      runId, channel, state, rows, counts,
      startedAt: start.created_at,
      endedAt: end?.created_at ?? null,
      userId: start.user_id ?? null,
      subject: start.new_data.subject ?? '',
      text: start.new_data.text ?? '',
      notSelected: start.new_data.not_selected ?? [],
    });
  }
  return reports.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function sendReportCsv(r: SendReport): string {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Kunde', r.channel === 'sms' ? 'Telefon' : 'E-Mail', 'Rechnungen', 'Betrag', 'Status', 'Hinweis', 'Zeitpunkt'].map(cell).join(';')];
  for (const x of r.rows) lines.push([x.name, x.address, x.invoices.join(', '), x.total.toFixed(2).replace('.', ','), ROW_STATUS_LABEL[x.status], x.detail, x.at ?? ''].map(cell).join(';'));
  for (const x of r.notSelected) lines.push([x.name, x.address, x.invoices.join(', '), x.total.toFixed(2).replace('.', ','), 'Nicht ausgewählt', 'Im Versandfenster abgewählt', ''].map(cell).join(';'));
  return '\uFEFF' + lines.join('\r\n');
}
