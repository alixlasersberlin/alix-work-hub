/**
 * ALIX Commerce – einfacher Schalter je Gerät (an = im Shop, aus = nicht im Shop).
 * Einziger Schreibweg: genau ein Aufruf der serverseitig geprüften Funktion je Gerät.
 * Der Server prüft Super Admin + zweiten Faktor und protokolliert jede Änderung (wer, wann, an/aus).
 * Master-Status, Compliance, Hold, Aufgaben und MwSt. blockieren den Schalter nicht.
 */
export const COMMERCE_SWITCH_FUNCTION = 'alix_commerce_set_enabled_v1';
export const COMMERCE_CHANNEL_CODE = 'commerce';

type ChannelState = { status?: string | null; publish_state?: string | null; hold?: boolean | null } | null | undefined;

/** „An“ ist genau der Zustand, den der Shop aus AlixWork liest; ohne Eintrag (neues Gerät) ist der Schalter aus. */
export const isCommerceOn = (row: ChannelState): boolean =>
  !!row && row.status === 'published' && row.publish_state === 'published' && row.hold === false;

export const SWITCH_MESSAGES: Record<string, string> = {
  verified_super_admin_required: 'Abgelehnt: Umschalten darf nur ein angemeldeter Super Admin, dessen Sitzung mit der Authenticator-App (zweiter Faktor) bestätigt ist.',
  confirmation_required: 'Die Angabe an/aus fehlt.',
  product_not_found: 'Das Gerät wurde nicht mehr gefunden.',
  state_not_stored: 'Der Schalter wurde nicht geändert: Der Server konnte den neuen Zustand nicht bestätigen. Es gilt weiter der bisherige Zustand.',
  other_channel_activation_requires_review: 'Die Webseiten-Aktivierung im Product Hub ist nicht ausgeschaltet. Solange das so ist, nimmt der Server keine Änderung am Shop-Schalter an, damit keine Webseite berührt wird.',
};

export class CommerceSwitchError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(SWITCH_MESSAGES[code] ?? `Der Schalter wurde nicht geändert${detail ? `: ${detail}` : '.'}`);
    this.name = 'CommerceSwitchError';
    this.code = code;
  }
  get authProblem() { return this.code === 'verified_super_admin_required'; }
}

export function toSwitchError(error: unknown): CommerceSwitchError {
  if (error instanceof CommerceSwitchError) return error;
  const text = String((error as any)?.message ?? error ?? '');
  const code = Object.keys(SWITCH_MESSAGES).find(key => text.includes(key));
  if (code) return new CommerceSwitchError(code);
  // Fehlende Berechtigung meldet die Datenbank auch ohne eigenen Text mit 42501.
  if ((error as any)?.code === '42501') return new CommerceSwitchError('verified_super_admin_required');
  return new CommerceSwitchError('unknown', text || undefined);
}

export type SwitchArgs = { p_product_id: string; p_enabled: boolean };
type RpcClient = { rpc: (name: string, args: SwitchArgs) => PromiseLike<{ data: unknown; error: unknown }> };

export async function setCommerceEnabled(client: RpcClient, productId: string, enabled: boolean) {
  if (!productId || typeof enabled !== 'boolean') throw new CommerceSwitchError('confirmation_required');
  const { data, error } = await client.rpc(COMMERCE_SWITCH_FUNCTION, { p_product_id: productId, p_enabled: enabled });
  if (error) throw toSwitchError(error);
  return data;
}

type AalClient = { auth: { mfa: { getAuthenticatorAssuranceLevel: () => PromiseLike<{ data: { currentLevel?: string | null } | null; error: unknown }> } } };

/** Sicherheitsstufe der aktuellen Sitzung; nur „aal2“ erfüllt die Serverprüfung. */
export async function readSessionAal(client: AalClient): Promise<string | null> {
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error('Der Stand des zweiten Faktors konnte nicht gelesen werden.');
  return data?.currentLevel ?? null;
}

export type SwitchDeps = {
  set: (productId: string, enabled: boolean) => Promise<unknown>;
  getAal: () => Promise<string | null>;
};

/** Ohne bestätigten zweiten Faktor entsteht kein Aufruf; der Server prüft Rolle und Faktor trotzdem selbst. */
export async function switchCommerce(deps: SwitchDeps, productId: string, enabled: boolean) {
  if (await deps.getAal() !== 'aal2') throw new CommerceSwitchError('verified_super_admin_required');
  try { return await deps.set(productId, enabled); } catch (e) { throw toSwitchError(e); }
}

export type SwitchItem = { id: string; name: string; sku: string | null };
export type SwitchSkip = SwitchItem & { code: string; reason: string };
export type SwitchReport = { enabled: boolean; total: number; done: SwitchItem[]; skipped: SwitchSkip[]; stoppedBy: string | null };
/** Diese Ablehnungen gelten für alle Geräte; danach wird kein weiteres Gerät mehr angefragt. */
const GLOBAL_STOP = new Set(['verified_super_admin_required', 'other_channel_activation_requires_review']);

/** Geräte, deren Schalter noch nicht im Zielzustand steht (alphabetisch). */
export function bulkSwitchTargets(products: { id: string; name?: string | null; sku?: string | null }[], onIds: Set<string>, enabled: boolean): SwitchItem[] {
  return products.filter(p => onIds.has(p.id) !== enabled)
    .map(p => ({ id: p.id, name: p.name || 'Ohne Namen', sku: p.sku ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Sammelaktion: je Gerät derselbe Einzelaufruf, nacheinander; der Server protokolliert jedes Gerät einzeln. */
export async function runCommerceSwitchBulk(items: SwitchItem[], enabled: boolean, deps: SwitchDeps, onProgress?: (done: number, total: number) => void): Promise<SwitchReport> {
  if (await deps.getAal() !== 'aal2') throw new CommerceSwitchError('verified_super_admin_required');
  const report: SwitchReport = { enabled, total: items.length, done: [], skipped: [], stoppedBy: null };
  for (const [index, item] of items.entries()) {
    if (report.stoppedBy) {
      report.skipped.push({ ...item, code: 'not_attempted', reason: 'Nicht mehr ausgeführt, weil der Lauf vorher abgebrochen wurde.' });
    } else {
      try { await deps.set(item.id, enabled); report.done.push(item); }
      catch (e) {
        const err = toSwitchError(e);
        report.skipped.push({ ...item, code: err.code, reason: err.message });
        if (GLOBAL_STOP.has(err.code)) report.stoppedBy = err.code;
      }
    }
    onProgress?.(index + 1, items.length);
  }
  return report;
}

export const switchSummary = (report: SwitchReport) =>
  `${report.done.length} ${report.enabled ? 'eingeschaltet' : 'ausgeschaltet'} · ${report.skipped.length} übersprungen`;
