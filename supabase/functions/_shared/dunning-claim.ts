// Einheitliche Mahnreservierung der Versanddienste (finance_dunning_claim / finance_dunning_finish).
// Die Datenbank entscheidet: je Forderung und Stufe höchstens ein Versand im Mindestabstand – über alle Kanäle und Mahnwege,
// wobei die Stufe über die Einstellung ihres Mahnwegs auf eine feste Stufe abgebildet wird (finance_dunning_level:
// Mahnwesen/OP Light 1–4 = Zahlungserinnerung, 1./2./Letzte Mahnung = Inkasso reminder_friendly, dunning_1–3),
// eine nicht auflösbare Stufe oder Forderung wird nicht versendet,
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
    : reason === 'level_unclear'
      ? 'Die Mahnstufe ist für diesen Mahnweg nicht eindeutig bestimmbar; bitte klären – nichts versendet'
    : reason === 'claim_unclear'
      ? 'Die gemahnte Rechnung ist nicht eindeutig bestimmbar; bitte klären – nichts versendet'
      : 'Mahnung nicht reserviert; nichts versendet';
  return { claimed: false, reason, status: reason === 'review_hold' ? 423 : 409, message };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// deno-lint-ignore no-explicit-any
type TableClient = { from: (table: string) => any };

/** A reminder mail requested by a signed-in user counts as already reserved only when it names an open reservation
 *  of that same user that is at most 15 minutes old: the „Offene Posten Light“ reservation behind its send key, or the
 *  central claim a server sender made before forwarding. Anything else must reserve centrally before sending. */
export async function hasOpenReservation(client: TableClient, input: { sendKey?: unknown; claimId?: unknown; userId?: string | null; recipient?: unknown; invoiceNumbers?: unknown[] }): Promise<boolean> {
  try {
    if (!input.userId) return false;
    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const opLight = typeof input.sendKey === 'string' ? input.sendKey.match(/^op-light-dunning-(.+)$/) : null;
    if (opLight && UUID.test(opLight[1])) {
      const { data, error } = await client.from('op_light_dunning_log').select('id,recipient_email')
        .eq('id', opLight[1]).eq('send_status', 'claimed').eq('sent_by', input.userId).gte('sent_at', since).maybeSingle();
      return !error && !!data && String(data.recipient_email ?? '').trim().toLowerCase() === String(input.recipient ?? '').trim().toLowerCase();
    }
    if (typeof input.claimId === 'string' && UUID.test(input.claimId)) {
      const { data, error } = await client.from('audit_logs').select('id,user_id,details')
        .eq('id', input.claimId).eq('action', 'dunning_claim').eq('module', 'finance').gte('created_at', since).maybeSingle();
      if (error || !data || data.user_id !== input.userId) return false;
      const tokens = new Set<string>(Array.isArray(data.details?.invoice_tokens) ? data.details.invoice_tokens : []);
      const numbers = texts(input.invoiceNumbers);
      if (!numbers.length || !numbers.every((n) => tokens.has(n.toUpperCase()))) return false;
      const { data: done, error: doneError } = await client.from('audit_logs').select('id')
        .eq('action', 'dunning_claim_result').eq('module', 'finance').eq('record_id', input.claimId).limit(1);
      return !doneError && Array.isArray(done) && done.length === 0;
    }
  } catch { /* unknown state never counts as reserved */ }
  return false;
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
