import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildBrief, emptyState, normalizeWebsiteDomain, LOVABLE_WORKSPACE_ID, type WebsiteState } from '../_shared/mediapaket-website.ts';
import { createLovableMcp, McpError, type LovableMcp } from './lovable-mcp.ts';
import { acknowledgeUncertain, changeDomain, checkDomain, ensureDomain, type DomainProbe, trustedPrompts, generatePrompt, JobError, linkProject, savePrompt, startBuild, syncBuild, type Deps, type PromptVersion, type Store } from './service.ts';
import { prepareOriginalFiles } from './media.ts';
import { backgroundTargets } from './jobs.ts';

// Synthetic fixtures only: in-memory store, fake Lovable, fake AI. Nothing here reaches a real service.
function memory() {
  const states = new Map<string, { state: WebsiteState; rev: number }>(); const prompts = new Map<string, PromptVersion[]>(); const events: { mp: string; type: string }[] = []; const labels = new Map<string, string>();
  const store: Store = {
    load: async (mp) => { const s = states.get(mp); return s ? { state: structuredClone(s.state), rev: String(s.rev) } : { state: emptyState(), rev: null }; },
    save: async (mp, rev, state) => { const cur = states.get(mp); if ((cur ? String(cur.rev) : null) !== rev) return null; const n = (cur?.rev ?? 0) + 1; states.set(mp, { state: structuredClone(state), rev: n }); return String(n); },
    prompts: async (mp) => [...(prompts.get(mp) ?? [])],
    insertPrompt: async (mp, _u, p) => { prompts.set(mp, [...(prompts.get(mp) ?? []), p]); },
    event: async (mp, _u, type) => { events.push({ mp, type }); },
    claimLabel: async (label, mp) => { if (!labels.has(label)) labels.set(label, mp); return labels.get(label) === mp; },
  };
  return { store, states, prompts, events, labels };
}
function fakeMcp(o: Partial<Record<keyof LovableMcp, any>> = {}) {
  const calls: string[] = []; const created: string[] = [];
  const mcp: LovableMcp = {
    checkConnection: async () => {}, checkProject: async () => {}, uploadFile: async () => "file-1",
    createProject: async (a) => { calls.push('create'); if (o.createProject) return o.createProject(a); assertEquals(a.workspaceId, LOVABLE_WORKSPACE_ID); created.push(a.name); return { id: `proj-${created.length}`, name: a.name, editor_url: 'https://lovable.dev/projects/x', preview_url: 'https://preview.example', message_id: 'msg-1' }; },
    sendMessage: async (a) => { calls.push('send'); if (o.sendMessage) return o.sendMessage(a); return { message_id: 'msg-2' }; },
    getMessage: async (a) => { calls.push('get'); return o.getMessage ? o.getMessage(a) : { status: 'completed' }; },
    findProject: async (a) => { calls.push('find'); return o.findProject ? o.findProject(a) : null; },
    projectUrls: async () => { calls.push('urls'); return o.projectUrls ? o.projectUrls() : []; },
    domainTools: async () => [],
  };
  return { mcp, calls, created };
}
const brief = buildBrief({ root: { studio_name: 'Dummy Studio' } });
const LONG = 'Individueller Build-Prompt '.repeat(12);
const deps = (m: ReturnType<typeof memory>, mcp: LovableMcp | null, ai: Deps['ai'] = async () => LONG): Deps => ({ store: m.store, mcp, ai, now: () => new Date('2026-12-25T10:00:00Z'), opId: () => 'op' });
const base = { mpId: 'aaaaaaaa-0000', userId: 'u1', company: 'Dummy Studio' };

Deno.test('Domainänderung: nur öffentliche Hostnamen, keine Pfade, IPs, Ports oder Zugangsdaten', () => {
  assertEquals(normalizeWebsiteDomain(' HTTPS://Hairlessone.DE/ '), 'hairlessone.de');
  for (const h of ['localhost', '127.0.0.1', 'http://hairlessone.de', 'hairlessone.de:443', 'hairlessone.de/seite', 'u:p@hairlessone.de', 'x.local', 'x.internal', 'x.de?x=1', 'x.de\\foo', 'mail.alix-web.com', 'a.b.alix-web.com']) assertEquals(normalizeWebsiteDomain(h), null, h);
});
Deno.test('Domainänderung erhält Projekt, Baustand und Abrechnung; setzt Prüfung zurück und bewahrt Historie', async () => {
  const m = memory(); const s: WebsiteState = { ...emptyState(), status: 'building', project: { id: 'p', name: 'Test', created_at: '2026-12-01' }, billing: { status: 'active', blockers: [], contract_id: 'c' }, domain: { label: 'studio', host: 'studio.alix-web.com', status: 'live', active_url: 'https://studio.alix-web.com', checked_at: '2026-12-24', reserved_at: '2026-12-01' } };
  m.states.set(base.mpId, { state: s, rev: 1 });
  const next = await changeDomain(deps(m, null), { ...base, host: 'hairlessone.de', expectedHost: s.domain!.host, confirm: true });
  assertEquals(next.project, s.project); assertEquals(next.status, s.status); assertEquals(next.billing, s.billing);
  assertEquals(next.domain!.status, 'reserved'); assertEquals(next.domain!.active_url, null); assertEquals(next.domain!.checked_at, null);
  assertEquals(next.domain_history![0].domain, s.domain);
  assertEquals(next.domain_history![0].changed_by, base.userId);
  assertEquals((await changeDomain(deps(m, null), { ...base, host: 'hairlessone.de', expectedHost: 'hairlessone.de', confirm: true })).domain_history!.length, 1);
});
Deno.test('Domainänderung sperrt fehlende Bestätigung, veraltete Anzeige, aktive Sperre, fremde Reservierung und fehlendes Protokoll', async () => {
  const m = memory(); const d = deps(m, null); const a = { ...base, host: 'hairlessone.de', expectedHost: null, confirm: true };
  await assertRejects(() => changeDomain(d, { ...a, confirm: false }), JobError);
  await assertRejects(() => changeDomain(d, { ...a, expectedHost: 'alt.de' }), JobError);
  m.states.set(base.mpId, { rev: 1, state: { ...emptyState(), status: 'starting', lock: { op_id: 'x', at: d.now().toISOString() } } });
  await assertRejects(() => changeDomain(d, a), JobError);
  m.states.clear(); m.labels.set('studio', 'other-package');
  await assertRejects(() => changeDomain(d, { ...a, host: 'studio.alix-web.com' }), JobError);
  d.store.event = async () => { throw new Error('audit unavailable'); };
  await assertRejects(() => changeDomain(d, a)); assertEquals(m.states.size, 0);
});
Deno.test('Eigene Domain wird ohne bestätigte Projektzuordnung nicht kontaktiert; nur bestätigte und erreichbare Adresse wird live', async () => {
  const m = memory(); m.states.set(base.mpId, { rev: 1, state: { ...emptyState(), project: { id: 'p', name: 'Test', created_at: '2026-12-01' }, domain: { label: '', host: 'hairlessone.de', status: 'reserved', active_url: null, reserved_at: '2026-12-01' } } });
  let hits = 0; const f = fakeMcp(); const d = deps(m, f.mcp); d.probe = async () => { hits++; return { reachable: true, same: false, detail: null }; };
  assertEquals((await checkDomain(d, base)).domain!.status, 'reserved'); assertEquals(hits, 0);
  d.mcp = fakeMcp({ projectUrls: () => ['https://hairlessone.de'] }).mcp;
  assertEquals((await checkDomain(d, base)).domain!.status, 'live'); assertEquals(hits, 1);
  d.probe = async () => ({ reachable: false, same: false, detail: 'not reachable' });
  const no = await checkDomain(d, base); assertEquals(no.domain!.status, 'connecting'); assertEquals(no.domain!.active_url, null);
});

Deno.test('Prompt wird vor der Übergabe gespeichert; Zusätze und Bearbeitung erzeugen neue Versionen', async () => {
  const m = memory(); const d = deps(m, null);
  const v1 = await generatePrompt(d, { ...base, brief, extras: 'ruhig' });
  const v2 = await savePrompt(d, { ...base, prompt: LONG + ' bearbeitet', basedOn: 1 });
  const same = await savePrompt(d, { ...base, prompt: v2.prompt, basedOn: 2 });
  const v3 = await generatePrompt(d, { ...base, brief, extras: 'ruhig', fallback: true });
  assertEquals([v1.version, v2.version, same.version, v3.version], [1, 2, 2, 3]);
  assertEquals([v1.source, v2.source, v3.source], ['ai', 'manual', 'fallback']);
  assertEquals(v2.based_on, 1); assertEquals(v1.snapshot, brief); assertEquals(m.prompts.get(base.mpId)!.length, 3);
});
Deno.test('KI nicht verfügbar oder leere Antwort speichert nichts', async () => {
  const m = memory();
  await assertRejects(() => generatePrompt(deps(m, null, null), { ...base, brief, extras: '' }), JobError, 'nicht verfügbar');
  await assertRejects(() => generatePrompt(deps(m, null, async () => 'kurz'), { ...base, brief, extras: '' }), JobError);
  assertEquals(m.prompts.size, 0);
});
Deno.test('Fehlende Lovable-Autorisierung: Verbindung erforderlich, kein Zustand, kein falscher Erfolg', async () => {
  const m = memory(); await generatePrompt(deps(m, null), { ...base, brief, extras: '' });
  const e = await assertRejects(() => startBuild(deps(m, null), base), JobError);
  assertEquals((e as JobError).code, 'connection_required'); assertEquals(m.states.get(base.mpId)!.state.status, 'idle');
  const f = fakeMcp({ createProject: () => { throw new McpError('auth', '401'); } });
  const e2 = await assertRejects(() => startBuild(deps(m, f.mcp), base), JobError);
  assertEquals((e2 as JobError).code, 'connection_required'); assertEquals(m.states.get(base.mpId)!.state.project ?? null, null);
});
Deno.test('Ohne gespeicherten Prompt wird nichts übergeben', async () => {
  const m = memory(); const f = fakeMcp();
  assertEquals(((await assertRejects(() => startBuild(deps(m, f.mcp), base), JobError)) as JobError).code, 'no_prompt'); assertEquals(f.calls, []);
});
Deno.test('Getrennte Projekte je Kunde; Änderung geht an dasselbe Projekt', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' }); await generatePrompt(d, { ...base, mpId: 'bbbbbbbb-0000', brief, extras: '' });
  const a = await startBuild(d, base); const b = await startBuild(d, { ...base, mpId: 'bbbbbbbb-0000' });
  assert(a.project!.id !== b.project!.id); assert(f.created[0] !== f.created[1]);
  await assertRejects(() => startBuild(d, base), JobError, 'läuft bereits'); // Doppelklick während des Baus
  assertEquals((await syncBuild(d, base)).status, 'built');
  await generatePrompt(d, { ...base, brief, extras: '', changeRequest: 'Preise ändern' });
  const again = await startBuild(d, base);
  assertEquals(again.project!.id, a.project!.id); assertEquals(again.message!.prompt_version, 2);
  assertEquals(f.calls.filter((c) => c === 'create').length, 2); assertEquals(f.calls.filter((c) => c === 'send').length, 1);
});
Deno.test('Timeout bei der Anlage: ungewiss, danach Abgleich statt blinder Neuanlage', async () => {
  const m = memory(); let n = 0;
  const f = fakeMcp({ createProject: () => { n++; throw new McpError('uncertain', 'Timeout'); }, findProject: () => ({ id: 'proj-remote', name: 'x' }) });
  const d = deps(m, f.mcp); await generatePrompt(d, { ...base, brief, extras: '' });
  assertEquals(((await assertRejects(() => startBuild(d, base), JobError)) as JobError).code, 'uncertain');
  assertEquals(m.states.get(base.mpId)!.state.status, 'uncertain');
  const s = await startBuild(d, base);
  assertEquals(s.project!.id, 'proj-remote'); assertEquals(n, 1); assertEquals(s.status, 'awaiting_input');
});
Deno.test('Abgleich selbst fehlgeschlagen: weiterhin kein neues Projekt; bestätigt nicht vorhanden: genau eine Neuanlage', async () => {
  const m = memory(); let fail = true; let creates = 0;
  const f = fakeMcp({ createProject: (a: any) => { creates++; if (creates === 1) throw new McpError('uncertain', 'Timeout'); return { id: 'p2', name: a.name, message_id: 'm' }; }, findProject: () => { if (fail) throw new McpError('uncertain', 'Liste nicht lesbar'); return null; } });
  const d = deps(m, f.mcp); await generatePrompt(d, { ...base, brief, extras: '' });
  await assertRejects(() => startBuild(d, base), JobError); await assertRejects(() => startBuild(d, base), JobError);
  assertEquals(creates, 1); assertEquals(m.states.get(base.mpId)!.state.status, 'uncertain');
  fail = false; assertEquals((await startBuild(d, base)).project!.id, 'p2'); assertEquals(creates, 2);
});
Deno.test('Buildfehler: fehlgeschlagen, keine Abrechnung; unbekannter Status ändert nichts', async () => {
  const m = memory(); let reply: any = { status: 'error', summary: 'Build kaputt' };
  const f = fakeMcp({ getMessage: () => { if (reply instanceof Error) throw reply; return reply; } }); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base);
  const failed = await syncBuild(d, base);
  assertEquals(failed.status, 'failed'); assertEquals(failed.billing.status, 'not_started'); assertEquals(failed.built_at ?? null, null); assertEquals(failed.last_error, 'Build kaputt');
  await startBuild(d, base); reply = new McpError('uncertain', 'Timeout');
  const unknown = await syncBuild(d, base); assertEquals(unknown.status, 'building'); assertEquals(unknown.billing.status, 'not_started');
  reply = { status: 'running' }; assertEquals((await syncBuild(d, base)).status, 'building');
});
Deno.test('Erfolgsmeldung mehrfach: ein Ereignis, ein Fertigstellungsdatum; ohne Abrechnungsanbindung bleibt die Abrechnung gesperrt', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base);
  const a = await syncBuild(d, base); const b = await syncBuild({ ...d, now: () => new Date('2027-01-05T10:00:00Z') }, base); await syncBuild(d, base);
  assertEquals(a.status, 'built'); assertEquals(b.built_at, a.built_at); assertEquals(a.billing.service_start, '2026-12-25');
  assertEquals(a.billing.status, 'blocked'); assert(a.billing.blockers.length >= 1);
  assertEquals(m.events.filter((e) => e.type === 'build_built').length, 1); assertEquals(f.calls.filter((c) => c === 'get').length, 1);
});
Deno.test('Neuanlage nur mit ausdrücklicher Bestätigung; manuelles Verknüpfen verhindert Doppelanlage', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' });
  const linked = await linkProject(d, { ...base, projectId: 'manual-1' }); assert(linked.project!.manual);
  await assertRejects(() => linkProject(d, { ...base, projectId: 'manual-2' }), JobError, 'bereits');
  assertEquals((await startBuild(d, base)).project!.id, 'manual-1'); assertEquals(f.calls, ['send']);
  await syncBuild(d, base);
  const fresh = await startBuild(d, { ...base, newProjectConfirmed: true });
  assertEquals(fresh.project!.id, 'proj-1'); assert(m.events.some((e) => e.type === 'project_replaced_confirmed'));
});

// ---- Lovable-Client gegen einen nachgestellten MCP-Server ----
function server(tools: any[], onCall: (name: string, args: any) => any, status = 200) {
  const seen: { name: string; args: any; key: string | null }[] = [];
  const f = (async (_u: any, init: any) => {
    const body = JSON.parse(init.body); const key = new Headers(init.headers).get('Lovable-API-Key');
    if (status !== 200) return new Response('{}', { status });
    const reply = (result: any, sse = false) => sse ? new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      : new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
    if (body.method === 'initialize') return reply({});
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return reply({ tools }, true);
    seen.push({ name: body.params.name, args: body.params.arguments, key });
    return reply(onCall(body.params.name, body.params.arguments));
  }) as typeof fetch;
  return { f, seen };
}
const tool = (name: string, ...props: string[]) => ({ name, inputSchema: { properties: Object.fromEntries(props.map((p) => [p, {}])) } });
const ok = (o: any) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });

Deno.test('Client: Schlüssel im Header, fester Workspace, nur deklarierte Felder', async () => {
  const s = server([tool('create_project', 'workspace_id', 'initial_message', 'name')], () => ok({ project_id: 'p1', message_id: 'm1', url: 'https://lovable.dev/projects/p1' }));
  const r = await createLovableMcp('test-key', s.f).createProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N', prompt: 'P' });
  assertEquals(r.id, 'p1'); assertEquals(r.editor_url, 'https://lovable.dev/projects/p1');
  assertEquals(s.seen[0].args, { workspace_id: LOVABLE_WORKSPACE_ID, initial_message: 'P', name: 'N' }); assertEquals(s.seen[0].key, 'test-key');
});
Deno.test('Client: abweichender Vertrag, fremder Workspace, Ablehnung und Timeout schlagen geschlossen fehl', async () => {
  const kind = async (p: Promise<unknown>) => ((await assertRejects(() => p, McpError)) as McpError).kind;
  const args = { workspaceId: LOVABLE_WORKSPACE_ID, name: 'N', prompt: 'P' };
  assertEquals(await kind(createLovableMcp('k', server([tool('create_project', 'initial_message')], () => ok({ project_id: 'p' })).f).createProject(args)), 'contract');
  assertEquals(await kind(createLovableMcp('k', server([], () => ok({})).f).createProject(args)), 'contract');
  assertEquals(await kind(createLovableMcp('k', server([tool('create_project', 'workspace_id', 'initial_message')], () => ok({ project_id: 'p', workspace_id: 'other' })).f).createProject(args)), 'contract');
  assertEquals(await kind(createLovableMcp('k', server([tool('create_project', 'workspace_id', 'initial_message')], () => ok({ status: 'WAITING' })).f).createProject(args)), 'contract');
  assertEquals(await kind(createLovableMcp('k', server([tool('create_project', 'workspace_id', 'initial_message')], () => ok({ note: 'ohne Kennung' })).f).createProject(args)), 'uncertain');
  assertEquals(await kind(createLovableMcp('k', server([tool('create_project', 'workspace_id', 'initial_message')], () => ({ isError: true, content: [{ type: 'text', text: 'nein' }] })).f).createProject(args)), 'remote');
  assertEquals(await kind(createLovableMcp('k', server([], () => ok({}), 401).f).createProject(args)), 'auth');
  assertEquals(await kind(createLovableMcp('k', (async () => { throw new DOMException('t', 'TimeoutError'); }) as typeof fetch).createProject(args)), 'uncertain');
});
Deno.test('Client: Baustatus und Projektsuche', async () => {
  const s = server([tool('get_message', 'project_id', 'message_id', 'thread_id', 'wait_seconds'), tool('list_projects', 'workspace_id', 'query', 'limit'), tool('send_message', 'project_id', 'message', 'wait')],
    (n) => n === 'get_message' ? ok({ response: { status: 'completed', summary: 'fertig' } }) : n === 'send_message' ? ok({ message_id: 'm9' }) : ok({ projects: [{ id: 'a', name: 'N alt' }, { id: 'b', name: 'N' }] }));
  const c = createLovableMcp('k', s.f);
  assertEquals(await c.getMessage({ projectId: 'p', messageId: 'm' }), { status: 'completed', summary: 'fertig' });
  assertEquals((await c.findProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N' }))!.id, 'b');
  assertEquals(await c.findProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'gibt es nicht' }), null);
  assertEquals((await c.sendMessage({ projectId: 'p', message: 'x' })).message_id, 'm9'); assertEquals(s.seen.at(-1)!.args.wait, false);
});

Deno.test('Untergeschobene oder veränderte Prompt-Zeilen werden nie angezeigt oder an Lovable gesendet', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp); let sent = '';
  f.mcp.createProject = async (a) => { sent = a.prompt; return { id: 'proj-1', name: a.name, message_id: 'msg-1' }; };
  const v1 = await generatePrompt(d, { ...base, brief, extras: '' });
  // A read-only role can insert history rows directly: a new top version and a tampered copy of version 1.
  m.prompts.set(base.mpId, [{ ...v1, prompt: 'Manipuliert '.repeat(30), user_id: 'admin' }, ...m.prompts.get(base.mpId)!, { ...v1, version: 999, prompt: 'Fremd '.repeat(60), user_id: 'admin' }]);
  const list = await trustedPrompts(d, base.mpId);
  assertEquals(list.map((p) => [p.version, p.prompt, p.user_id]), [[1, v1.prompt, 'u1']]);
  await assertRejects(() => startBuild(d, { ...base, version: 999 }), JobError);
  await startBuild(d, base);
  assertEquals(sent, v1.prompt);
  assertEquals((await generatePrompt(d, { ...base, brief, extras: '', fallback: true })).version, 1000);
});
Deno.test('Client: veröffentlichte camelCase-Antwort von create_project wird erkannt und nicht abgewartet', async () => {
  const s = server([tool('create_project', 'workspace_id', 'initial_message', 'project_name', 'wait')], () => ok({ projectId: 'p7', workspaceId: LOVABLE_WORKSPACE_ID, messageId: 'm7', threadId: 't7' }));
  const r = await createLovableMcp('k', s.f).createProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N', prompt: 'P' });
  assertEquals([r.id, r.message_id, r.thread_id], ['p7', 'm7', 't7']);
  assertEquals(s.seen[0].args, { workspace_id: LOVABLE_WORKSPACE_ID, initial_message: 'P', project_name: 'N', wait: false });
  const other = server([tool('create_project', 'workspace_id', 'initial_message')], () => ok({ projectId: 'p', workspaceId: 'other' }));
  assertEquals(((await assertRejects(() => createLovableMcp('k', other.f).createProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N', prompt: 'P' }), McpError)) as McpError).kind, 'contract');
  const g = server([tool('get_message', 'project_id', 'message_id')], () => ok({ status: 'in_progress' }));
  assertEquals((await createLovableMcp('k', g.f).getMessage({ projectId: 'p', messageId: 'm' })).status, 'in_progress');
});

Deno.test('Originalbilder: nur zugängliche Bilder, neutrale Dateinamen, kein stilles Abschneiden', async () => {
  const uploaded: any[] = []; const read: string[] = [];
  const f = fakeMcp(); f.mcp.uploadFile = async (a) => { uploaded.push(a); return `file-${uploaded.length}`; };
  const image = { scope: null, approval_status: 'pending', mime_type: 'image/webp', storage_path: 'package/photo.webp', original_filename: 'private-id.webp' };
  const ids = await prepareOriginalFiles([image, { ...image, scope: 'internal' }, { ...image, approval_status: 'rejected' }, { ...image, mime_type: 'application/pdf' }], async (p) => { read.push(p); return new Uint8Array([1,2]); }, f.mcp);
  assertEquals(ids, ['file-1']); assertEquals(read, ['package/photo.webp']); assertEquals(uploaded[0].name, 'Originalbild-01.webp');
  assertEquals((await prepareOriginalFiles(Array(11).fill(image), async () => new Uint8Array([1]), fakeMcp().mcp)).length, 11);
  assertEquals(uploaded.length, 1);
  assertEquals((await prepareOriginalFiles(Array(10).fill(image), async () => new Uint8Array([1]), fakeMcp().mcp)).length, 10);
  await assertRejects(() => prepareOriginalFiles([image], async () => new Uint8Array(), f.mcp), JobError);
  assertEquals(uploaded.length, 1);
});
Deno.test('Ungewisse Änderung am bestehenden Projekt wird niemals automatisch erneut gesendet', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base);
  f.mcp.sendMessage = async () => { throw new McpError('uncertain', 'Keine Antwort'); };
  await assertRejects(() => startBuild(d, base), JobError);
  assertEquals(m.states.get(base.mpId)!.state.status, 'uncertain');
  await assertRejects(() => startBuild(d, base), JobError, 'läuft bereits');
  await acknowledgeUncertain(d, base);
  assertEquals(m.states.get(base.mpId)!.state.status, 'awaiting_input');
  assertEquals(m.states.get(base.mpId)!.state.message, null);
});
Deno.test('Vorübergehender Fehler vor Versand sperrt nicht dauerhaft; Bildfehler gibt Auftragsreservierung frei', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base);
  f.mcp.checkConnection = async () => { throw new McpError('uncertain', 'Verbindung unterbrochen'); };
  await assertRejects(() => startBuild(d, base), JobError);
  assertEquals(m.states.get(base.mpId)!.state.status, 'failed');
  f.mcp.checkConnection = async () => {};
  await assertRejects(() => startBuild({ ...d, prepareFiles: async () => { throw new JobError('media_unavailable', 'Bild fehlt'); } }, base), JobError);
  assertEquals(m.states.get(base.mpId)!.state.lock, null);
  assertEquals((await startBuild(d, base)).status, 'building');
});
Deno.test('Fremdes manuelles Projekt wird vor Speicherung und Versand abgewiesen', async () => {
  const m = memory(); const f = fakeMcp(); f.mcp.checkProject = async () => { throw new McpError('contract', 'Fremder Workspace'); };
  await assertRejects(() => linkProject(deps(m, f.mcp), { ...base, projectId: 'foreign' }), McpError);
  assertEquals(m.states.size, 0); assertEquals(f.calls, []);
});
Deno.test('Originalbild-Dateikennungen werden beim Erstellen und Ändern mitgegeben', async () => {
  const m = memory(); const f = fakeMcp(); const seen: any[] = [];
  f.mcp.createProject = async (a) => { seen.push(a.files); return { id: 'p', name: a.name, message_id: 'm' }; };
  f.mcp.sendMessage = async (a) => { seen.push(a.files); return { message_id: 'm2' }; };
  const d = { ...deps(m, f.mcp), prepareFiles: async () => ['image-1', 'image-2'] };
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base); await startBuild(d, base);
  assertEquals(seen, [['image-1', 'image-2'], ['image-1', 'image-2']]);
});
Deno.test('Projektsuche prüft auch weitere Seiten vor einer möglichen Neuanlage', async () => {
  const s = server([tool('list_projects', 'workspace_id', 'query', 'limit', 'cursor')], (_n, a) => ok(a.cursor ? { data: [{ id: 'p', name: 'N' }], pagination: { next_cursor: null } } : { data: [], pagination: { next_cursor: 'next' } }));
  assertEquals((await createLovableMcp('k', s.f).findProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N' }))!.id, 'p');
  assertEquals(s.seen.length, 2);
});
Deno.test('Upload verwendet nur bestätigte Adresse und gibt keinen API-Schlüssel an den Upload weiter', async () => {
  const s = server([tool('get_file_upload_url', 'file_name', 'content_type')], () => ok({ url: 'https://uploads.example/image', file_id: 'f', headers: { 'x-upload': 'ok' } }));
  let put = false;
  const fetcher = (async (u: any, init: any) => {
    if (String(u).startsWith('https://uploads.example')) { put = true; assertEquals(new Headers(init.headers).get('Lovable-API-Key'), null); assertEquals(init.redirect, 'error'); return new Response(null, { status: 200 }); }
    return s.f(u, init);
  }) as typeof fetch;
  const c = createLovableMcp('secret', fetcher, 'https://mcp.lovable.dev', 1000, async () => {});
  assertEquals(await c.uploadFile({ name: 'original.webp', type: 'image/webp', bytes: new Uint8Array([1]) }), 'f'); assert(put);
  put = false;
  await assertRejects(() => createLovableMcp('secret', fetcher, 'https://mcp.lovable.dev', 1000, async () => { throw new Error('private host'); }).uploadFile({ name: 'x', type: 'image/webp', bytes: new Uint8Array([1]) }));
  assertEquals(put, false);
});
Deno.test('Client übergibt Bilder als vom echten Werkzeug deklarierte file_id-Objekte', async () => {
  const s = server([tool('create_project', 'workspace_id', 'initial_message', 'files'), tool('send_message', 'project_id', 'message', 'files')], () => ok({ projectId: 'p', agent_response: { message_id: 'm', thread_id: 't' } }));
  const c = createLovableMcp('k', s.f);
  const p = await c.createProject({ workspaceId: LOVABLE_WORKSPACE_ID, name: 'N', prompt: 'P', files: ['f1'] });
  assertEquals(p.message_id, 'm'); assertEquals(p.thread_id, 't'); assertEquals(s.seen[0].args.files, [{ file_id: 'f1' }]);
  await c.sendMessage({ projectId: 'p', message: 'P', files: ['f2'] }); assertEquals(s.seen[1].args.files, [{ file_id: 'f2' }]);
});

Deno.test('Restbilder: 21 Bilder in 10/10/1, gleiches Projekt, Rechnung erst nach letztem bestätigten Schritt', async () => {
  const m = memory(); const sent: any[] = []; let invoices = 0;
  const f = fakeMcp({ createProject: (a: any) => { sent.push(a); return { id: 'p', name: 'dummy', message_id: 'm0' }; }, sendMessage: (a: any) => { sent.push(a); return { message_id: 'm' + sent.length }; } });
  const d = { ...deps(m, f.mcp), prepareFiles: async () => Array.from({ length: 21 }, (_, i) => 'file-' + i), billing: { activate: async () => { invoices++; return { contract_id: 'c' }; } } };
  await generatePrompt(d, { ...base, brief, extras: '' });
  const start = await startBuild(d, base); assertEquals(start.media_pending?.map(b => b.length), [10, 1]);
  await Promise.all([syncBuild(d, base), syncBuild(d, base)]);
  assertEquals(sent.length, 2); assertEquals(invoices, 0);
  await syncBuild(d, base); assertEquals(sent.length, 3); assertEquals(invoices, 0);
  assertEquals(sent.map(a => a.files.length), [10, 10, 1]);
  assertEquals(sent.slice(1).map(a => a.projectId), ['p', 'p']);
  assertEquals(sent.flatMap(a => a.files), Array.from({ length: 21 }, (_, i) => 'file-' + i));
  assertEquals((await syncBuild(d, base)).status, 'built'); assertEquals(invoices, 1);
  await syncBuild(d, base); assertEquals(sent.length, 3); assertEquals(invoices, 1);
});
Deno.test('Restbilder: ungewisse Nachlieferung wird weder wiederholt noch abgerechnet', async () => {
  const m = memory(); let sends = 0; let invoices = 0;
  const f = fakeMcp({ sendMessage: () => { sends++; throw new McpError('uncertain', 'timeout'); } });
  const d = { ...deps(m, f.mcp), prepareFiles: async () => Array.from({ length: 11 }, (_, i) => 'f' + i), billing: { activate: async () => { invoices++; return {}; } } };
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base);
  assertEquals((await syncBuild(d, base)).status, 'uncertain');
  await syncBuild(d, base); assertEquals(sends, 1); assertEquals(invoices, 0);
});
Deno.test('Restbilder: laufender oder fehlgeschlagener Schritt löst keine Nachlieferung aus', async () => {
  for (const status of ['in_progress', 'failed']) {
    const m = memory(); const f = fakeMcp({ getMessage: () => ({ status }) });
    const d = { ...deps(m, f.mcp), prepareFiles: async () => Array.from({ length: 11 }, (_, i) => 'f' + i) };
    await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base);
    assertEquals(f.calls.filter(c => c === 'send').length, 0);
  }
});

// ---------- Adresse unter alix-web.com (nur künstliche Daten) ----------
const addr = (mpId: string, company = 'Beautystudio', city = 'Berlin') => ({ mpId, userId: 'u1', company, city });
const probing = (m: ReturnType<typeof memory>, mcp: LovableMcp | null, probe: (host: string, compare: string[]) => Promise<DomainProbe>): Deps => ({ ...deps(m, mcp), probe });
Deno.test('Adresse: gleiche Namen erhalten verschiedene Adressen, Wiederholung und Umbenennung ändern nichts', async () => {
  const m = memory(); const d = deps(m, null);
  const [a, b] = await Promise.all([ensureDomain(d, addr('aaaaaaaa-1')), ensureDomain(d, addr('bbbbbbbb-2'))]);
  assertEquals([a.domain!.host, b.domain!.host].sort(), ['beautystudio-berlin-2.alix-web.com', 'beautystudio-berlin.alix-web.com']);
  assertEquals(a.domain!.status, 'reserved'); assertEquals(a.domain!.active_url, null);
  const again = await ensureDomain(d, addr('aaaaaaaa-1', 'Ganz anderer Name', 'Hamburg'));
  assertEquals(again.domain, a.domain, 'a stored address is never replaced');
  assertEquals(m.events.filter((e) => e.type === 'domain_reserved').length, 2);
  assertEquals(m.labels.size, 2);
});
Deno.test('Adresse: abgebrochene Reservierung wird beim nächsten Versuch übernommen statt neu vergeben', async () => {
  const m = memory(); m.labels.set('beautystudio-berlin', 'aaaaaaaa-1'); // label claimed, state write lost
  const s = await ensureDomain(deps(m, null), addr('aaaaaaaa-1'));
  assertEquals(s.domain!.label, 'beautystudio-berlin'); assertEquals(m.labels.size, 1);
});
Deno.test('Adresse: Reservierung berührt weder Auftrag noch Abrechnung und startet nichts bei Lovable', async () => {
  const m = memory(); const f = fakeMcp(); const d = deps(m, f.mcp);
  let billed = 0; d.billing = { activate: async () => { billed++; return { contract_id: 'c1', invoice: { existing: false } }; } };
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base);
  const before = (await m.store.load(base.mpId)).state;
  const s = await ensureDomain(d, addr(base.mpId));
  assertEquals(billed, 1); assertEquals(s.status, before.status); assertEquals(s.billing, before.billing); assertEquals(s.project, before.project);
  assertEquals(f.calls.filter((c) => c === 'create' || c === 'send').length, 1);
  await checkDomain({ ...d, probe: async () => ({ reachable: true, same: true, detail: null }) }, base);
  assertEquals(billed, 1, 'a status check never triggers billing');
});
Deno.test('Adressstatus: live nur mit Antwort und Nachweis des Projekts; sonst der tatsächliche Stand', async () => {
  const cases: [string[], DomainProbe, string, boolean][] = [
    [[], { reachable: false, same: false, detail: 'Kein gültiger DNS-Eintrag' }, 'reserved', false],
    [['https://beautystudio-berlin.alix-web.com'], { reachable: false, same: false, detail: 'Kein Zertifikat' }, 'connecting', false],
    [['https://x.lovable.app'], { reachable: true, same: false, detail: null }, 'reachable', false],
    [['https://beautystudio-berlin.alix-web.com'], { reachable: true, same: false, detail: null }, 'live', true],
    [['https://x.lovable.app'], { reachable: true, same: true, detail: null }, 'live', true],
  ];
  for (const [urls, probe, status, live] of cases) {
    const m = memory(); const f = fakeMcp({ projectUrls: () => urls }); const d = probing(m, f.mcp, async () => probe);
    await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await ensureDomain(d, addr(base.mpId));
    const s = await checkDomain(d, base);
    assertEquals(s.domain!.status, status); assertEquals(s.domain!.active_url, live ? 'https://beautystudio-berlin.alix-web.com' : null);
    assertEquals(!!s.domain!.last_error, !live); assert(!f.calls.includes('send'), 'a check sends nothing to Lovable');
  }
});
Deno.test('Adressstatus: Zeitüberschreitung oder Lovable-Ausfall behält den letzten Stand und bestätigt nichts', async () => {
  const m = memory(); let urls: () => string[] = () => ['https://beautystudio-berlin.alix-web.com'];
  const f = fakeMcp({ projectUrls: () => urls() }); let probe: DomainProbe = { reachable: true, same: false, detail: null };
  const d = probing(m, f.mcp, async () => probe);
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await ensureDomain(d, addr(base.mpId));
  probe = { reachable: null, same: false, detail: 'Zeitüberschreitung' };
  const waiting = await checkDomain(d, base);
  assertEquals(waiting.domain!.status, 'reserved'); assert(waiting.domain!.last_error!.includes('nicht bestätigt'));
  probe = { reachable: true, same: false, detail: null };
  assertEquals((await checkDomain(d, base)).domain!.status, 'live');
  urls = () => { throw new McpError('uncertain', 'timeout'); };
  const kept = await checkDomain(d, base);
  assertEquals(kept.domain!.status, 'live'); assert(kept.domain!.last_error!.includes('Lovable-Projektabfrage'));
  const failing = probing(m, f.mcp, async () => { throw new Error('boom'); });
  assertEquals((await checkDomain(failing, base)).domain!.status, 'live');
});
Deno.test('Hintergrundlauf prüft nur reservierte, noch nicht bestätigte Adressen mit Projekt', () => {
  const now = Date.parse('2026-12-25T10:00:00Z');
  const dom = (status: 'reserved' | 'live', reserved_at = '2026-12-24T10:00:00Z') => ({ label: 'x', host: 'x.alix-web.com', reserved_at, status, active_url: null });
  const project = { id: 'p', name: 'n', created_at: '2026-12-24T10:00:00Z' };
  const rows = [
    { mpId: 'open', state: { ...emptyState(), project, domain: dom('reserved') } },
    { mpId: 'live', state: { ...emptyState(), project, domain: dom('live') } },
    { mpId: 'noproject', state: { ...emptyState(), domain: dom('reserved') } },
    { mpId: 'old', state: { ...emptyState(), project, domain: dom('reserved', '2026-10-01T10:00:00Z') } },
  ];
  assertEquals(backgroundTargets(rows, now).domains, ['open']);
});
Deno.test('Lovable-Zugang: Projektadressen und Domain-Werkzeuge werden nur gelesen', async () => {
  const sent: string[] = [];
  const fetchFn = (async (_u: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body)); sent.push(b.method === 'tools/call' ? b.params.name : b.method);
    const reply = (result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: b.id, result }), { headers: { 'content-type': 'application/json' } });
    if (b.method === 'tools/list') return reply({ tools: [{ name: 'get_project', inputSchema: { properties: { project_id: {} } } }, { name: 'deploy_project', inputSchema: { properties: { project_id: {} } } }] });
    if (b.method === 'tools/call') return reply({ structuredContent: { project: { id: 'p1', workspace_id: LOVABLE_WORKSPACE_ID, name: 'Dummy', url: 'https://dummy.lovable.app/', custom_domains: ['Dummy-Studio.alix-web.com'], note: 'kein link' } } });
    return reply({});
  }) as unknown as typeof fetch;
  const mcp = createLovableMcp({ bearer: 't' }, fetchFn);
  assertEquals((await mcp.projectUrls('p1', LOVABLE_WORKSPACE_ID)).sort(), ['https://dummy-studio.alix-web.com', 'https://dummy.lovable.app']);
  assertEquals(await mcp.domainTools(), [{ name: 'deploy_project', args: ['project_id'] }]);
  await assertRejects(() => mcp.projectUrls('p1', 'workspace_other'), McpError);
  assert(!sent.includes('deploy_project'), 'nothing is published by a check');
});
Deno.test('Adresse: laufende Übergabe an Lovable wird weder durch Reservierung noch durch Statusprüfung gestört', async () => {
  const m = memory(); let duringSend: (() => Promise<void>) | null = null;
  const f = fakeMcp({ sendMessage: async () => { await duringSend?.(); return { message_id: 'msg-change' }; } });
  const d = probing(m, f.mcp, async () => ({ reachable: false, same: false, detail: 'x' }));
  await generatePrompt(d, { ...base, brief, extras: '' }); await startBuild(d, base); await syncBuild(d, base); await ensureDomain(d, addr(base.mpId));
  duringSend = async () => { const before = m.states.get(base.mpId)!.rev; await checkDomain(d, base); assertEquals(m.states.get(base.mpId)!.rev, before, 'no write while the start holds the lock'); };
  const s = await startBuild(d, base);
  assertEquals(s.status, 'building'); assertEquals(s.message!.id, 'msg-change');
  const locked = { ...emptyState(), status: 'starting' as const, lock: { op_id: 'o', at: '2026-12-25T09:59:00Z' }, project: { id: 'p', name: 'n', created_at: '2026-12-24T10:00:00Z' }, domain: s.domain! };
  assertEquals(backgroundTargets([{ mpId: 'x', state: locked }], Date.parse('2026-12-25T10:00:00Z')).domains, []);
  assertEquals(backgroundTargets([{ mpId: 'x', state: locked }], Date.parse('2026-12-25T10:30:00Z')).domains, ['x'], 'an expired lock no longer blocks checks');
  const m2 = memory(); m2.states.set('mp-l', { state: { ...emptyState(), status: 'starting', lock: { op_id: 'o', at: '2026-12-25T09:59:00Z' } }, rev: 1 });
  assertEquals((await ensureDomain(deps(m2, null), addr('mp-l'))).domain ?? null, null); assertEquals(m2.states.get('mp-l')!.rev, 1);
});
Deno.test('Client: echte Antwortform mit Workspace außen und Baustatus innen wird anerkannt, fremde abgelehnt', async () => {
  const real = (o: any = {}) => ok({ id: 'p1', workspace_id: LOVABLE_WORKSPACE_ID, name: 'N', preview_url: 'https://id-preview--p1.lovable.app', project: { id: 'p1', status: 'completed', url: 'https://lovable.dev/projects/p1', agentFinished: true }, ...o });
  const c = (answer: any) => createLovableMcp('k', server([tool('get_project', 'project_id')], () => answer).f);
  await c(real()).checkProject('p1', LOVABLE_WORKSPACE_ID);
  assert((await c(real()).projectUrls('p1', LOVABLE_WORKSPACE_ID)).includes('https://id-preview--p1.lovable.app'));
  for (const bad of [real({ workspace_id: 'workspace_other' }), real({ workspace_id: undefined }), real({ id: 'p2' }), real({ project: { id: 'p2' } }), real({ project: { id: 'p1', workspace_id: 'workspace_other' } })]) {
    const e = await assertRejects(() => c(bad).checkProject('p1', LOVABLE_WORKSPACE_ID), McpError) as McpError;
    assertEquals(e.kind, 'contract'); assert(!e.message.includes('workspace_other'), 'names fields only, never values');
  }
});
