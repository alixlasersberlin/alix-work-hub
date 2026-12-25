// Lovable OAuth for the server-side MCP connection: authorization code + PKCE (S256) with a "Web server" client,
// as documented at docs.lovable.dev/features/oauth-clients. Tokens never leave the server: they are sealed with
// AES-GCM before storage, never logged and never returned to the browser.
export const OAUTH = {
  authorize: 'https://lovable.dev/oauth/authorize', token: 'https://lovable.dev/oauth/token', revoke: 'https://lovable.dev/oauth/revoke',
  resource: 'https://mcp.lovable.dev',
  scopes: ['offline', 'projects:read', 'projects:write', 'workspaces:read', 'workspaces:write'],
} as const;
export const PENDING_TTL_MS = 10 * 60_000;
const REFRESH_BEFORE_MS = 120_000;
const LEASE_MS = 30_000;

export interface Pending { state_hash: string; verifier: string; user_id: string; expires_at: string }
export interface OAuthRow {
  token_ciphertext: string | null; expires_at: string | null; scope: string | null; authorized_by: string | null; authorized_at: string | null;
  pending: Pending | null; refresh_lease_until: string | null; verified_at: string | null; verified_method: string | null;
  last_error: string | null; last_checked_at: string | null; version: number;
}
export interface OAuthStore {
  load(): Promise<OAuthRow>;
  /** Compare-and-swap on the version; false means another request changed the row first. */
  save(version: number, patch: Partial<OAuthRow>): Promise<boolean>;
}
export interface OAuthConfig { clientId: string; clientSecret: string; redirectUri: string; encSecret: string; fetchFn?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> }
export type OAuthErrorKind = 'not_configured' | 'invalid_state' | 'denied' | 'exchange_failed' | 'reauthorize' | 'unavailable' | 'busy';
export class OAuthError extends Error { constructor(public kind: OAuthErrorKind, message: string) { super(message); } }

const enc = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256Url(text: string): Promise<string> { return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))); }

async function key(secret: string) {
  if (secret.length < 16) throw new OAuthError('not_configured', 'Verschlüsselungsschlüssel fehlt');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`mpw-oauth-v1:${secret}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(secret: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret), enc.encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}
export async function unseal(secret: string, sealed: string): Promise<string> {
  const [iv, ct] = sealed.split('.');
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await key(secret), unb64(ct))); }
  catch { throw new OAuthError('reauthorize', 'Gespeicherte Lovable-Verbindung ist nicht lesbar – bitte neu autorisieren'); }
}

interface Tokens { access_token: string; refresh_token: string }
const now = (c: OAuthConfig) => (c.now ?? Date.now)();

/** Token endpoint call. Response bodies can contain tokens, so only the provider's error code is ever surfaced. */
async function tokenRequest(c: OAuthConfig, params: Record<string, string>): Promise<{ ok: true; body: Record<string, any> } | { ok: false; code: string; status: number }> {
  let res: Response;
  try {
    res = await (c.fetchFn ?? fetch)(OAUTH.token, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', Authorization: `Basic ${btoa(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`)}` },
      body: new URLSearchParams(params).toString(),
    });
  } catch { throw new OAuthError('unavailable', 'Lovable-Anmeldedienst nicht erreichbar'); }
  let body: Record<string, any> = {};
  try { body = await res.json(); } catch { /* handled by the status */ }
  if (!res.ok) return { ok: false, status: res.status, code: typeof body.error === 'string' ? body.error.slice(0, 60) : `http_${res.status}` };
  return { ok: true, body };
}
function expiry(c: OAuthConfig, body: Record<string, any>): string {
  const s = Number(body.expires_in); return new Date(now(c) + (Number.isFinite(s) && s > 0 ? s : 300) * 1000).toISOString();
}

/** Step 1: a one-time state and PKCE verifier are stored server-side; only the authorize URL goes to the administrator. */
export async function startAuthorization(store: OAuthStore, c: OAuthConfig, userId: string): Promise<string> {
  const state = random(32); const verifier = random(48);
  const pending: Pending = { state_hash: await sha256Url(state), verifier: await seal(c.encSecret, verifier), user_id: userId, expires_at: new Date(now(c) + PENDING_TTL_MS).toISOString() };
  for (let i = 0; i < 3; i++) { const row = await store.load(); if (await store.save(row.version, { pending })) break; if (i === 2) throw new OAuthError('busy', 'Gleichzeitige Änderung – bitte erneut versuchen'); }
  const q = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: OAUTH.scopes.join(' '), state, code_challenge: await sha256Url(verifier), code_challenge_method: 'S256', resource: OAUTH.resource });
  return `${OAUTH.authorize}?${q}`;
}

/** Step 2 (callback): the state is consumed exactly once before the code is exchanged. */
export async function completeAuthorization(store: OAuthStore, c: OAuthConfig, a: { code: string; state: string }): Promise<{ userId: string }> {
  const row = await store.load(); const p = row.pending;
  if (!p || p.state_hash !== (await sha256Url(a.state)) || Date.parse(p.expires_at) < now(c)) throw new OAuthError('invalid_state', 'Autorisierung ist abgelaufen oder ungültig');
  if (!(await store.save(row.version, { pending: null }))) throw new OAuthError('invalid_state', 'Autorisierung wurde bereits verwendet');
  const r = await tokenRequest(c, { grant_type: 'authorization_code', code: a.code, redirect_uri: c.redirectUri, code_verifier: await unseal(c.encSecret, p.verifier), resource: OAUTH.resource });
  if (!r.ok) throw new OAuthError('exchange_failed', `Lovable hat die Autorisierung abgelehnt (${r.code})`);
  const access = r.body.access_token; const refresh = r.body.refresh_token;
  if (typeof access !== 'string' || !access) throw new OAuthError('exchange_failed', 'Lovable hat kein Zugriffstoken geliefert');
  if (typeof refresh !== 'string' || !refresh) throw new OAuthError('exchange_failed', 'Lovable hat kein Erneuerungstoken geliefert – der Client braucht den Scope „offline“');
  const sealed = await seal(c.encSecret, JSON.stringify({ access_token: access, refresh_token: refresh } satisfies Tokens));
  const patch: Partial<OAuthRow> = { token_ciphertext: sealed, expires_at: expiry(c, r.body), scope: typeof r.body.scope === 'string' ? r.body.scope.slice(0, 300) : null, authorized_by: p.user_id, authorized_at: new Date(now(c)).toISOString(), refresh_lease_until: null, verified_at: null, verified_method: null, last_error: null };
  for (let i = 0; i < 3; i++) { const cur = await store.load(); if (await store.save(cur.version, patch)) return { userId: p.user_id }; }
  throw new OAuthError('busy', 'Verbindung konnte nicht gespeichert werden');
}

/** A valid access token; refreshes under a short lease so two requests never spend the same refresh token. */
export async function accessToken(store: OAuthStore, c: OAuthConfig): Promise<string> {
  const sleep = c.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await store.load();
    if (!row.token_ciphertext) throw new OAuthError('reauthorize', 'Lovable ist nicht autorisiert');
    const t = JSON.parse(await unseal(c.encSecret, row.token_ciphertext)) as Tokens;
    if (row.expires_at && Date.parse(row.expires_at) - now(c) > REFRESH_BEFORE_MS) return t.access_token;
    if (row.refresh_lease_until && Date.parse(row.refresh_lease_until) > now(c)) { await sleep(1500); continue; }
    if (!(await store.save(row.version, { refresh_lease_until: new Date(now(c) + LEASE_MS).toISOString() }))) continue;
    let r: Awaited<ReturnType<typeof tokenRequest>>;
    try { r = await tokenRequest(c, { grant_type: 'refresh_token', refresh_token: t.refresh_token }); }
    catch (e) { const cur = await store.load(); await store.save(cur.version, { refresh_lease_until: null }); throw e; }
    const cur = await store.load();
    if (!r.ok) {
      if (r.status >= 500) { await store.save(cur.version, { refresh_lease_until: null }); throw new OAuthError('unavailable', 'Lovable-Anmeldedienst nicht verfügbar'); }
      // A rejected refresh token cannot recover on its own: drop it so the status honestly asks for a new authorization.
      await store.save(cur.version, { token_ciphertext: null, expires_at: null, refresh_lease_until: null, verified_at: null, last_error: `Lovable-Autorisierung abgelaufen oder widerrufen (${r.code}) – bitte neu autorisieren` });
      throw new OAuthError('reauthorize', 'Lovable-Autorisierung ist abgelaufen oder widerrufen – bitte neu autorisieren');
    }
    const access = r.body.access_token;
    if (typeof access !== 'string' || !access) { await store.save(cur.version, { refresh_lease_until: null }); throw new OAuthError('unavailable', 'Lovable hat kein Zugriffstoken geliefert'); }
    const next: Tokens = { access_token: access, refresh_token: typeof r.body.refresh_token === 'string' && r.body.refresh_token ? r.body.refresh_token : t.refresh_token };
    if (!(await store.save(cur.version, { token_ciphertext: await seal(c.encSecret, JSON.stringify(next)), expires_at: expiry(c, r.body), refresh_lease_until: null }))) throw new OAuthError('busy', 'Erneuertes Token konnte nicht gespeichert werden – bitte Verbindung prüfen');
    return access;
  }
  throw new OAuthError('busy', 'Lovable-Verbindung wird gerade erneuert – bitte gleich erneut versuchen');
}

/** Removes the stored authorization; revocation at Lovable is best effort and never blocks the local removal. */
export async function disconnect(store: OAuthStore, c: OAuthConfig | null): Promise<void> {
  const row = await store.load();
  if (row.token_ciphertext && c) {
    try {
      const t = JSON.parse(await unseal(c.encSecret, row.token_ciphertext)) as Tokens;
      const res = await (c.fetchFn ?? fetch)(OAUTH.revoke, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`)}` }, body: new URLSearchParams({ token: t.refresh_token }).toString() });
      await res.body?.cancel();
    } catch { /* local removal still happens */ }
  }
  for (let i = 0; i < 3; i++) { const cur = await store.load(); if (await store.save(cur.version, { token_ciphertext: null, expires_at: null, scope: null, pending: null, refresh_lease_until: null, verified_at: null, verified_method: null, last_error: null })) return; }
  throw new OAuthError('busy', 'Verbindung konnte nicht entfernt werden');
}
