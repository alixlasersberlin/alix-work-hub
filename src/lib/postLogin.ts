/**
 * Post-Login-Steuerung: Nach einem normalen Login öffnet sich der
 * Startbildschirm (/home) mit der Auswahl des Arbeitsbereichs. Gemerkte
 * Rücksprungziele (Vertriebsportal) bleiben erhalten; das gilt auf allen Adressen.
 * Die frühere Willkommens-Seite (/willkommen) bleibt direkt aufrufbar.
 */
import { pendingSalesReturn } from '@/lib/sales/portal-navigation';
const KEY = 'alix_force_welcome';

export function postLoginTarget(): string {
  const salesTarget = pendingSalesReturn();
  if (salesTarget) return salesTarget;
  // Eigentümerentscheid 28.12.2026: auch auf app.alixwork.de führt die normale
  // Anmeldung auf den Startbildschirm. Der Teamkalender bleibt über
  // /esc/kalender und die Auftragsverwaltung erreichbar.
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
