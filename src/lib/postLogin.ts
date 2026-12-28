/**
 * Post-Login-Steuerung: Nach einem normalen Login öffnet sich der
 * Startbildschirm (/home) mit der Auswahl des Arbeitsbereichs. Gemerkte
 * Rücksprungziele (Vertriebsportal) und der Kalender-Einstieg bleiben erhalten.
 * Die frühere Willkommens-Seite (/willkommen) bleibt direkt aufrufbar.
 */
import { pendingSalesReturn } from '@/lib/sales/portal-navigation';
const KEY = 'alix_force_welcome';

export function postLoginTarget(): string {
  const salesTarget = pendingSalesReturn();
  if (salesTarget) return salesTarget;
  if (typeof window !== 'undefined' && window.location.hostname === 'app.alixwork.de') {
    return '/esc/kalender';
  }
  return '/home';
}

export function markPostLogin() {
  try {
    if (postLoginTarget() === '/willkommen') sessionStorage.setItem(KEY, '1');
  } catch { /* ignore */ }
}

export function hasPendingWelcome(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function clearPendingWelcome() {
  try {
    sessionStorage.removeItem(KEY);
  } catch { /* ignore */ }
}
