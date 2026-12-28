/** Reservierung einer Mahnung vor dem Versand (fibu_light_claim_dunning / fibu_light_finish_dunning).
 *  Der Server entscheidet; diese Helfer übersetzen nur das Ergebnis und stufen Versandfehler ein. */
export interface DunningClaim {
  claimed: boolean;
  claim_id?: string;
  idempotency_key?: string;
  reason?: 'recent' | 'paid' | 'invalid' | 'handed_over' | 'case_active' | 'plan_active' | 'review_hold' | 'other_path' | string;
  last_at?: string;
  interval_hours?: number;
}

export const UNCONFIRMED_SEND_NOTICE =
  'Versandergebnis unbestätigt – die Mahnung bleibt gesperrt und wird nicht automatisch erneut gesendet. Bitte zuerst im Postausgang prüfen.';

export function claimRefusalMessage(claim: DunningClaim | null | undefined): string {
  switch (claim?.reason) {
    case 'recent': {
      const at = claim.last_at ? new Date(claim.last_at) : null;
      const when = at && !Number.isNaN(at.getTime()) ? ` (zuletzt ${at.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })})` : '';
      return `Diese Mahnstufe wurde für die Rechnung bereits versendet oder ist noch unbestätigt${when} – auch über einen anderen Kanal kein zweiter Versand.`;
    }
    case 'other_path': return 'Diese Rechnung wurde in den letzten 24 Stunden bereits über einen anderen Mahnweg gemahnt oder der Versand ist noch unbestätigt – keine zweite Mahnung.';
    case 'paid': return 'Rechnung ist inzwischen bezahlt – keine Mahnung.';
    case 'invalid': return 'Rechnung ist ein Entwurf oder storniert – keine Mahnung.';
    case 'handed_over': return 'Forderung ist abgegeben – keine Mahnung.';
    case 'case_active': return 'Klärung / Mahnsperre aktiv – keine Mahnung.';
    case 'plan_active': return 'Ratenplan läuft und wird eingehalten – keine Mahnung.';
    case 'review_hold': return 'Rechnung ist wegen offener Bank-Einzelprüfung (Rücklastschrift oder Auszugszeile der Prüfliste) gesperrt – keine Mahnung.';
    default: return 'Mahnung konnte nicht reserviert werden – nichts versendet.';
  }
}

/** Nur eine ausdrückliche Ablehnung (Antwort mit Fehlerstatus 4xx oder gemeldeter Fehler) gilt als sicher nicht versendet.
 *  Netzabbruch, Zeitüberschreitung und Serverfehler sind unklar: die Reservierung bleibt bestehen. */
export function isExplicitSendFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { explicitRejection?: boolean; context?: { status?: number } };
  if (e.explicitRejection === true) return true;
  const status = Number(e.context?.status);
  return Number.isFinite(status) && status >= 400 && status < 500;
}

export class SendRejected extends Error {
  explicitRejection = true as const;
}

export function sendStatusLabel(status: string | null | undefined): string {
  if (status === 'sent') return 'versendet';
  if (status === 'claimed') return 'Versand unbestätigt';
  if (status === 'failed') return 'fehlgeschlagen';
  return status ?? '—';
}

/** Antwort des SMS-Dienstes: nur eine ausdrücklich gemeldete Ablehnung gilt als nicht versendet;
 *  die Meldung „Versandergebnis nicht bestätigt“ bleibt unklar und hält die Reservierung. */
export function smsResultIsExplicitFailure(data: unknown): boolean {
  const error = (data as { error?: unknown } | null)?.error;
  if (!error) return false;
  return !(typeof error === 'string' && /nicht bestätigt/i.test(error));
}
