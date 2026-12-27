// Mediapaket – Website-Automatisierung. Staff actions (data check, versioned prompts, Lovable job), the administrator's
// Lovable OAuth authorization, the protected billing step and the hourly background job (status sync + yearly invoices).
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3.25.76';
import { streamResponse } from 'npm:@lovable.dev/ai-gateway@0.4.1';
import type {} from '../_shared/ai-gateway/models.d.ts';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { machineAuthorized } from '../_shared/job-auth.ts';
import { assertPublicUrl } from '../_shared/outbound-url.ts';
import { buildBrief, completeness, domainKey, emptyState, normalizeWebsiteDomain, WEB_DOMAIN, HISTORY_EVENT, HISTORY_PROMPT, LOVABLE_WORKSPACE_ID, LOVABLE_WORKSPACE_NAME, stateKey, STATE_KEY_PREFIX, type WebsiteState } from '../_shared/mediapaket-website.ts';
import { createLovableMcp, McpError, type LovableMcp } from './lovable-mcp.ts';
import { accessToken, completeAuthorization, disconnect, OAuthError, startAuthorization, type OAuthConfig, type OAuthRow, type OAuthStore } from './oauth.ts';
import { acknowledgeUncertain, applyBilling, changeDomain, checkDomain, ensureDomain, generatePrompt, JobError, linkProject, savePrompt, startBuild, syncBuild, trustedPrompts, type Billing, type Deps, type DomainProbe, type PromptVersion, type Store } from './service.ts';
import { backgroundTargets, checkFailureIsDefinite } from './jobs.ts';
import { sendInvoice, sendPendingInvoices } from './invoice-mail.ts';

const APP_URL = 'https://app.alixwork.de';
const MANAGE_PATH = '/mediapaket/websites';
const mp = { mp_id: z.string().uuid() };
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('cron') }),
  z.object({ action: z.literal('connection') }),
  z.object({ action: z.literal('overview') }),
  z.object({ action: z.literal('oauth_start') }),
  z.object({ action: z.literal('oauth_disconnect'), confirm: z.literal(true) }),
  z.object({ action: z.literal('billing_retry'), ...mp }),
  z.object({ action: z.literal('billing_status'), ...mp, status: z.enum(['active', 'paused', 'cancelled']), reason: z.string().max(500).default(''), confirm: z.literal(true) }),
  z.object({ action: z.literal('acknowledge_uncertain'), ...mp, checked_in_lovable: z.literal(true) }),
  z.object({ action: z.literal('state'), ...mp }),
  z.object({ action: z.literal('generate'), ...mp, extras: z.string().max(4000).default(''), change_request: z.string().max(4000).default(''), fallback: z.boolean().default(false) }),
  z.object({ action: z.literal('save_prompt'), ...mp, prompt: z.string().min(50).max(40000), based_on: z.number().int().positive() }),
  z.object({ action: z.literal('start'), ...mp, version: z.number().int().positive().optional(), new_project_confirmed: z.boolean().default(false) }),
  z.object({ action: z.literal('sync'), ...mp }),
  z.object({ action: z.literal('domain_reserve'), ...mp }),
  z.object({ action: z.literal('domain_check'), ...mp }),
  z.object({ action: z.literal('domain_change'), ...mp, host: z.string().min(3).max(300), expected_host: z.string().max(253).nullable(), confirm: z.literal(true) }),
  z.object({ action: z.literal('link_project'), ...mp, project_id: z.string().min(6).max(100).regex(/^[A-Za-z0-9_-]+$/), editor_url: z.string().url().startsWith('https://lovable.dev/').optional(), preview_url: z.string().url().startsWith('https://').optional() }),
]);
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const serviceClient = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

function makeStore(admin: any): Store {
  return {
    async load(mpId) {
      const { data, error } = await admin.from('app_settings').select('value,updated_at').eq('key', stateKey(mpId)).maybeSingle();
      if (error) throw error;
      if (!data) return { state: emptyState(), rev: null };
      return { state: { ...emptyState(), ...JSON.parse(data.value) } as WebsiteState, rev: data.updated_at };
    },
    async save(mpId, rev, state, userId) {
      const row = { value: JSON.stringify(state), updated_at: new Date().toISOString(), updated_by: userId };
      if (rev === null) { // the unique key makes the first writer win
        const { data, error } = await admin.from('app_settings').insert({ key: stateKey(mpId), ...row }).select('updated_at').maybeSingle();
        if (error) { if (error.code === '23505') return null; throw error; }
        return data?.updated_at ?? null;
      }
      const { data, error } = await admin.from('app_settings').update(row).eq('key', stateKey(mpId)).eq('updated_at', rev).select('updated_at');
      if (error) throw error;
      return data?.length === 1 ? data[0].updated_at : null;
    },
    async prompts(mpId) {
      const { data, error } = await admin.from('media_package_history').select('user_id,new_value,created_at').eq('media_package_id', mpId).eq('action', HISTORY_PROMPT).order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...(r.new_value as PromptVersion), created_at: r.created_at, user_id: r.user_id }));
    },
    async insertPrompt(mpId, userId, p) {
      const { error } = await admin.from('media_package_history').insert({ media_package_id: mpId, user_id: userId, action: HISTORY_PROMPT, entity: 'website', field_name: `v${p.version}`, new_value: p });
      if (error) throw error;
    },
    async event(mpId, userId, type, data) {
      const { error } = await admin.from('media_package_history').insert({ media_package_id: mpId, user_id: userId, action: HISTORY_EVENT, entity: 'website', field_name: type, new_value: data });
      if (error) console.error('website event not stored', type, error.message);
    },
    async claimLabel(label, mpId) {
      // Insert-only: the unique settings key decides between concurrent packages; an existing claim is never overwritten.
      const { error } = await admin.from('app_settings').insert({ key: domainKey(label), value: JSON.stringify({ mp_id: mpId }), updated_at: new Date().toISOString() });
      if (!error) return true;
      if (error.code !== '23505') throw error;
      const { data, error: readError } = await admin.from('app_settings').select('value').eq('key', domainKey(label)).maybeSingle();
      if (readError) throw readError;
      try { return JSON.parse(data?.value ?? '{}').mp_id === mpId; } catch { return false; }
    },
  };
}

async function ai(system: string, input: string): Promise<string> {
  const stream = await streamResponse({ model: 'openai/gpt-6.1-sol', instructions: system, input, reasoning: { effort: 'low' } });
  let text = ''; let done = false;
  for await (const ev of stream) {
    if (ev.type === 'response.output_text.delta') text += ev.delta;
    if (ev.type === 'response.completed') done = true;
  }
  if (!done) throw new JobError('ai_incomplete', 'Die KI-Antwort wurde nicht vollständig geliefert', 502);
  return text;
}

/** Real HTTPS request to the reserved address (DNS + certificate + answer) and, as proof of the project, to the addresses
 *  Lovable reports for it. Custom targets must first be confirmed by the authorized project; nothing is changed. */
async function probeDomain(host: string, compare: string[]): Promise<DomainProbe> {
  if (normalizeWebsiteDomain(host) !== host) return { reachable: null, same: false, detail: 'Unzulässige Adresse' };
  const get = async (url: string) => {
    await assertPublicUrl(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'AlixWork-Domainpruefung/1' } });
    const body = res.status === 200 ? (await res.text()).slice(0, 300_000) : (await res.body?.cancel(), '');
    return { status: res.status, location: res.headers.get('location'), body };
  };
  let target: Awaited<ReturnType<typeof get>>;
  try { target = await get(`https://${host}/`); }
  catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { reachable: null, same: false, detail: 'Zeitüberschreitung bei der Adressprüfung' };
    return { reachable: false, same: false, detail: 'Kein gültiger DNS-Eintrag oder kein gültiges Zertifikat für diese Adresse.' };
  }
  if (target.status !== 200) return { reachable: false, same: false, detail: `Die Adresse antwortet mit Status ${target.status}.` };
  for (const origin of compare.filter((u) => { try { return new URL(u).hostname.endsWith('.lovable.app'); } catch { return false; } }).slice(0, 3)) {
    try {
      const other = await get(`${origin}/`);
      const redirected = other.status >= 300 && other.status < 400 && !!other.location && new URL(other.location, origin).hostname === host;
      if (redirected || (other.status === 200 && other.body.length > 200 && other.body === target.body)) return { reachable: true, same: true, detail: null };
    } catch { /* comparison unavailable: no proof */ }
  }
  return { reachable: true, same: false, detail: null };
}

async function loadSource(admin: any, mpId: string) {
  const { data: root } = await admin.from('media_packages').select('id,customer_id,studio_name,language,country').eq('id', mpId).maybeSingle();
  if (!root) return null;
  const one = (t: string) => admin.from(t).select('*').eq('media_package_id', mpId).maybeSingle().then((r: any) => r.data);
  const many = (t: string) => admin.from(t).select('*').eq('media_package_id', mpId).then((r: any) => r.data ?? []);
  const [studio, contact, branding, hours, treatments, prices, team, files, customer] = await Promise.all([
    one('media_package_studio_data'), one('media_package_contact_data'), one('media_package_branding'), many('media_package_opening_hours'),
    many('media_package_treatments'), many('media_package_prices'), many('media_package_team_members'), many('media_package_files'),
    root.customer_id ? admin.from('customers').select('company_name,phone,email,billing_address').eq('id', root.customer_id).maybeSingle().then((r: any) => r.data) : null,
  ]);
  return { root, studio, contact, branding, hours, treatments, prices, team, files, customer };
}

// ---------- Lovable connection (OAuth first, workspace key only while its real MCP check passes) ----------
const OAUTH_FIELDS = 'token_ciphertext,expires_at,scope,authorized_by,authorized_at,pending,refresh_lease_until,verified_at,verified_method,last_error,last_checked_at,version';
function oauthStore(admin: any): OAuthStore {
  return {
    async load() {
      const { data, error } = await admin.from('mediapaket_website_oauth').select(OAUTH_FIELDS).eq('id', 'default').maybeSingle();
      if (error || !data) throw new Error('connection store unavailable');
      return data as OAuthRow;
    },
    async save(version, patch) {
      const { data, error } = await admin.from('mediapaket_website_oauth').update({ ...patch, version: version + 1, updated_at: new Date().toISOString() }).eq('id', 'default').eq('version', version).select('version');
      if (error) throw new Error('connection store unavailable');
      return data?.length === 1;
    },
  };
}
function oauthConfig(): OAuthConfig | null {
  const clientId = Deno.env.get('MEDIAPAKET_LOVABLE_OAUTH_CLIENT_ID') ?? ''; const clientSecret = Deno.env.get('MEDIAPAKET_LOVABLE_OAUTH_CLIENT_SECRET') ?? '';
  const encSecret = Deno.env.get('MEDIAPAKET_TOKEN_SECRET') ?? '';
  if (!clientId || !clientSecret || encSecret.length < 16) return null;
  return { clientId, clientSecret, encSecret, redirectUri: redirectUri() };
}
const redirectUri = () => `${Deno.env.get('SUPABASE_URL')}/functions/v1/mediapaket-website/oauth/callback`;
type Method = 'oauth' | 'api_key' | null;
/** Which credential is in use. A token is only read (and refreshed) when a remote call is about to happen. */
async function resolveConnection(admin: any, withClient: boolean): Promise<{ method: Method; mcp: LovableMcp | null; row: OAuthRow; store: OAuthStore }> {
  const store = oauthStore(admin); const row = await store.load(); const cfg = oauthConfig();
  if (row.token_ciphertext && cfg) return { method: 'oauth', mcp: withClient ? createLovableMcp({ bearer: await accessToken(store, cfg) }) : null, row, store };
  const key = Deno.env.get('MEDIAPAKET_LOVABLE_API_KEY') ?? '';
  return { method: key ? 'api_key' : null, mcp: key && withClient ? createLovableMcp(key) : null, row, store };
}
async function markChecked(store: OAuthStore, method: Method, error: string | null) {
  const now = new Date().toISOString();
  for (let i = 0; i < 3; i++) { const row = await store.load(); if (await store.save(row.version, { verified_at: error ? null : now, verified_method: error ? null : method, last_error: error, last_checked_at: now })) return; }
}
/** The one real read-only check: MCP handshake, tool contract and the fixed workspace. Its result is stored, never assumed. */
async function checkConnection(admin: any, background = false): Promise<{ connected: boolean; method: Method; error: string | null; recorded: boolean }> {
  const store = oauthStore(admin); let method: Method = null;
  try {
    const c = await resolveConnection(admin, true); method = c.method;
    if (!c.mcp) throw new McpError('auth', 'Lovable ist noch nicht autorisiert');
    await c.mcp.checkConnection(LOVABLE_WORKSPACE_ID);
    await markChecked(store, method, null);
    return { connected: true, method, error: null, recorded: true };
  } catch (e) {
    const error = e instanceof McpError || e instanceof OAuthError ? e.message : 'Verbindungsprüfung fehlgeschlagen';
    const definite = !background || checkFailureIsDefinite(e instanceof McpError || e instanceof OAuthError ? e.kind : null);
    if (definite) await markChecked(store, method, error);
    return { connected: false, method, error, recorded: definite };
  }
}
function connectionView(row: OAuthRow, method: Method, roles: string[]) {
  const superAdmin = roles.includes('Super Admin');
  return {
    method, connected: !!row.verified_at && !!method && row.verified_method === method, verified_at: row.verified_at, last_checked_at: row.last_checked_at, last_error: row.last_error,
    oauth_configured: !!oauthConfig(), oauth_authorized: !!row.token_ciphertext, authorized_at: row.authorized_at,
    can_check: roles.some((r) => r === 'Admin' || r === 'Super Admin'), can_manage: superAdmin, redirect_uri: superAdmin ? redirectUri() : null,
  };
}

// ---------- Billing ----------
const billingDep = (admin: any): Billing => ({
  async activate(mpId, userId) {
    const { data, error } = await admin.rpc('mpw_billing_activate', { p_mp: mpId, p_actor: userId });
    if (error) { console.error('website billing failed', error.code ?? 'error'); throw new Error('billing failed'); }
    if (data?.invoice?.invoice_id) await sendInvoice(admin, data.invoice.invoice_id);
    return (data ?? {}) as Record<string, any>;
  },
});
const CONTRACT_FIELDS = 'id,media_package_id,customer_id,tenant_id,status,service_start,net_amount,tax_rate,currency,billed_cycles,next_generate_on,next_due_date,project_id,last_error,paused_at,cancelled_at,ended_on,created_at';
async function billingView(admin: any, mpId: string) {
  const [{ data: contract }, { data: invoices }] = await Promise.all([
    admin.from('mediapaket_website_contracts').select(CONTRACT_FIELDS).eq('media_package_id', mpId).maybeSingle(),
    admin.from('zoho_invoices').select('id,invoice_number,invoice_date,due_date,total,balance,payment_status,cycle:raw_data->cycle').eq('source_system', 'internal').like('zoho_invoice_id', `mpw-${mpId}-%`).order('invoice_date'),
  ]);
  return { contract: contract ?? null, invoices: invoices ?? [] };
}

// ---------- Background job: independent of any open screen or staff login ----------
async function runJobs(admin: any) {
  const out = { connection: null as unknown, domain_tools: null as unknown, domains_checked: 0, synced: 0, built: 0, billing_activated: 0, sync_skipped: null as string | null, yearly: null as unknown };
  // Read-only hourly proof that the stored authorization still reaches the fixed workspace with the expected tools.
  try {
    if ((await resolveConnection(admin, false)).method) { const c = await checkConnection(admin, true); out.connection = { connected: c.connected, method: c.method, recorded: c.recorded }; }
  } catch { out.connection = { connected: false, method: null, recorded: false }; }
  const { data: rows, error } = await admin.from('app_settings').select('key,value').like('key', `${STATE_KEY_PREFIX}%`).limit(1000);
  if (error) throw new Error('job state unavailable');
  const targets = backgroundTargets((rows ?? []).map((r: any) => { try { return { mpId: r.key.slice(STATE_KEY_PREFIX.length), state: { ...emptyState(), ...JSON.parse(r.value) } as WebsiteState }; } catch { return null; } }).filter(Boolean) as { mpId: string; state: WebsiteState }[], Date.now());
  const deps: Deps = { store: makeStore(admin), mcp: null, billing: billingDep(admin), ai: null, probe: probeDomain, now: () => new Date(), opId: () => crypto.randomUUID() };
  const connected = (out.connection as { connected?: boolean } | null)?.connected === true;
  if (targets.sync.length || targets.domains.length || connected) {
    try { deps.mcp = (await resolveConnection(admin, true)).mcp; } catch (e) { out.sync_skipped = e instanceof OAuthError ? e.kind : 'connection'; }
    if (!deps.mcp && !out.sync_skipped) out.sync_skipped = 'not_connected';
    // Read-only discovery: whether this access offers any domain tool at all (names and argument names only).
    if (deps.mcp && connected) { try { out.domain_tools = await deps.mcp.domainTools(); } catch { out.domain_tools = null; } }
    if (deps.mcp) for (const mpId of targets.sync) {
      try { const s = await syncBuild(deps, { mpId, userId: null }); out.synced++; if (s.status === 'built') out.built++; if (s.billing.status === 'active') out.billing_activated++; }
      catch (e) { console.error('website sync failed', e instanceof Error ? e.name : 'error'); }
    }
  }
  // Reserved addresses: read-only status check; connecting the address stays a manual step in Lovable.
  for (const mpId of targets.domains) {
    try { await checkDomain(deps, { mpId, userId: null }); out.domains_checked++; }
    catch (e) { console.error('website domain check failed', e instanceof Error ? e.name : 'error'); }
  }
  // Builds confirmed earlier whose invoice is still missing (first attempt failed or predates billing).
  for (const mpId of targets.bill) {
    try { if ((await applyBilling(deps, { mpId, userId: null })).billing.status === 'active') out.billing_activated++; }
    catch (e) { console.error('website billing retry failed', e instanceof Error ? e.name : 'error'); }
  }
  const { data: yearly, error: yearlyError } = await admin.rpc('mpw_billing_generate', {});
  out.yearly = yearlyError ? { error: true } : yearly;
  const mail = await sendPendingInvoices(admin);
  return { ...out, mail };
}

/** OAuth redirect target. Unauthenticated by nature: the one-time server-stored state is the only credential. */
async function oauthCallback(req: Request): Promise<Response> {
  const back = (result: string) => new Response(null, { status: 302, headers: { Location: `${APP_URL}${MANAGE_PATH}?lovable=${result}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const q = new URL(req.url).searchParams; const code = q.get('code') ?? ''; const state = q.get('state') ?? '';
  const cfg = oauthConfig();
  if (!cfg) return back('not_configured');
  if (q.get('error') || !code || !state || code.length > 2000 || state.length > 200) return back(q.get('error') === 'access_denied' ? 'denied' : 'invalid');
  const admin = serviceClient();
  try { await completeAuthorization(oauthStore(admin), cfg, { code, state }); }
  catch (e) { console.error('website oauth callback failed', e instanceof OAuthError ? e.kind : 'error'); return back(e instanceof OAuthError ? e.kind : 'failed'); }
  const check = await checkConnection(admin);
  return back(check.connected ? 'connected' : 'stored_unverified');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method === 'GET' && new URL(req.url).pathname.endsWith('/oauth/callback')) return oauthCallback(req);
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const parsed = Body.safeParse(await req.clone().json().catch(() => null));
    if (parsed.success && parsed.data.action === 'cron') {
      const admin = serviceClient();
      let ok = machineAuthorized(req, Deno.env.get('CRON_SECRET') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
      const supplied = req.headers.get('x-cron-secret');
      if (!ok && supplied) { const check = await admin.rpc('auto_az_secret_ok', { p_secret: supplied }); ok = !check.error && check.data === true; }
      if (!ok) return json({ error: 'Unauthorized' }, 401);
      return json(await runJobs(admin));
    }
    const access = await requireCallerAccess(req, corsHeaders);
    if ('response' in access) return access.response;
    if (!parsed.success) return json({ error: 'invalid_request', fields: parsed.error.flatten().fieldErrors }, 400);
    const body = parsed.data;
    if (body.action === 'cron') return json({ error: 'Unauthorized' }, 401);
    const admin = serviceClient();
    const isAdmin = access.roles.some((r: string) => r === 'Admin' || r === 'Super Admin');
    const isSuper = access.roles.includes('Super Admin');

    if (body.action === 'connection') {
      if (!isAdmin) return json({ error: 'Forbidden' }, 403);
      const check = await checkConnection(admin);
      const c = await resolveConnection(admin, false);
      return json({ ...check, workspace_name: LOVABLE_WORKSPACE_NAME, connection: connectionView(c.row, c.method, access.roles) });
    }
    if (body.action === 'oauth_start') {
      if (!isSuper) return json({ error: 'Forbidden' }, 403);
      const cfg = oauthConfig();
      if (!cfg) return json({ error: 'oauth_not_configured', message: 'OAuth-Client-ID und Client-Secret sind noch nicht als Secrets hinterlegt.' }, 412);
      return json({ authorize_url: await startAuthorization(oauthStore(admin), cfg, access.user.id) });
    }
    if (body.action === 'oauth_disconnect') {
      if (!isSuper) return json({ error: 'Forbidden' }, 403);
      await disconnect(oauthStore(admin), oauthConfig());
      const c = await resolveConnection(admin, false);
      return json({ connection: connectionView(c.row, c.method, access.roles) });
    }
    if (body.action === 'overview') {
      const [{ data: finance }, { data: media }] = await Promise.all([access.caller.rpc('can_access_finance'), access.caller.rpc('can_read_media_packages')]);
      if (finance !== true && media !== true) return json({ error: 'Forbidden' }, 403);
      const tenantIds = access.tenants.map((t: any) => t.id);
      const { data: contracts, error } = await admin.from('mediapaket_website_contracts').select(CONTRACT_FIELDS).in('tenant_id', tenantIds).order('next_generate_on', { ascending: true, nullsFirst: false }).limit(1000);
      if (error) throw error;
      const ids = [...new Set((contracts ?? []).map((c: any) => c.customer_id))];
      const { data: customers } = ids.length ? await admin.from('customers').select('id,company_name,contact_name').in('id', ids) : { data: [] };
      const names = new Map((customers ?? []).map((c: any) => [c.id, c.company_name || c.contact_name || 'Kunde']));
      const { data: orders } = (contracts ?? []).length ? await admin.from('media_packages').select('id,order_id').in('id', (contracts ?? []).map((c: any) => c.media_package_id)) : { data: [] };
      const orderOf = new Map((orders ?? []).map((o: any) => [o.id, o.order_id]));
      const { data: states } = (contracts ?? []).length ? await admin.from('app_settings').select('key,value').in('key', (contracts ?? []).map((k: any) => stateKey(k.media_package_id))) : { data: [] };
      const domainOf = new Map((states ?? []).map((s: any) => { try { const d = JSON.parse(s.value).domain; return [s.key.slice(STATE_KEY_PREFIX.length), d ? { host: d.host, status: d.status, active_url: d.active_url ?? null } : null]; } catch { return [s.key.slice(STATE_KEY_PREFIX.length), null]; } }));
      const c = await resolveConnection(admin, false);
      return json({ contracts: (contracts ?? []).map((k: any) => ({ ...k, customer_name: names.get(k.customer_id) ?? 'Kunde', order_id: orderOf.get(k.media_package_id) ?? null, domain: domainOf.get(k.media_package_id) ?? null })), connection: connectionView(c.row, c.method, access.roles), can_change: isAdmin, workspace_name: LOVABLE_WORKSPACE_NAME });
    }

    // Existing package access decides visibility; every other action needs the existing Mediapaket write authority.
    const { data: visible } = await access.caller.from('media_packages').select('id').eq('id', body.mp_id).maybeSingle();
    if (!visible) return json({ error: 'not_found' }, 404);
    if (body.action === 'billing_status') {
      if (!isAdmin) return json({ error: 'Forbidden' }, 403);
      const { data, error } = await admin.rpc('mpw_billing_set_status', { p_mp: body.mp_id, p_status: body.status, p_actor: access.user.id, p_reason: body.reason });
      if (error) throw error;
      if (data?.error) return json({ error: data.error, message: data.error === 'cancelled_is_final' ? 'Ein gekündigter Vertrag kann nicht wieder aktiviert werden.' : 'Vertrag nicht gefunden.' }, 409);
    } else if (body.action !== 'state') {
      const { data: allowed, error } = await access.caller.rpc('can_write_media_package', { _mp_id: body.mp_id });
      if (error || allowed !== true) return json({ error: 'media_package_write_denied' }, 403);
    }
    const remote = ['start', 'sync', 'link_project', 'domain_check'].includes(body.action);
    let conn: Awaited<ReturnType<typeof resolveConnection>>;
    try { conn = await resolveConnection(admin, remote); }
    catch (e) {
      if (!(e instanceof OAuthError)) throw e;
      await markChecked(oauthStore(admin), 'oauth', e.message);
      return json({ error: 'connection_required', message: e.message }, 412);
    }
    const mcp = conn.mcp;
    const deps: Deps = { store: makeStore(admin), mcp, billing: billingDep(admin), ai: Deno.env.get('LOVABLE_API_KEY') ? ai : null, probe: probeDomain, now: () => new Date(), opId: () => crypto.randomUUID() };
    const src = await loadSource(admin, body.mp_id);
    if (!src) return json({ error: 'not_found' }, 404);
    const brief = buildBrief(src);
    deps.prepareFiles = async () => {
      const { prepareOriginalFiles } = await import('./media.ts');
      return prepareOriginalFiles(src.files, async (path) => {
        const { data, error } = await access.caller.storage.from('mediapaket-files').download(path);
        if (error || !data) throw new JobError('media_unavailable', 'Ein Originalbild konnte nicht gelesen werden. Es wurde kein Website-Auftrag gesendet.', 422);
        return new Uint8Array(await data.arrayBuffer());
      }, mcp!);
    };
    const base = { mpId: body.mp_id, userId: access.user.id, company: String(brief.business.name ?? '') };
    const address = { ...base, city: String(brief.address.city ?? '') };
    // The address is reserved alongside the job; a failed reservation never blocks prompt, media or build.
    const reserveQuietly = async () => { try { await ensureDomain(deps, address); } catch (e) { console.error('website domain reservation failed', e instanceof JobError ? e.code : 'error'); } };
    const view = async (state?: WebsiteState) => {
      const row = await conn.store.load(); const connection = connectionView(row, conn.method, access.roles);
      return {
        state: state ?? (await deps.store.load(body.mp_id)).state, brief, completeness: completeness(brief), versions: await trustedPrompts(deps, body.mp_id),
        billing: await billingView(admin, body.mp_id), connection,
        config: { ai_available: !!deps.ai, lovable_connected: connection.connected, connection_error: connection.connected ? null : (connection.last_error ?? (connection.oauth_authorized ? 'Die Lovable-Verbindung ist noch nicht geprüft.' : 'Lovable ist noch nicht autorisiert.')), workspace_id: LOVABLE_WORKSPACE_ID, workspace_name: LOVABLE_WORKSPACE_NAME, billing_active: true, billing_blockers: (state ?? (await deps.store.load(body.mp_id)).state).billing.blockers, can_change_billing: isAdmin },
      };
    };
    try {
      if (body.action === 'state' || body.action === 'billing_status') return json(await view());
      if (body.action === 'billing_retry') return json(await view(await applyBilling(deps, base)));
      if (body.action === 'acknowledge_uncertain') return json(await view(await acknowledgeUncertain(deps, base)));
      if (body.action === 'domain_reserve') return json(await view(await ensureDomain(deps, address)));
      if (body.action === 'domain_change') return json(await view(await changeDomain(deps, { ...base, host: body.host, expectedHost: body.expected_host, confirm: body.confirm })));
      if (body.action === 'domain_check') return json(await view(await checkDomain(deps, base)));
      if (body.action === 'generate') {
        if (!body.fallback && !completeness(brief).ready) return json({ error: 'incomplete', message: 'Pflichtdaten fehlen', missing: completeness(brief).missing_required }, 422);
        await generatePrompt(deps, { ...base, brief, extras: body.extras, changeRequest: body.change_request, fallback: body.fallback });
        return json(await view());
      }
      if (body.action === 'save_prompt') { await savePrompt(deps, { ...base, prompt: body.prompt, basedOn: body.based_on }); return json(await view()); }
      if (body.action === 'start') { await reserveQuietly(); const s = await startBuild(deps, { ...base, version: body.version, newProjectConfirmed: body.new_project_confirmed }); await markChecked(conn.store, conn.method, null); return json(await view(s)); }
      if (body.action === 'sync') { await reserveQuietly(); return json(await view(await syncBuild(deps, base))); }
      await reserveQuietly();
      return json(await view(await linkProject(deps, { ...base, projectId: body.project_id, editorUrl: body.editor_url, previewUrl: body.preview_url })));
    } catch (e) {
      // A rejected credential is recorded, so the module never keeps showing a connection that stopped working.
      if ((e instanceof JobError && e.code === 'connection_required') || (e instanceof McpError && e.kind === 'auth')) await markChecked(conn.store, conn.method, e.message);
      throw e;
    }
  } catch (e) {
    if (e instanceof JobError) return json({ error: e.code, message: e.message }, e.status);
    if (e instanceof McpError) return json({ error: 'connection_failed', message: e.message }, 412);
    if (e instanceof OAuthError) return json({ error: e.kind === 'busy' ? 'busy' : 'connection_required', message: e.message }, e.kind === 'busy' ? 409 : 412);
    console.error('mediapaket-website failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error', message: 'Vorgang konnte nicht abgeschlossen werden' }, 500);
  }
});
