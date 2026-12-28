export const RECIPIENT = 'buchhaltung@alix-operation.de';
export const SOURCE = 'bank-import-notify:v1';
export interface ReviewSummary {
  rows: number; duplicates: number; invalid: number; reviewRows: number;
  returnDebits: number; parserWarnings: number; requiresReview: boolean; partial: boolean;
}
export function hasFindings(s: ReviewSummary): boolean {
  return s.duplicates > 0 || s.invalid > 0 || s.reviewRows > 0 || s.returnDebits > 0 ||
    s.parserWarnings > 0 || s.requiresReview || s.partial;
}
export function notificationText(s: ReviewSummary): string {
  return `Neue Bankimport-Vorschau mit Prüfhinweisen\n\n` +
    `Zeilen: ${s.rows}\nDubletten: ${s.duplicates}\nUngültige Zeilen: ${s.invalid}\n` +
    `Treffer auf der Prüfliste: ${s.reviewRows}\nRückbelastungen zur Prüfung: ${s.returnDebits}\n` +
    `Datei-/Parserhinweise: ${s.parserWarnings}\nDateiprüfung erforderlich: ${s.requiresReview ? 'Ja' : 'Nein'}\n` +
    `Teilauszug erkannt: ${s.partial ? 'Ja' : 'Nein'}\n\n` +
    `Die Zähler stammen aus der Vorschau und sind keine bestätigten Zahlungs- oder Rechnungsabweichungen. ` +
    `Mehrere Hinweise können dieselbe Zeile betreffen.\n` +
    `Bitte die Bankimport-Vorschau in AlixWork prüfen. Kein Import, keine Zahlung, Gebühr oder Mahnung wurde durch diese Nachricht ausgelöst.\n` +
    `https://app.alixwork.de`;
}
export async function eventId(accountId: string, fingerprint: string, s: ReviewSummary): Promise<string> {
  const stable = [SOURCE, accountId, fingerprint, s.rows, s.duplicates, s.invalid, s.reviewRows,
    s.returnDebits, s.parserWarnings, s.requiresReview, s.partial];
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(stable)));
  const h = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export interface NotifyDeps {
  claim(id: string): Promise<boolean>;
  send(id: string, text: string): Promise<{ accepted: boolean; status?: number; details?: string; providerId?: string }>;
  finish(id: string, result: { accepted: boolean; status?: number; details?: string; providerId?: string }): Promise<void>;
  previous?(id: string): Promise<'accepted' | 'unconfirmed'>;
}
export async function notifyReview(id: string, summary: ReviewSummary, deps: NotifyDeps) {
  if (!hasFindings(summary)) return { state: 'no_findings' };
  if (!await deps.claim(id)) return { state: 'already_attempted',
    ...(deps.previous ? { previousState: await deps.previous(id) } : {}) };
  // A reserved occurrence is never retried, even after a timeout or interrupted worker.
  let result: { accepted: boolean; status?: number; details?: string; providerId?: string };
  try { result = await deps.send(id, notificationText(summary)); }
  catch { result = { accepted: false, details: 'Versandergebnis unbestätigt' }; }
  await deps.finish(id, result);
  return { state: result.accepted ? 'accepted' : 'unconfirmed', status: result.status };
}