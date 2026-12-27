// Website job rules with injected storage, AI and Lovable access, so every path is testable without a backend.
import { berlinDate, domainCandidates, emptyState, lockActive, normalizeWebsiteDomain, WEB_DOMAIN, type DomainStatus, LOVABLE_WORKSPACE_ID, projectName, promptInput, PROMPT_SYSTEM, fallbackPrompt, remoteToStatus, startDecision, type WebsiteBrief, type WebsiteState } from '../_shared/mediapaket-website.ts';
import { MAX_ORIGINAL_FILES } from './media.ts';
import { McpError, type LovableMcp } from './lovable-mcp.ts';

export interface PromptVersion { version: number; prompt: string; extras: string; change_request: string; source: 'ai' | 'manual' | 'fallback'; snapshot: WebsiteBrief | null; based_on?: number | null; created_at?: string; user_id?: string | null }
export interface Store {
  load(mpId: string): Promise<{ state: WebsiteState; rev: string | null }>;
  /** Compare-and-swap on the revision; null means another request won. */
  save(mpId: string, rev: string | null, state: WebsiteState, userId: string | null): Promise<string | null>;
  prompts(mpId: string): Promise<PromptVersion[]>;
  insertPrompt(mpId: string, userId: string, p: PromptVersion): Promise<void>;
  event(mpId: string, userId: string | null, type: string, data: Record<string, unknown>): Promise<void>;
  /** Atomic claim of one address label (unique key). True when the label is free or already belongs to this package. */
  claimLabel?(label: string, mpId: string): Promise<boolean>;
}
export interface DomainProbe { reachable: boolean | null; same: boolean; detail: string | null }
/** Protected billing step: first invoice and yearly contract exactly once, decided by the database from the stored build state. */
export interface Billing { activate(mpId: string, userId: string | null): Promise<Record<string, any>> }
export interface Deps { store: Store; mcp: LovableMcp | null; billing?: Billing | null; prepareFiles?: () => Promise<string[]>; probe?: (host: string, compare: string[]) => Promise<DomainProbe>; ai: ((system: string, input: string) => Promise<string>) | null; now: () => Date; opId: () => string }
export class JobError extends Error { constructor(public code: string, message: string, public status = 409) { super(message); } }

export const BILLING_BLOCKERS = ['Abrechnungsanbindung ist in dieser Umgebung nicht verfügbar'];
const BILLING_REASON: Record<string, string> = {
  not_built: 'Website ist nicht als erfolgreich erstellt bestätigt',
  package_missing: 'Mediapaket nicht gefunden',
  tenant_not_supported: 'Automatische Rechnung ist nur für Alix Deutschland eingerichtet – bitte Buchhaltung prüfen',
  tenant_locked: 'Mandant ist für neue Belege gesperrt',
  customer_locked: 'Kunde gehört zu einem gesperrten Mandanten – keine neue Rechnung',
  customer_missing: 'Kunde des Mediapakets nicht gefunden',
  tax_review: 'Kunde außerhalb Deutschlands – die anwendbare MwSt. muss die Buchhaltung prüfen; es wurde keine Rechnung erzeugt',
};
/** Runs the protected billing step for a build already stored as successful. Failed or unverified builds never reach it. */
export async function applyBilling(d: Deps, a: { mpId: string; userId: string | null }): Promise<WebsiteState> {
  let { state, rev } = await d.store.load(a.mpId);
  if (state.status !== 'built' || state.media_pending?.length || !d.billing) return state;
  let billing: WebsiteState['billing']; let created = false; let result: Record<string, any> = {};
  try {
    result = await d.billing.activate(a.mpId, a.userId);
    const reason = result.blocked ?? result.skipped;
    if (reason) billing = { ...state.billing, status: 'blocked', blockers: [BILLING_REASON[String(reason)] ?? 'Abrechnung nicht möglich – bitte Buchhaltung prüfen'] };
    else if (result.contract_id) { billing = { ...state.billing, status: 'active', blockers: [], contract_id: String(result.contract_id) }; created = result.invoice?.existing === false; }
    else billing = { ...state.billing, status: 'error', blockers: ['Abrechnung lieferte kein auswertbares Ergebnis'] };
  } catch { billing = { ...state.billing, status: 'error', blockers: ['Rechnung konnte nicht angelegt werden; der nächste Hintergrundlauf versucht es erneut, ohne doppelt zu berechnen'] }; }
  for (let i = 0; i < 3; i++) {
    const next = { ...state, billing };
    if (await d.store.save(a.mpId, rev, next, a.userId)) { state = next; break; }
    ({ state, rev } = await d.store.load(a.mpId));
  }
  if (created) await d.store.event(a.mpId, a.userId, 'billing_first_invoice', { contract_id: result.contract_id, invoice_id: result.invoice?.invoice_id, number: result.invoice?.number });
  return state;
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Only versions this service signed in the admin-only state row count. The history table accepts inserts from
 *  read-only roles, so an unsigned or altered row is never shown, edited or sent, and the editor comes from the signature. */
export async function trustedPrompts(d: Deps, mpId: string): Promise<PromptVersion[]> {
  const [{ state }, rows] = await Promise.all([d.store.load(mpId), d.store.prompts(mpId)]);
  const sigs = state.prompt_sigs ?? {};
  const out: PromptVersion[] = []; const seen = new Set<number>();
  for (const r of rows) {
    const sig = sigs[String(r.version)];
    if (!sig || seen.has(r.version) || typeof r.prompt !== 'string' || (await sha256(r.prompt)) !== sig.h) continue;
    seen.add(r.version); out.push({ ...r, user_id: sig.by });
  }
  return out;
}

async function reserveVersion(d: Deps, mpId: string, userId: string, prompt: string): Promise<number> {
  const h = await sha256(prompt);
  for (let i = 0; i < 4; i++) {
    const { state, rev } = await d.store.load(mpId);
    const existing = (await d.store.prompts(mpId)).reduce((m, p) => Math.max(m, p.version), 0);
    const next = Math.max(state.prompt_version, existing) + 1;
    if (await d.store.save(mpId, rev, { ...state, prompt_version: next, prompt_sigs: { ...(state.prompt_sigs ?? {}), [String(next)]: { h, by: userId } } }, userId)) return next;
  }
  throw new JobError('busy', 'Gleichzeitige Änderung – bitte erneut versuchen');
}

export async function generatePrompt(d: Deps, a: { mpId: string; userId: string; brief: WebsiteBrief; extras: string; changeRequest?: string; fallback?: boolean }) {
  let prompt: string; let source: PromptVersion['source'];
  if (a.fallback) { prompt = fallbackPrompt(a.brief, a.extras); source = 'fallback'; }
  else {
    if (!d.ai) throw new JobError('ai_unavailable', 'KI-Anbindung ist nicht verfügbar', 503);
    prompt = (await d.ai(PROMPT_SYSTEM, promptInput(a.brief, a.extras, a.changeRequest ?? ''))).trim(); source = 'ai';
    if (prompt.length < 200) throw new JobError('ai_empty', 'Die KI hat keinen verwertbaren Prompt geliefert', 502);
  }
  const version = await reserveVersion(d, a.mpId, a.userId, prompt);
  const row: PromptVersion = { version, prompt, extras: a.extras, change_request: a.changeRequest ?? '', source, snapshot: a.brief };
  await d.store.insertPrompt(a.mpId, a.userId, row);
  return row;
}

export async function savePrompt(d: Deps, a: { mpId: string; userId: string; prompt: string; basedOn: number }) {
  const base = (await trustedPrompts(d, a.mpId)).find((p) => p.version === a.basedOn);
  if (!base) throw new JobError('not_found', 'Ausgangsversion nicht gefunden', 404);
  if (base.prompt === a.prompt) return base;
  const version = await reserveVersion(d, a.mpId, a.userId, a.prompt);
  const row: PromptVersion = { version, prompt: a.prompt, extras: base.extras, change_request: base.change_request, source: 'manual', snapshot: base.snapshot, based_on: base.version };
  await d.store.insertPrompt(a.mpId, a.userId, row);
  return row;
}

export async function startBuild(d: Deps, a: { mpId: string; userId: string; company: string; version?: number; newProjectConfirmed?: boolean }): Promise<WebsiteState> {
  if (!d.mcp) throw new JobError('connection_required', 'Lovable-Verbindung ist nicht eingerichtet', 412);
  const prompts = await trustedPrompts(d, a.mpId);
  const prompt = a.version ? prompts.find((p) => p.version === a.version) : prompts.sort((x, y) => y.version - x.version)[0];
  if (!prompt) throw new JobError('no_prompt', 'Es ist noch kein Prompt gespeichert', 422);
  const loaded = await d.store.load(a.mpId);
  let state = loaded.state;
  if (a.newProjectConfirmed && state.project && startDecision(state, d.now().getTime()) !== 'busy') {
    await d.store.event(a.mpId, a.userId, 'project_replaced_confirmed', { previous: state.project });
    state = { ...state, project: null, message: null, status: 'idle', attempted_name: undefined };
  }
  const decision = startDecision(state, d.now().getTime());
  if (decision === 'busy') throw new JobError('busy', 'Es läuft bereits ein Auftrag für diese Website');
  const name = state.attempted_name ?? projectName(a.company, a.mpId) + (a.newProjectConfirmed ? ` ${berlinDate(d.now())}` : '');
  const at = d.now().toISOString();
  let rev = await d.store.save(a.mpId, loaded.rev, { ...state, status: 'starting', lock: { op_id: d.opId(), at }, attempted_name: state.project ? undefined : name, last_error: null }, a.userId);
  if (!rev) throw new JobError('busy', 'Es läuft bereits ein Auftrag für diese Website');
  const finish = async (next: WebsiteState, event: string, data: Record<string, unknown>) => {
    rev = await d.store.save(a.mpId, rev, { ...next, lock: null, last_sync: d.now().toISOString() }, a.userId);
    if (!rev) throw new JobError('state_conflict', 'Auftragsstand konnte nicht gespeichert werden', 500);
    await d.store.event(a.mpId, a.userId, event, data);
    return { ...next, lock: null };
  };
  const prepareBatch = async () => {
    const all = await d.prepareFiles?.() ?? [];
    const pending: string[][] = [];
    for (let i = MAX_ORIGINAL_FILES; i < all.length; i += MAX_ORIGINAL_FILES) pending.push(all.slice(i, i + MAX_ORIGINAL_FILES));
    state = { ...state, media_pending: pending };
    const saved = await d.store.save(a.mpId, rev, { ...state, status: 'starting', lock: { op_id: d.opId(), at } }, a.userId);
    if (!saved) throw new JobError('state_conflict', 'Bildpakete konnten nicht gesichert werden', 500);
    rev = saved;
    return all.slice(0, MAX_ORIGINAL_FILES);
  };
  let remoteWriteStarted = false;
  try {
    await d.mcp.checkConnection(LOVABLE_WORKSPACE_ID);
    if (decision === 'reconcile') {
      // A create request may have succeeded remotely: look first, create only when Lovable confirms absence.
      const found = await d.mcp.findProject({ workspaceId: LOVABLE_WORKSPACE_ID, name });
      if (found) return await finish({ ...state, status: 'awaiting_input', attempted_name: undefined, project: { ...found, created_at: at }, message: null,
        last_error: 'Projekt nach unterbrochener Anlage wiedergefunden. Baustand in Lovable prüfen oder Änderung senden.' }, 'project_adopted', { project_id: found.id });
    }
    if (decision === 'send') {
      await d.mcp.checkProject(state.project!.id, LOVABLE_WORKSPACE_ID);
      const files = await prepareBatch();
      remoteWriteStarted = true;
      const m = await d.mcp.sendMessage({ projectId: state.project!.id, message: prompt.prompt, files });
      return await finish({ ...state, status: 'building', built_at: state.built_at ?? null, message: { id: m.message_id, thread_id: m.thread_id, prompt_version: prompt.version, sent_at: at } }, 'message_sent', { project_id: state.project!.id, prompt_version: prompt.version });
    }
    const files = await prepareBatch();
    remoteWriteStarted = true;
    const p = await d.mcp.createProject({ workspaceId: LOVABLE_WORKSPACE_ID, name, prompt: prompt.prompt, files });
    return await finish({ ...state, status: p.message_id ? 'building' : 'awaiting_input', attempted_name: undefined,
      project: { id: p.id, name: p.name, editor_url: p.editor_url, preview_url: p.preview_url, created_at: at },
      message: p.message_id ? { id: p.message_id, thread_id: p.thread_id, prompt_version: prompt.version, sent_at: at } : null,
      last_error: p.message_id ? null : 'Projekt angelegt, aber ohne Baukennung. Baustand in Lovable prüfen.' }, 'project_created', { project_id: p.id, prompt_version: prompt.version });
  } catch (e) {
    if (e instanceof JobError) {
      await finish({ ...state, status: 'failed', last_error: e.message }, 'start_failed', { kind: 'validation', message: e.message, decision });
      throw e;
    }
    const kind = e instanceof McpError ? e.kind : 'uncertain';
    const message = e instanceof Error ? e.message : 'Unbekannter Fehler';
    // Unknown outcome of a create call stays "uncertain": the next start reconciles instead of creating again.
    const uncertainWrite = kind === 'uncertain' && remoteWriteStarted;
    const uncertainCreate = (uncertainWrite || decision === 'reconcile') && !state.project;
    await finish({ ...state, status: uncertainWrite || uncertainCreate ? 'uncertain' : 'failed', attempted_name: uncertainCreate ? name : state.project ? undefined : name, last_error: message }, 'start_failed', { kind, message, decision });
    throw new JobError(kind === 'auth' ? 'connection_required' : uncertainCreate ? 'uncertain' : 'remote_failed', message, kind === 'auth' ? 412 : 502);
  }
}

/** Explicit staff acknowledgment of a manual remote check. It sends nothing and clears no create uncertainty. */
export async function acknowledgeUncertain(d: Deps, a: { mpId: string; userId: string }) {
  const { state, rev } = await d.store.load(a.mpId);
  if (state.status !== 'uncertain' || !state.project) throw new JobError('invalid_state', 'Nur ein ungewisser Änderungsauftrag kann bestätigt werden');
  await d.store.event(a.mpId, a.userId, 'uncertain_manually_checked', { project_id: state.project.id });
  const next: WebsiteState = { ...state, status: 'awaiting_input', message: null, lock: null, last_error: 'Auftrag manuell in Lovable geprüft. Es wurde nichts erneut übertragen.' };
  if (!(await d.store.save(a.mpId, rev, next, a.userId))) throw new JobError('busy', 'Gleichzeitige Änderung');
  return next;
}

export async function syncBuild(d: Deps, a: { mpId: string; userId: string | null }): Promise<WebsiteState> {
  const { state, rev } = await d.store.load(a.mpId);
  if (!d.mcp || !state.project || !state.message || !['building', 'awaiting_input'].includes(state.status)) return state;
  let remote: { status: string; summary?: string };
  try { await d.mcp.checkProject(state.project.id, LOVABLE_WORKSPACE_ID); remote = await d.mcp.getMessage({ projectId: state.project.id, messageId: state.message.id, threadId: state.message.thread_id }); }
  catch (e) { // status unknown: keep the job as it is, never mark built or failed on a missing answer
    const next = { ...state, last_error: e instanceof Error ? e.message : 'Statusabfrage fehlgeschlagen', last_sync: d.now().toISOString() };
    await d.store.save(a.mpId, rev, next, a.userId); return next;
  }
  const status = remoteToStatus(remote.status);
  const now = d.now().toISOString();
  if (status === 'built' && state.media_pending?.length) {
    // Claim before any remote write: concurrent status checks cannot send the same batch twice.
    const claim = await d.store.save(a.mpId, rev, { ...state, status: 'starting', lock: { op_id: d.opId(), at: now }, last_sync: now }, a.userId);
    if (!claim) return (await d.store.load(a.mpId)).state;
    let next: WebsiteState;
    try {
      await d.mcp.checkConnection(LOVABLE_WORKSPACE_ID);
      await d.mcp.checkProject(state.project.id, LOVABLE_WORKSPACE_ID);
    } catch {
      next = { ...state, last_sync: now, lock: null, last_error: 'Bildnachlieferung wartet auf eine bestätigte Lovable-Verbindung' };
      await d.store.save(a.mpId, claim, next, a.userId); return next;
    }
    try {
      const result = await d.mcp.sendMessage({ projectId: state.project.id, message: 'Weitere Originalbilder für diese Website. Bitte in das bestehende Design integrieren, die bisherigen Inhalte erhalten. Nicht veröffentlichen und keine Domain registrieren.', files: state.media_pending[0] });
      next = { ...state, status: 'building', media_pending: state.media_pending.slice(1), lock: null, last_sync: now, last_error: null,
        message: { id: result.message_id, thread_id: result.thread_id, prompt_version: state.message.prompt_version, sent_at: now } };
    } catch (e) {
      // An unknown send is NEVER retried automatically. The staff must inspect Lovable first.
      next = { ...state, status: e instanceof McpError && e.kind !== 'uncertain' ? 'failed' : 'uncertain', lock: null, last_sync: now,
        last_error: 'Bildnachlieferung nicht bestätigt – bitte in Lovable prüfen. Keine automatische Wiederholung.' };
    }
    if (!(await d.store.save(a.mpId, claim, next, a.userId))) return (await d.store.load(a.mpId)).state;
    await d.store.event(a.mpId, a.userId, 'media_batch_' + next.status, { project_id: state.project.id, remaining_batches: next.media_pending?.length ?? 0 });
    return next;
  }
  const next: WebsiteState = { ...state, status, last_sync: now, last_error: status === 'failed' ? (remote.summary ?? `Lovable meldet „${remote.status}“`) : null };
  if (status === 'built') {
    next.built_at = state.built_at ?? now;
    // The invoice is created by the protected billing step below, only after this successful state is stored.
    next.billing = state.billing.status === 'active' ? state.billing : { status: d.billing ? 'pending_activation' : 'blocked', blockers: d.billing ? [] : BILLING_BLOCKERS, service_start: state.billing.service_start ?? berlinDate(new Date(next.built_at)) };
  }
  if (!(await d.store.save(a.mpId, rev, next, a.userId))) return (await d.store.load(a.mpId)).state;
  if (status !== state.status) await d.store.event(a.mpId, a.userId, `build_${status}`, { project_id: state.project.id, remote: remote.status });
  return status === 'built' && next.billing.status !== 'active' ? applyBilling(d, a) : next;
}

export async function linkProject(d: Deps, a: { mpId: string; userId: string; projectId: string; editorUrl?: string; previewUrl?: string; company: string }) {
  if (!d.mcp) throw new JobError('connection_required', 'Lovable-Verbindung ist zur Prüfung des Projekts erforderlich', 412);
  await d.mcp.checkProject(a.projectId, LOVABLE_WORKSPACE_ID);
  const { state, rev } = await d.store.load(a.mpId);
  if (state.project) throw new JobError('project_exists', 'Diesem Mediapaket ist bereits ein Lovable-Projekt zugeordnet');
  if (startDecision(state, d.now().getTime()) === 'busy') throw new JobError('busy', 'Es läuft bereits ein Auftrag für diese Website');
  const next: WebsiteState = { ...state, status: 'awaiting_input', attempted_name: undefined, last_error: null, project: { id: a.projectId, name: projectName(a.company, a.mpId), editor_url: a.editorUrl, preview_url: a.previewUrl, created_at: d.now().toISOString(), manual: true } };
  if (!(await d.store.save(a.mpId, rev, next, a.userId))) throw new JobError('busy', 'Gleichzeitige Änderung – bitte erneut versuchen');
  await d.store.event(a.mpId, a.userId, 'project_linked_manually', { project_id: a.projectId });
  return next;
}

/** Reserves the package's address under alix-web.com once. A stored address is never replaced, renamed or released here. */
export async function ensureDomain(d: Deps, a: { mpId: string; userId: string | null; company: string; city?: string }): Promise<WebsiteState> {
  let { state, rev } = await d.store.load(a.mpId);
  // A running start owns the state row; writing now would make it lose its result. The next request reserves.
  if (state.domain || !d.store.claimLabel || lockActive(state, d.now().getTime())) return state;
  for (const label of domainCandidates(a.company, a.city ?? '', a.mpId)) {
    if (!(await d.store.claimLabel(label, a.mpId))) continue;
    for (let i = 0; i < 4; i++) {
      if (state.domain || lockActive(state, d.now().getTime())) return state; // a parallel request stored it; both derive the same label
      const next: WebsiteState = { ...state, domain: { label, host: `${label}.${WEB_DOMAIN}`, reserved_at: d.now().toISOString(), status: 'reserved', active_url: null, checked_at: null, last_error: null } };
      if (await d.store.save(a.mpId, rev, next, a.userId)) { await d.store.event(a.mpId, a.userId, 'domain_reserved', { host: next.domain!.host }); return next; }
      ({ state, rev } = await d.store.load(a.mpId));
    }
    throw new JobError('busy', 'Gleichzeitige Änderung – bitte erneut versuchen');
  }
  throw new JobError('domain_unavailable', 'Es konnte keine freie Adresse reserviert werden', 409);
}

/** Local target change only. No DNS, purchase, publishing, billing or remote writes. */
export async function changeDomain(d: Deps, a: { mpId: string; userId: string; host: string; expectedHost: string | null; confirm: boolean }): Promise<WebsiteState> {
  if (a.confirm !== true) throw new JobError('confirmation_required', 'Bitte die Domainänderung bestätigen', 422);
  const host = normalizeWebsiteDomain(a.host);
  if (!host) throw new JobError('invalid_domain', 'Bitte eine gültige Domain ohne Pfad oder Port eingeben', 422);
  const { state, rev } = await d.store.load(a.mpId);
  if ((state.domain?.host ?? null) !== a.expectedHost) throw new JobError('busy', 'Die Domain wurde inzwischen geändert – bitte neu laden');
  if (lockActive(state, d.now().getTime())) throw new JobError('busy', 'Ein Website-Auftrag wird gerade gespeichert – bitte erneut versuchen');
  if (host === state.domain?.host) return state;
  const label = host.endsWith(`.${WEB_DOMAIN}`) ? host.slice(0, -WEB_DOMAIN.length - 1) : '';
  if (label && (!d.store.claimLabel || !(await d.store.claimLabel(label, a.mpId)))) throw new JobError('domain_unavailable', 'Diese Adresse ist bereits für ein anderes Mediapaket reserviert');
  const at = d.now().toISOString();
  const next: WebsiteState = { ...state,
    domain_history: [...(state.domain_history ?? []), { domain: state.domain ?? null, changed_at: at, changed_by: a.userId, new_host: host }],
    domain: { label, host, reserved_at: at, status: 'reserved', active_url: null, checked_at: null, last_error: 'Neue Ziel-Adresse gespeichert – Verbindung und Zuordnung zum Projekt noch nicht bestätigt.' },
  };
  await d.store.event(a.mpId, a.userId, 'domain_change_requested', { previous_host: state.domain?.host ?? null, new_host: host });
  if (!(await d.store.save(a.mpId, rev, next, a.userId))) throw new JobError('busy', 'Gleichzeitige Änderung – bitte neu laden');
  return next;
}

const DOMAIN_NOTE: Record<DomainStatus, string | null> = {
  live: null,
  connecting: 'Lovable führt die Adresse am Projekt, sie antwortet aber noch nicht über HTTPS. DNS oder Zertifikat können noch in Arbeit sein.',
  reachable: 'Die Adresse antwortet, Lovable bestätigt sie aber nicht für dieses Projekt. Sie gilt nicht als live.',
  reserved: 'Die Adresse ist reserviert, aber noch nicht mit dem Projekt verbunden.',
};
/** Read-only status of the reserved address: what Lovable reports for the project plus a real HTTPS request. Changes nothing remotely.
 *  "live" needs both an answering address and proof that it serves this project; an unanswered check keeps the last known status. */
export async function checkDomain(d: Deps, a: { mpId: string; userId: string | null }): Promise<WebsiteState> {
  const { state, rev } = await d.store.load(a.mpId);
  const dom = state.domain;
  if (!dom || !d.probe || lockActive(state, d.now().getTime())) return state;
  const target = `https://${dom.host}`; const now = d.now().toISOString();
  let urls: string[] | null = null;
  if (state.project?.id && d.mcp) { try { urls = await d.mcp.projectUrls(state.project.id, LOVABLE_WORKSPACE_ID); } catch { urls = null; } }
  // Custom hosts are contacted only after the authorized Lovable project reports this exact origin.
  if (!dom.host.endsWith(`.${WEB_DOMAIN}`) && !urls?.includes(target)) {
    const next: WebsiteState = { ...state, domain: { ...dom, status: 'reserved', active_url: null, checked_at: now, last_error: 'Die eigene Domain ist noch nicht von Lovable für dieses Projekt bestätigt. Bitte im zugehörigen Projekt verbinden und erneut prüfen.' } };
    if (!(await d.store.save(a.mpId, rev, next, a.userId))) return (await d.store.load(a.mpId)).state;
    return next;
  }
  let probe: DomainProbe;
  try { probe = await d.probe(dom.host, (urls ?? []).filter((u) => u !== target)); } catch { probe = { reachable: null, same: false, detail: 'Prüfung nicht möglich' }; }
  const reported = !!urls?.includes(target);
  const unknown = probe.reachable === null || (probe.reachable && !probe.same && urls === null && !!state.project?.id);
  const status: DomainStatus = unknown ? dom.status : probe.reachable && (reported || probe.same) ? 'live' : reported ? 'connecting' : probe.reachable ? 'reachable' : 'reserved';
  const last_error = unknown ? `Status nicht bestätigt: ${probe.reachable === null ? probe.detail ?? 'keine Antwort' : 'Lovable-Projektabfrage fehlgeschlagen'}. Der bisherige Stand bleibt stehen.`
    : status === 'live' ? null : [DOMAIN_NOTE[status], probe.detail].filter(Boolean).join(' ');
  const next: WebsiteState = { ...state, domain: { ...dom, status, active_url: status === 'live' ? target : null, checked_at: now, last_error } };
  if (!(await d.store.save(a.mpId, rev, next, a.userId))) return (await d.store.load(a.mpId)).state;
  if (status !== dom.status) await d.store.event(a.mpId, a.userId, `domain_${status}`, { host: dom.host, project_id: state.project?.id ?? null });
  return next;
}
export { emptyState };
