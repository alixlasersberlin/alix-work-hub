import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { accessToken, completeAuthorization, disconnect, OAUTH, OAuthError, seal, sha256Url, startAuthorization, unseal, type OAuthConfig, type OAuthRow, type OAuthStore } from './oauth.ts';
import { createLovableMcp } from './lovable-mcp.ts';

// Synthetic only: in-memory store and a fake token endpoint. No request leaves the test.
const empty = (): OAuthRow => ({ token_ciphertext: null, expires_at: null, scope: null, authorized_by: null, authorized_at: null, pending: null, refresh_lease_until: null, verified_at: null, verified_method: null, last_error: null, last_checked_at: null, version: 0 });
function memory(row = empty()) {
  const box = { row };
  const store: OAuthStore = { load: async () => structuredClone(box.row), save: async (v, patch) => { if (box.row.version !== v) return false; box.row = { ...box.row, ...structuredClone(patch), version: v + 1 }; return true; } };
  return { store, box };
}
function setup(reply: (params: URLSearchParams, call: number) => { status: number; body: unknown }, clock = { t: Date.parse('2026-12-25T10:00:00Z') }) {
  const calls: { url: string; params: URLSearchParams; auth: string | null }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const params = new URLSearchParams(String(init.body)); calls.push({ url, params, auth: new Headers(init.headers).get('authorization') });
    const r = reply(params, calls.length); return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  const cfg: OAuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', redirectUri: 'https://example.test/functions/v1/mediapaket-website/oauth/callback', encSecret: 'unit-test-encryption-secret', fetchFn, now: () => clock.t, sleep: async () => { clock.t += 1500; } };
  return { cfg, calls, clock };
}
const good = { status: 200, body: { access_token: 'ACCESS-1', refresh_token: 'REFRESH-1', expires_in: 3600, scope: OAUTH.scopes.join(' ') } };

Deno.test('Autorisierungsadresse: PKCE S256, dokumentierte Scopes, MCP-Ressource; Geheimnisse bleiben auf dem Server', async () => {
  const m = memory(); const { cfg } = setup(() => good);
  const url = new URL(await startAuthorization(m.store, cfg, 'user-1'));
  assertEquals(url.origin + url.pathname, 'https://lovable.dev/oauth/authorize');
  assertEquals(url.searchParams.get('scope'), 'offline projects:read projects:write workspaces:read workspaces:write');
  assertEquals(url.searchParams.get('code_challenge_method'), 'S256');
  assertEquals(url.searchParams.get('resource'), 'https://mcp.lovable.dev');
  assertEquals(url.searchParams.get('redirect_uri'), cfg.redirectUri);
  assert(!url.toString().includes('secret-1'));
  const p = m.box.row.pending!;
  assertEquals(p.state_hash, await sha256Url(url.searchParams.get('state')!));
  assertEquals(await sha256Url(await unseal(cfg.encSecret, p.verifier)), url.searchParams.get('code_challenge'));
  assert(!JSON.stringify(m.box.row).includes(url.searchParams.get('state')!), 'state is stored only as a hash');
});

Deno.test('Rückruf: tauscht den Code genau einmal, speichert Tokens nur verschlüsselt', async () => {
  const m = memory(); const { cfg, calls } = setup(() => good);
  const state = new URL(await startAuthorization(m.store, cfg, 'user-1')).searchParams.get('state')!;
  assertEquals(await completeAuthorization(m.store, cfg, { code: 'code-1', state }), { userId: 'user-1' });
  assertEquals(calls.length, 1);
  assertEquals(calls[0].params.get('grant_type'), 'authorization_code');
  assert(calls[0].params.get('code_verifier')!.length > 40);
  assertEquals(calls[0].auth, `Basic ${btoa('client-1:secret-1')}`);
  const stored = JSON.stringify(m.box.row);
  assert(!stored.includes('ACCESS-1') && !stored.includes('REFRESH-1'), 'tokens must not be stored in plain text');
  assertEquals(m.box.row.authorized_by, 'user-1'); assertEquals(m.box.row.pending, null); assertEquals(m.box.row.verified_at, null);
  await assertRejects(() => completeAuthorization(m.store, cfg, { code: 'code-1', state }), OAuthError, 'abgelaufen oder ungültig');
  assertEquals(calls.length, 1, 'a replayed callback never reaches Lovable');
});

Deno.test('Rückruf: falscher, abgelaufener oder fehlender Status wird ohne Token-Anfrage abgelehnt', async () => {
  const m = memory(); const s = setup(() => good);
  await assertRejects(() => completeAuthorization(m.store, s.cfg, { code: 'c', state: 'x' }), OAuthError);
  const state = new URL(await startAuthorization(m.store, s.cfg, 'user-1')).searchParams.get('state')!;
  await assertRejects(() => completeAuthorization(m.store, s.cfg, { code: 'c', state: state + 'x' }), OAuthError);
  s.clock.t += 11 * 60_000;
  await assertRejects(() => completeAuthorization(m.store, s.cfg, { code: 'c', state }), OAuthError);
  assertEquals(s.calls.length, 0); assertEquals(m.box.row.token_ciphertext, null);
});

Deno.test('Rückruf: Ablehnung oder fehlendes Erneuerungstoken speichert keine Verbindung', async () => {
  for (const reply of [{ status: 400, body: { error: 'invalid_grant', error_description: 'geheim' } }, { status: 200, body: { access_token: 'A', expires_in: 60 } }]) {
    const m = memory(); const { cfg } = setup(() => reply);
    const state = new URL(await startAuthorization(m.store, cfg, 'user-1')).searchParams.get('state')!;
    const err = await assertRejects(() => completeAuthorization(m.store, cfg, { code: 'c', state }), OAuthError);
    assert(!err.message.includes('geheim'));
    assertEquals(m.box.row.token_ciphertext, null);
  }
});

async function connected(reply: Parameters<typeof setup>[0]) {
  const m = memory(); const s = setup((p, n) => (p.get('grant_type') === 'authorization_code' ? good : reply(p, n)));
  const state = new URL(await startAuthorization(m.store, s.cfg, 'user-1')).searchParams.get('state')!;
  await completeAuthorization(m.store, s.cfg, { code: 'c', state });
  return { m, ...s };
}

Deno.test('Zugriffstoken: gültiges Token ohne Anfrage; kurz vor Ablauf genau eine Erneuerung mit rotiertem Erneuerungstoken', async () => {
  const c = await connected(() => ({ status: 200, body: { access_token: 'ACCESS-2', refresh_token: 'REFRESH-2', expires_in: 3600 } }));
  assertEquals(await accessToken(c.m.store, c.cfg), 'ACCESS-1'); assertEquals(c.calls.length, 1);
  c.clock.t += 3590_000;
  assertEquals(await accessToken(c.m.store, c.cfg), 'ACCESS-2');
  assertEquals(c.calls[1].params.get('refresh_token'), 'REFRESH-1');
  assertEquals(await accessToken(c.m.store, c.cfg), 'ACCESS-2'); assertEquals(c.calls.length, 2);
  c.clock.t += 3590_000;
  await accessToken(c.m.store, c.cfg);
  assertEquals(c.calls[2].params.get('refresh_token'), 'REFRESH-2', 'the rotated refresh token is the one used next');
  assertEquals(c.m.box.row.refresh_lease_until, null);
});

Deno.test('Zugriffstoken: laufende Erneuerung eines anderen Aufrufs wird abgewartet, nicht doppelt ausgeführt', async () => {
  const c = await connected(() => ({ status: 200, body: { access_token: 'ACCESS-2', expires_in: 3600 } }));
  c.clock.t += 3590_000;
  c.m.box.row = { ...c.m.box.row, refresh_lease_until: new Date(c.clock.t + 60_000).toISOString() };
  await assertRejects(() => accessToken(c.m.store, c.cfg), OAuthError, 'wird gerade erneuert');
  assertEquals(c.calls.length, 1, 'no refresh request while another holds the lease');
});

Deno.test('Zugriffstoken: widerrufene Autorisierung wird entfernt und verlangt neue Freigabe; Serverfehler behält sie', async () => {
  const revoked = await connected(() => ({ status: 400, body: { error: 'invalid_grant' } }));
  revoked.clock.t += 3590_000;
  await assertRejects(() => accessToken(revoked.m.store, revoked.cfg), OAuthError, 'neu autorisieren');
  assertEquals(revoked.m.box.row.token_ciphertext, null); assert(revoked.m.box.row.last_error!.includes('invalid_grant'));
  const down = await connected(() => ({ status: 503, body: {} }));
  down.clock.t += 3590_000;
  await assertRejects(() => accessToken(down.m.store, down.cfg), OAuthError, 'nicht verfügbar');
  assert(down.m.box.row.token_ciphertext, 'a temporary outage never discards the authorization'); assertEquals(down.m.box.row.refresh_lease_until, null);
});

Deno.test('Trennen entfernt die gespeicherte Autorisierung auch, wenn der Widerruf bei Lovable scheitert', async () => {
  const c = await connected(() => ({ status: 500, body: {} }));
  await disconnect(c.m.store, c.cfg);
  assertEquals(c.m.box.row.token_ciphertext, null); assertEquals(c.m.box.row.verified_at, null);
  assertEquals(c.calls.at(-1)!.url, OAUTH.revoke);
});

Deno.test('Verschlüsselung: anderer Schlüssel kann nichts lesen', async () => {
  const sealed = await seal('unit-test-encryption-secret', 'token');
  assertEquals(await unseal('unit-test-encryption-secret', sealed), 'token');
  await assertRejects(() => unseal('another-encryption-secret-x', sealed), OAuthError);
});

Deno.test('MCP-Client sendet bei OAuth nur den Bearer-Header, beim Workspace-Schlüssel nur den Schlüssel-Header', async () => {
  for (const [auth, expected, absent] of [[{ bearer: 'TOKEN' }, ['authorization', 'Bearer TOKEN'], 'lovable-api-key'], ['lov_key', ['lovable-api-key', 'lov_key'], 'authorization']] as const) {
    const seen: Headers[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => { seen.push(new Headers(init.headers)); return new Response(JSON.stringify({ error: 'x' }), { status: 403 }); }) as unknown as typeof fetch;
    await assertRejects(() => createLovableMcp(auth as never, fetchFn).checkConnection('workspace_x'));
    assertEquals(seen[0].get(expected[0]), expected[1]); assertEquals(seen[0].get(absent), null);
  }
});
