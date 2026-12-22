import { CLOUD_CHANNELS, CLOUD_LOCALES } from './fields.ts';

export const HEALTH_KEY = 'shadow/health.json';
export const LIVE_HEALTH_KEY = 'health.json';
// Zwei ausgelassene Fünf-Minuten-Läufe plus zwei Minuten Lauf-/Prüfreserve.
export const MAX_HEALTH_AGE_MS = 12 * 60_000;
type Report = { status?: unknown; targets?: unknown };
export type Health = { version: 1; checked_at: string; healthy: boolean };

/** Nur ein vollständig bestätigter Lauf setzt den Gesundheitsnachweis auf grün. */
export function runHealth(report: Report, now: string): Health {
  const targets = Array.isArray(report.targets) ? report.targets : [];
  const healthy = report.status === 'done' && targets.length === CLOUD_CHANNELS.length * CLOUD_LOCALES.length &&
    CLOUD_CHANNELS.every((channel) => CLOUD_LOCALES.every((locale) => {
      const matches = targets.filter((t) => t && typeof t === 'object' && t.channel === channel && t.locale === locale);
      return matches.length === 1 && ['written', 'unchanged', 'pinned'].includes(matches[0].status);
    }));
  return { version: 1, checked_at: now, healthy };
}

/** Fehlend, beschädigt, fehlgeschlagen, zukünftig oder veraltet ist niemals gesund. */
export function healthStatus(raw: Uint8Array | null, now = Date.now()): 200 | 503 {
  try {
    if (!raw) return 503;
    const h = JSON.parse(new TextDecoder().decode(raw));
    const age = now - Date.parse(h.checked_at);
    return h.version === 1 && h.healthy === true && Number.isFinite(age) && age >= 0 && age <= MAX_HEALTH_AGE_MS ? 200 : 503;
  } catch { return 503; }
}