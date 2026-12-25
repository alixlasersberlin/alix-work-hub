// Mediapaket – Website-Automatisierung (staff only). Data check, versioned Lovable build prompts, and the
// Lovable job for the fixed workspace. Invoices are NOT created here: billing stays blocked until activated.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3.25.76';
import { streamResponse } from 'npm:@lovable.dev/ai-gateway@0.4.1';
import type {} from '../_shared/ai-gateway/models.d.ts';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { buildBrief, completeness, emptyState, HISTORY_EVENT, HISTORY_PROMPT, LOVABLE_WORKSPACE_ID, LOVABLE_WORKSPACE_NAME, stateKey, type WebsiteState } from '../_shared/mediapaket-website.ts';
import { createLovableMcp, McpError } from './lovable-mcp.ts';
import { acknowledgeUncertain, generatePrompt, JobError, linkProject, savePrompt, startBuild, syncBuild, trustedPrompts, BILLING_BLOCKERS, type Deps, type PromptVersion, type Store } from './service.ts';

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('connection') }),
  z.object({ action: z.literal('acknowledge_uncertain'), mp_id: z.string().uuid(), checked_in_lovable: z.literal(true) }),
  z.object({ action: z.literal('state'), mp_id: z.string().uuid() }),
  z.object({ action: z.literal('generate'), mp_id: z.string().uuid(), extras: z.string().max(4000).default(''), change_request: z.string().max(4000).default(''), fallback: z.boolean().default(false) }),
  z.object({ action: z.literal('save_prompt'), mp_id: z.string().uuid(), prompt: z.string().min(50).max(40000), based_on: z.number().int().positive() }),
  z.object({ action: z.literal('start'), mp_id: z.string().uuid(), version: z.number().int().positive().optional(), new_project_confirmed: z.boolean().default(false) }),
  z.object({ action: z.literal('sync'), mp_id: z.string().uuid() }),
  z.object({ action: z.literal('link_project'), mp_id: z.string().uuid(), project_id: z.string().min(6).max(100).regex(/^[A-Za-z0-9_-]+$/), editor_url: z.string().url().startsWith('https://lovable.dev/').optional(), preview_url: z.string().url().startsWith('https://').optional() }),
]);
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const access = await requireCallerAccess(req, corsHeaders);
    if ('response' in access) return access.response;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'invalid_request', fields: parsed.error.flatten().fieldErrors }, 400);
    const body = parsed.data;
    const key = Deno.env.get('MEDIAPAKET_LOVABLE_API_KEY') ?? '';
    const mcp = key ? createLovableMcp(key) : null;
    if (body.action === 'connection') {
      if (!access.roles.some((r: string) => ['Admin', 'Super Admin'].includes(r))) return json({ error: 'Forbidden' }, 403);
      if (!mcp) return json({ error: 'connection_required', message: 'Workspace-Zugang fehlt' }, 412);
      await mcp.checkConnection(LOVABLE_WORKSPACE_ID);
      return json({ connected: true, workspace_name: LOVABLE_WORKSPACE_NAME });
    }
    // Existing package access decides visibility; every other action needs the existing Mediapaket write authority.
    const { data: visible } = await access.caller.from('media_packages').select('id').eq('id', body.mp_id).maybeSingle();
    if (!visible) return json({ error: 'not_found' }, 404);
    if (body.action !== 'state') {
      const { data: allowed, error } = await access.caller.rpc('can_write_media_package', { _mp_id: body.mp_id });
      if (error || allowed !== true) return json({ error: 'media_package_write_denied' }, 403);
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    const deps: Deps = { store: makeStore(admin), mcp, ai: Deno.env.get('LOVABLE_API_KEY') ? ai : null, now: () => new Date(), opId: () => crypto.randomUUID() };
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
    let connectionError: string | null = null;
    let connected = false;
    if (mcp) {
      try { await mcp.checkConnection(LOVABLE_WORKSPACE_ID); connected = true; }
      catch { connectionError = 'Der Workspace-Zugang konnte nicht bestätigt werden. Bitte Zugang und „Third-party MCP clients“ im Workspace prüfen.'; }
    }
    const base = { mpId: body.mp_id, userId: access.user.id, company: String(brief.business.name ?? '') };
    const view = async (state?: WebsiteState) => ({
      state: state ?? (await deps.store.load(body.mp_id)).state, brief, completeness: completeness(brief), versions: await trustedPrompts(deps, body.mp_id),
      config: { ai_available: !!deps.ai, lovable_connected: connected, connection_error: connectionError, workspace_id: LOVABLE_WORKSPACE_ID, workspace_name: LOVABLE_WORKSPACE_NAME, billing_active: false, billing_blockers: BILLING_BLOCKERS },
    });
    if (body.action === 'state') return json(await view());
    if (body.action === 'acknowledge_uncertain') return json(await view(await acknowledgeUncertain(deps, base)));
    if (body.action === 'generate') {
      if (!body.fallback && !completeness(brief).ready) return json({ error: 'incomplete', message: 'Pflichtdaten fehlen', missing: completeness(brief).missing_required }, 422);
      await generatePrompt(deps, { ...base, brief, extras: body.extras, changeRequest: body.change_request, fallback: body.fallback });
      return json(await view());
    }
    if (body.action === 'save_prompt') { await savePrompt(deps, { ...base, prompt: body.prompt, basedOn: body.based_on }); return json(await view()); }
    if (body.action === 'start') return json(await view(await startBuild(deps, { ...base, version: body.version, newProjectConfirmed: body.new_project_confirmed })));
    if (body.action === 'sync') return json(await view(await syncBuild(deps, base)));
    return json(await view(await linkProject(deps, { ...base, projectId: body.project_id, editorUrl: body.editor_url, previewUrl: body.preview_url })));
  } catch (e) {
    if (e instanceof JobError) return json({ error: e.code, message: e.message }, e.status);
    if (e instanceof McpError) return json({ error: 'connection_failed', message: e.message }, 412);
    console.error('mediapaket-website failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error', message: 'Vorgang konnte nicht abgeschlossen werden' }, 500);
  }
});
