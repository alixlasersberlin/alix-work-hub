// Einheitliche Mahnreservierung der Versanddienste (finance_dunning_claim / finance_dunning_finish).
// Die Datenbank entscheidet: je Forderung und Stufe höchstens ein Versand im Mindestabstand – über alle Kanäle und Mahnwege,
// dieselbe Rechnung höchstens über einen Mahnweg je 24 Stunden,
// keine Mahnung zu Rechnungen in offener Bank-Einzelprüfung. Ein unklares Ergebnis bleibt reserviert.
type ClaimClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export interface DunningClaimInput {
  scope: string;
  record: string;
  level: string | number;
  channel: 'email' | 'sms' | 'whatsapp' | 'letter';
  automatic: boolean;
  actor?: string | null;
  invoiceIds?: unknown[];
  invoiceNumbers?: unknown[];
}
export type DunningClaimResult =
  | { claimed: true; id: string; idempotencyKey: string }
  | { claimed: false; reason: string; status: number; message: string };

const texts = (list: unknown[] | undefined) =>
  Array.from(new Set((list ?? []).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())));

/** Missing or uncertain reservation state never authorizes a send. */
export async function claimDunning(client: ClaimClient, input: DunningClaimInput): Promise<DunningClaimResult> {
  let data: unknown, error: unknown;
  try {
    ({ data, error } = await client.rpc('finance_dunning_claim', {
      p_scope: input.scope, p_record: input.record, p_level: String(input.level), p_channel: input.channel,
      p_automatic: input.automatic, p_actor: input.actor ?? null,
      p_invoice_ids: texts(input.invoiceIds), p_invoice_numbers: texts(input.invoiceNumbers),
    }));
  } catch { error = 'unavailable'; }
  const row = data as { claimed?: unknown; claim_id?: unknown; idempotency_key?: unknown; reason?: unknown } | null;
  if (error || !row || typeof row.claimed !== 'boolean') {
    return { claimed: false, reason: 'unavailable', status: 503, message: 'Mahnreservierung nicht verfügbar; nichts versendet' };
  }
  if (row.claimed) {
    if (typeof row.claim_id !== 'string' || typeof row.idempotency_key !== 'string') {
      return { claimed: false, reason: 'unavailable', status: 503, message: 'Mahnreservierung nicht verfügbar; nichts versendet' };
    }
    return { claimed: true, id: row.claim_id, idempotencyKey: row.idempotency_key };
  }
  const reason = typeof row.reason === 'string' ? row.reason : 'refused';
  const message = reason === 'review_hold'
    ? 'Rechnung ist wegen offener Bank-Einzelprüfung gesperrt; keine Mahnung'
    : reason === 'other_path'
      ? 'Diese Rechnung wurde in den letzten 24 Stunden bereits über einen anderen Mahnweg gemahnt oder der Versand ist noch unbestätigt; keine zweite Mahnung'
    : reason === 'recent'
      ? 'Diese Mahnstufe wurde für diese Forderung bereits versendet oder ist noch unbestätigt – auch über einen anderen Kanal; kein zweiter Versand'
    : reason === 'no_reservation'
      ? 'Für diese Mahn-SMS liegt keine gültige Reservierung vor; nichts versendet'
      : 'Mahnung nicht reserviert; nichts versendet';
  return { claimed: false, reason, status: reason === 'review_hold' ? 423 : 409, message };
}

/** Closes a claim. A failing close leaves the claim reserved, which is the safe side. */
export async function finishDunning(client: ClaimClient, claimId: string, status: 'sent' | 'failed'): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('finance_dunning_finish', { p_claim_id: claimId, p_status: status });
    return !error && data === true;
  } catch { return false; }
}

/** Only an explicit refusal proves that nothing left the building; timeouts, conflicts and server errors stay uncertain. */
export function sendExplicitlyRejected(status: unknown): boolean {
  const s = Number(status);
  return Number.isInteger(s) && s >= 400 && s < 500 && s !== 408 && s !== 409;
}

export async function assertInvoiceReviewAllowed(client: ClaimClient, invoiceIds: unknown[], invoiceNumbers: unknown[] = []): Promise<{ allowed: true } | { allowed: false; status: number; message: string }> {
  let data: unknown, error: unknown;
  try { ({ data, error } = await client.rpc('bank_invoice_review_hold', { p_invoice_ids: texts(invoiceIds), p_invoice_numbers: texts(invoiceNumbers) })); }
  catch { error = 'unavailable'; }
  if (error || typeof data !== 'boolean') return { allowed: false, status: 503, message: 'Bank-Einzelprüfung nicht prüfbar; nichts versendet' };
  if (data) return { allowed: false, status: 423, message: 'Rechnung ist wegen offener Bank-Einzelprüfung gesperrt; keine Mahnung' };
  return { allowed: true };
}
