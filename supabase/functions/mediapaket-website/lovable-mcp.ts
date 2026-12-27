// Server-only client for the official Lovable MCP server (https://mcp.lovable.dev). It authenticates with an OAuth
// bearer token (administrator authorization) or a workspace API key (`Lovable-API-Key` header), both documented. No invented endpoints: every tool
// and argument is checked against the server's own tools/list before a call, and unknown replies fail closed.
import { assertPublicUrl } from '../_shared/outbound-url.ts';
export type McpKind = 'auth' | 'contract' | 'remote' | 'uncertain';
export class McpError extends Error {
  constructor(public kind: McpKind, message: string) { super(message); }
}
type Json = Record<string, any>;
type Fetch = typeof fetch;
export interface LovableMcp {
  checkConnection(workspaceId: string): Promise<void>;
  checkProject(projectId: string, workspaceId: string): Promise<void>;
  uploadFile(a: { name: string; type: string; bytes: Uint8Array }): Promise<string>;
  createProject(a: { workspaceId: string; name: string; prompt: string; files?: string[] }): Promise<{ id: string; name: string; editor_url?: string; preview_url?: string; message_id?: string; thread_id?: string }>;
  sendMessage(a: { projectId: string; message: string; files?: string[] }): Promise<{ message_id: string; thread_id?: string }>;
  getMessage(a: { projectId: string; messageId: string; threadId?: string }): Promise<{ status: string; summary?: string }>;
  findProject(a: { workspaceId: string; name: string }): Promise<{ id: string; name: string; editor_url?: string; preview_url?: string } | null>;
  /** Read-only: every https origin Lovable itself reports for this project (published address, connected domains). */
  projectUrls(projectId: string, workspaceId: string): Promise<string[]>;
  /** Read-only discovery: tools of this access that deal with domains or publishing, with their argument names. */
  domainTools(): Promise<{ name: string; args: string[] }[]>;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export type McpAuth = string | { bearer: string };
export function createLovableMcp(auth: McpAuth, fetchFn: Fetch = fetch, url = 'https://mcp.lovable.dev', timeoutMs = 55_000, verifyUploadUrl: (url: string) => Promise<unknown> = assertPublicUrl): LovableMcp {
  let session: string | null = null; let ready = false; let tools: Map<string, Json> | null = null; let seq = 0;

  async function rpc(method: string, params: Json | undefined, notify = false): Promise<Json> {
    const id = notify ? undefined : ++seq;
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(typeof auth === 'string' ? { 'Lovable-API-Key': auth } : { Authorization: `Bearer ${auth.bearer}` }), ...(session ? { 'Mcp-Session-Id': session } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, ...(params ? { params } : {}) }),
      });
    } catch (e) { throw new McpError('uncertain', `Keine Antwort von Lovable (${method}): ${e instanceof Error ? e.name : 'Fehler'}`); }
    if (res.status === 401 || res.status === 403) { await res.body?.cancel(); throw new McpError('auth', `Lovable hat den Zugang abgelehnt (${res.status})`); }
    if (res.status >= 500) { await res.body?.cancel(); throw new McpError('uncertain', `Lovable-Serverfehler ${res.status} (${method})`); }
    if (!res.ok) { const t = (await res.text()).slice(0, 300); throw new McpError('remote', `Lovable ${res.status}: ${t}`); }
    session = res.headers.get('mcp-session-id') ?? session;
    if (notify) { await res.body?.cancel(); return {}; }
    const body = await res.text();
    let msg: Json | undefined;
    if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
      for (const line of body.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        try { const j = JSON.parse(line.slice(5).trim()); if (j.id === id) msg = j; } catch { /* keep scanning */ }
      }
    } else { try { msg = JSON.parse(body); } catch { /* handled below */ } }
    if (!msg) throw new McpError('uncertain', `Unlesbare Antwort von Lovable (${method})`);
    if (msg.error) throw new McpError('remote', `Lovable: ${str(msg.error.message) ?? 'Fehler'}`);
    return msg.result ?? {};
  }

  async function init() {
    if (ready) return;
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'alixwork-mediapaket-website', version: '1' } });
    await rpc('notifications/initialized', undefined, true);
    const list = await rpc('tools/list', {});
    tools = new Map((Array.isArray(list.tools) ? list.tools : []).map((t: Json) => [t.name, t.inputSchema?.properties ?? {}]));
    ready = true;
  }
  /** Keeps only arguments the server declares; a missing required argument is a contract mismatch, never a guess. */
  async function call(name: string, wanted: Json, required: string[]): Promise<Json> {
    await init();
    const props = tools!.get(name);
    if (!props) throw new McpError('contract', `Lovable stellt „${name}“ für diesen Zugang nicht bereit`);
    for (const r of required) if (!(r in props)) throw new McpError('contract', `„${name}“ kennt das erwartete Feld „${r}“ nicht`);
    const args = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => k in props && v !== undefined));
    const result = await rpc('tools/call', { name, arguments: args });
    const text = Array.isArray(result.content) ? result.content.filter((c: Json) => c.type === 'text').map((c: Json) => c.text).join('\n') : '';
    if (result.isError) throw new McpError('remote', `Lovable (${name}): ${text.slice(0, 400) || 'Fehler'}`);
    if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
    try { const j = JSON.parse(text); if (j && typeof j === 'object') return j; } catch { /* not JSON */ }
    throw new McpError('uncertain', `Antwort von „${name}“ nicht auswertbar`);
  }
  /** Lovable answers either flat or with a nested "project" object (build status); each field is read from the outer answer first. */
  const project = (r: Json) => {
    const inner = r.project && typeof r.project === 'object' ? r.project : {};
    const pick = (...names: string[]) => { for (const o of [r, inner]) for (const n of names) { const v = str(o[n]); if (v) return v; } return undefined; };
    return { id: pick('project_id', 'projectId', 'id'), name: pick('name', 'display_name', 'displayName', 'project_name'), editor_url: pick('editor_url', 'editorUrl', 'url'), preview_url: pick('preview_url', 'previewUrl'), workspace_id: pick('workspace_id', 'workspaceId'),
      inner_id: str(inner.project_id) ?? str(inner.projectId) ?? str(inner.id), inner_workspace_id: str(inner.workspace_id) ?? str(inner.workspaceId) };
  };

  /** Proof that the answer describes this project in the fixed workspace. The message names only field names, never values. */
  const owned = (r: Json, projectId: string, workspaceId: string) => {
    const p = project(r);
    if (p.id === projectId && p.workspace_id === workspaceId && (!p.inner_id || p.inner_id === projectId) && (!p.inner_workspace_id || p.inner_workspace_id === workspaceId)) return;
    const inner = r.project && typeof r.project === 'object' ? r.project : r;
    const keys = (o: Json) => Object.keys(o ?? {}).filter((k) => /^[A-Za-z0-9_]{1,40}$/.test(k)).sort().slice(0, 40).join(',');
    throw new McpError('contract', `Projekt gehört nicht nachweislich zum vorgesehenen Workspace (Kennung ${p.id === projectId && (!p.inner_id || p.inner_id === projectId) ? 'passt' : p.id ? 'weicht ab' : 'fehlt'}, Workspace ${p.workspace_id === workspaceId ? 'innen abweichend' : p.workspace_id ? 'weicht ab' : 'fehlt'}; Felder: ${keys(inner)}${inner !== r ? ` | außen: ${keys(r)}` : ''})`);
  };

  const msgId = (r: Json) => str(r.message_id) ?? str(r.messageId) ?? str(r.agent_response?.message_id) ?? str(r.message?.id);
  const threadId = (r: Json) => str(r.thread_id) ?? str(r.threadId) ?? str(r.agent_response?.thread_id);

  return {
    async checkConnection(workspaceId) {
      const r = await call('get_workspace', { workspace_id: workspaceId }, ['workspace_id']);
      const w = r.workspace ?? r;
      if ((str(w.id) ?? str(w.workspace_id) ?? str(w.workspaceId)) !== workspaceId) throw new McpError('contract', 'Der Zugang bestätigt nicht den vorgesehenen Workspace');
      for (const [name, required] of [['create_project', ['workspace_id', 'initial_message']], ['send_message', ['project_id', 'message']], ['get_message', ['project_id', 'message_id']], ['get_project', ['project_id']], ['list_projects', ['workspace_id']], ['get_file_upload_url', ['file_name']]] as [string, string[]][]) {
        const props = tools!.get(name);
        if (!props || required.some((p) => !(p in props))) throw new McpError('contract', `Lovable stellt „${name}“ nicht mit dem benötigten Vertrag bereit`);
      }
      if (!('files' in tools!.get('create_project')!) || !('files' in tools!.get('send_message')!)) throw new McpError('contract', 'Lovable bestätigt keine Originalbild-Anhänge');
    },
    async checkProject(projectId, workspaceId) {
      owned(await call('get_project', { project_id: projectId }, ['project_id']), projectId, workspaceId);
    },
    async uploadFile({ name, type, bytes }) {
      const r = await call('get_file_upload_url', { file_name: name, content_type: type }, ['file_name']);
      const target = str(r.url); const id = str(r.file_id);
      if (!target || !id) throw new McpError('contract', 'Lovable hat keinen gültigen Bild-Upload bestätigt');
      await verifyUploadUrl(target);
      const headers = new Headers();
      for (const [k, v] of Object.entries(r.headers ?? {})) {
        if (typeof v !== 'string' || /^(authorization|cookie|host|lovable-api-key)$/i.test(k)) throw new McpError('contract', 'Unzulässiger Upload-Header');
        headers.set(k, v);
      }
      headers.set('Content-Type', type);
      try {
        const res = await fetchFn(target, { method: 'PUT', headers, body: new Blob([bytes as BlobPart]), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        await res.body?.cancel();
        if (!res.ok) throw new McpError('remote', `Originalbild-Upload fehlgeschlagen (${res.status})`);
      } catch (e) { if (e instanceof McpError) throw e; throw new McpError('remote', 'Originalbild konnte nicht übertragen werden'); }
      return id;
    },
    async createProject({ workspaceId, name, prompt, files }) {
      if (files?.length && !('files' in (await init(), tools!.get('create_project') ?? {}))) throw new McpError('contract', 'Originalbilder können nicht angehängt werden');
      const r = await call('create_project', { workspace_id: workspaceId, initial_message: prompt, name, project_name: name, wait: false, files: files?.map((file_id) => ({ file_id })) }, ['workspace_id', 'initial_message']);
      if (str(r.status) === 'WAITING') throw new McpError('contract', 'Lovable verlangt eine Workspace-Auswahl; es wurde kein Projekt angelegt');
      const p = project(r);
      if (!p.id) throw new McpError('uncertain', 'Lovable hat keine Projektkennung zurückgegeben');
      if (p.workspace_id && p.workspace_id !== workspaceId) throw new McpError('contract', 'Projekt liegt nicht im vorgesehenen Workspace');
      return { id: p.id, name: p.name ?? name, editor_url: p.editor_url, preview_url: p.preview_url, message_id: msgId(r), thread_id: threadId(r) };
    },
    async sendMessage({ projectId, message, files }) {
      if (files?.length && !('files' in (await init(), tools!.get('send_message') ?? {}))) throw new McpError('contract', 'Originalbilder können nicht angehängt werden');
      const r = await call('send_message', { project_id: projectId, message, wait: false, files: files?.map((file_id) => ({ file_id })) }, ['project_id', 'message']);
      const id = msgId(r) ?? str(r.id);
      if (!id) throw new McpError('uncertain', 'Lovable hat keine Nachrichtenkennung zurückgegeben');
      return { message_id: id, thread_id: threadId(r) };
    },
    async getMessage({ projectId, messageId, threadId }) {
      const r = await call('get_message', { project_id: projectId, message_id: messageId, thread_id: threadId, wait_seconds: 5 }, ['project_id', 'message_id']);
      const status = str(r.response?.status) ?? str(r.status);
      if (!status) throw new McpError('uncertain', 'Lovable hat keinen Baustatus zurückgegeben');
      return { status, summary: str(r.response?.summary) ?? str(r.summary) };
    },
    async projectUrls(projectId, workspaceId) {
      const r = await call('get_project', { project_id: projectId }, ['project_id']);
      owned(r, projectId, workspaceId);
      const out = new Set<string>();
      const walk = (v: unknown, depth: number) => {
        if (typeof v === 'string') {
          const s = v.trim();
          if (s.length < 300 && /^https:\/\/\S+$/.test(s)) { try { out.add(new URL(s).origin.toLowerCase()); } catch { /* not a URL */ } }
          else if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(s) && s.length < 254 && /[a-z]/i.test(s.split('.').pop()!)) out.add(`https://${s.toLowerCase()}`);
        } else if (v && typeof v === 'object' && depth < 6) for (const x of Object.values(v)) walk(x, depth + 1);
      };
      walk(r, 0);
      return [...out].slice(0, 40);
    },
    async domainTools() {
      await init();
      return [...tools!.entries()].filter(([name]) => /domain|deploy|publish/i.test(name)).map(([name, props]) => ({ name, args: Object.keys(props).sort() })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async findProject({ workspaceId, name }) {
      const hits: Json[] = []; let cursor: string | undefined;
      for (let page = 0; page < 100; page++) {
        const r = await call('list_projects', { workspace_id: workspaceId, query: name, limit: 100, cursor }, ['workspace_id']);
        const rows = r.projects ?? r.data;
        if (!Array.isArray(rows)) throw new McpError('uncertain', 'Projektliste von Lovable nicht auswertbar');
        hits.push(...rows.map(project).filter((p: Json) => p.id && p.name === name));
        const next = str(r.pagination?.next_cursor);
        if (!next && r.pagination?.has_more) throw new McpError('uncertain', 'Unvollständige Projektliste');
        if (!next) break;
        if (next === cursor || page === 99 || !('cursor' in tools!.get('list_projects')!)) throw new McpError('uncertain', 'Projektliste kann nicht vollständig abgeglichen werden');
        cursor = next;
      }
      if (hits.length > 1) throw new McpError('contract', 'Mehrere Lovable-Projekte mit diesem Namen – bitte manuell verknüpfen');
      return hits[0] ? { id: hits[0].id as string, name, editor_url: hits[0].editor_url, preview_url: hits[0].preview_url } : null;
    },
  };
}
