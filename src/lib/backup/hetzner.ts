/** Stand der Hetzner-Sicherung für Anzeige und Warnung. Als gesichert gilt nur ein vollständig zurückgelesener Lauf. */
export interface BackupHealth {
  last_verified_at: string | null;
  last_restore: { run_id: string; status: string; finished_at: string | null } | null;
  active: { id: string; status: string; started_at: string; last_progress_at: string; items_total: number; items_done: number; items_failed: number } | null;
  alerts: { kind: string; message: string; created_at: string }[];
  level: 'ok' | 'critical';
}

export type HetznerTone = 'ok' | 'critical' | 'running' | 'unknown';
export interface HetznerSummary { tone: HetznerTone; title: string; lines: string[] }

const MAX_AGE_MS = 24 * 3600_000;
const fmt = (d: string) => new Date(d).toLocaleString('de-DE');

const RESTORE: Record<string, string> = {
  passed: 'bestanden', failed: 'nicht bestanden', running: 'läuft', pending: 'steht an', not_started: 'noch nicht gestartet',
};
const PHASE: Record<string, string> = { inventory: 'Inventur', copying: 'Kopieren und Rücklesen', manifest: 'Abschlussprüfung' };

export function hetznerSummary(h: BackupHealth | null | undefined, now: Date = new Date()): HetznerSummary {
  if (!h) return { tone: 'unknown', title: 'Stand der Hetzner-Sicherung nicht lesbar', lines: [] };
  const last = h.last_verified_at ? new Date(h.last_verified_at).getTime() : NaN;
  const overdue = Number.isNaN(last) || now.getTime() - last > MAX_AGE_MS;
  const lines: string[] = [
    h.last_verified_at ? `Letzte vollständig geprüfte Sicherung: ${fmt(h.last_verified_at)}` : 'Noch keine vollständig geprüfte Sicherung vorhanden.',
  ];
  if (h.last_restore) lines.push(`Wiederherstellungstest: ${RESTORE[h.last_restore.status] ?? h.last_restore.status}${h.last_restore.finished_at ? ` (${fmt(h.last_restore.finished_at)})` : ''}`);
  if (h.active) {
    lines.push(`Laufende Sicherung: ${PHASE[h.active.status] ?? h.active.status}, ${h.active.items_done} von ${h.active.items_total} Einträgen geprüft${h.active.items_failed ? `, ${h.active.items_failed} fehlgeschlagen` : ''}.`);
  }
  for (const a of h.alerts ?? []) lines.push(a.message);
  const critical = h.level === 'critical' || overdue || (h.alerts ?? []).length > 0;
  if (critical) {
    return { tone: 'critical', title: overdue ? 'Keine geprüfte Hetzner-Sicherung in den letzten 24 Stunden' : 'Warnung zur Hetzner-Sicherung', lines };
  }
  if (h.active) return { tone: 'running', title: 'Hetzner-Sicherung läuft', lines };
  return { tone: 'ok', title: 'Hetzner-Sicherung vollständig geprüft', lines };
}

/** Ältere Einträge mit „hetzner_s3:“ stammen aus dem früheren Verfahren ohne Rücklese-Prüfung und gelten als ungeprüft. */
export function locationLabel(location: string | null | undefined): string {
  if (!location) return '–';
  if (/^hetzner_s3:/i.test(location)) return 'Hetzner (ungeprüft, altes Verfahren)';
  if (/hetzner sync partial/i.test(location)) return 'Privater Speicher (Hetzner-Kopie unvollständig)';
  if (/^supabase_storage:/i.test(location)) return 'Privater Speicher';
  return location;
}
