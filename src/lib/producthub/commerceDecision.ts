/**
 * ALIX Commerce – ausdrückliche Einzelentscheidung je Produkt (Shop freigeben / Shop sperren).
 * Einziger Schreibweg des Cockpits: genau ein Aufruf der serverseitig geprüften Funktion.
 * Die Zeitstempel stammen unverändert aus den angezeigten Daten; der Server entscheidet endgültig.
 */
import type { CommerceRow } from './commerceReadiness';

export const COMMERCE_REVIEW_FUNCTION = 'alix_commerce_channel_review_v2';
export type CommerceAction = 'release' | 'hold';

export const DECISION_MESSAGES: Record<string, string> = {
  verified_super_admin_required: 'Abgelehnt: Diese Entscheidung darf nur ein angemeldeter Super Admin treffen, dessen Sitzung mit der Authenticator-App (zweiter Faktor) bestätigt ist.',
  confirmation_required: 'Die ausdrückliche Bestätigung für dieses Produkt fehlt.',
  stale_product_review: 'Das Produkt wurde seit dem Laden geändert. Die Daten wurden neu geladen – bitte erneut prüfen und bestätigen.',
  stale_channel_review: 'Der Commerce-Eintrag wurde seit dem Laden geändert. Die Daten wurden neu geladen – bitte erneut prüfen und bestätigen.',
  master_not_published: 'Das Produkt ist im Master nicht veröffentlicht. Eine Shop-Freigabe ist nicht möglich.',
  compliance_approval_required: 'Die Compliance ist für dieses Produkt nicht freigegeben. Eine Shop-Freigabe ist nicht möglich.',
  duplicate_sku_review_required: 'Die Artikelnummer ist mehrfach vergeben. Bitte zuerst bereinigen; eine Shop-Freigabe ist nicht möglich.',
  other_channel_activation_requires_review: 'Die Webseiten-Aktivierung im Product Hub ist nicht ausgeschaltet. Solange das so ist, nimmt der Server keine Commerce-Entscheidung an. Andere Kanäle wurden nicht berührt.',
  product_not_found: 'Das Produkt wurde nicht mehr gefunden. Die Daten wurden neu geladen.',
};
const STALE = new Set(['stale_product_review', 'stale_channel_review']);
const NO_RELOAD = new Set(['verified_super_admin_required', 'confirmation_required']);

export class CommerceDecisionError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(DECISION_MESSAGES[code] ?? `Die Entscheidung wurde nicht gespeichert${detail ? `: ${detail}` : '.'}`);
    this.name = 'CommerceDecisionError';
    this.code = code;
  }
  get stale() { return STALE.has(this.code); }
  /** Nach diesen Fehlern passt der angezeigte Stand nicht mehr zum Server und wird neu geladen. */
  get needsReload() { return !NO_RELOAD.has(this.code); }
  get authProblem() { return this.code === 'verified_super_admin_required'; }
}

export function toDecisionError(error: unknown): CommerceDecisionError {
  if (error instanceof CommerceDecisionError) return error;
  const text = String((error as any)?.message ?? error ?? '');
  const code = Object.keys(DECISION_MESSAGES).find(key => text.includes(key));
  if (code) return new CommerceDecisionError(code);
  // Fehlende Berechtigung meldet die Datenbank auch ohne eigenen Text mit 42501.
  if ((error as any)?.code === '42501') return new CommerceDecisionError('verified_super_admin_required');
  return new CommerceDecisionError('unknown', text || undefined);
}

export type CommerceDecisionArgs = {
  p_product_id: string; p_action: CommerceAction; p_expected_updated_at: string;
  p_expected_channel_updated_at: string | null; p_confirm: true;
};

/** Baut die Aufrufwerte ausschließlich aus der angezeigten Zeile; ohne Bestätigung oder bei Sperrgrund entsteht kein Aufruf. */
export function decisionArgs(row: CommerceRow, action: CommerceAction, confirm: boolean): CommerceDecisionArgs {
  if (confirm !== true || (action !== 'release' && action !== 'hold')) throw new CommerceDecisionError('confirmation_required');
  if (action === 'release' && !row.releasable) throw new CommerceDecisionError(row.releaseBlockers[0].code);
  if (!row.product.updated_at) throw new CommerceDecisionError('stale_product_review');
  if (row.hasChannel && !row.channelUpdatedAt) throw new CommerceDecisionError('stale_channel_review');
  return {
    p_product_id: row.product.id, p_action: action, p_expected_updated_at: row.product.updated_at,
    p_expected_channel_updated_at: row.hasChannel ? row.channelUpdatedAt : null, p_confirm: true,
  };
}

type DecisionClient = { rpc: (name: string, args: CommerceDecisionArgs) => PromiseLike<{ data: unknown; error: unknown }> };

export async function submitCommerceDecision(client: DecisionClient, row: CommerceRow, action: CommerceAction, confirm: boolean) {
  const args = decisionArgs(row, action, confirm);
  const { data, error } = await client.rpc(COMMERCE_REVIEW_FUNCTION, args);
  if (error) throw toDecisionError(error);
  return data;
}

type AalClient = { auth: { mfa: { getAuthenticatorAssuranceLevel: () => PromiseLike<{ data: { currentLevel?: string | null } | null; error: unknown }> } } };

/** Sicherheitsstufe der aktuellen Sitzung; nur „aal2“ erfüllt die Serverprüfung. */
export async function readSessionAal(client: AalClient): Promise<string | null> {
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error('Der Stand des zweiten Faktors konnte nicht gelesen werden.');
  return data?.currentLevel ?? null;
}
