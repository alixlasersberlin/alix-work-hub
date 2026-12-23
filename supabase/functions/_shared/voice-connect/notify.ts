/**
 * Interne Benachrichtigungen der Rückrufzentrale über das bestehende System (app_notifications).
 * Nur echte Rückrufe, nur hinterlegte und aktuell berechtigte Mitarbeiter, je Rückruf höchstens einmal.
 * Keine E-Mail, SMS oder andere externe Nachricht; der Text enthält keine Anruferdaten.
 */
import { activeMessageAccount } from '../message-access.ts';
import { callbackAllowed, callbackDepartments, dueAt, isOpen, parseConfig, recipientsFor, type CallbackDepartment } from './rueckruf.ts';

export const ZENTRALE_ROLES = ['Super Admin', 'Admin'];
export const ZENTRALE_PATH = '/operation/rueckrufzentrale';
const LABEL: Record<string, string> = { sales: 'Sales', lieferungen: 'Lieferungen', technik: 'Technik', finance: 'Finance', allgemein: 'Allgemein' };

export type NotifyRow = { id: string; tenant_id: string; department: string; status: string; is_test: boolean; notified_at: string | null; escalated_at: string | null; created_at: string };
export type Notification = { user_id: string; category: string; title: string; message: string; priority: string; action_url: string; metadata: Record<string, unknown> };
export interface NotifyDeps {
  callback(id: string): Promise<NotifyRow | null>;
  openCallbacks(tenantId: string): Promise<NotifyRow[]>;
  config(tenantId: string): Promise<unknown>;
  eligibleStaff(tenantId: string): Promise<{ id: string; name: string; roles?: string[] }[]>;
  /** Setzt den Zeitstempel nur, wenn er noch leer ist – genau ein Aufrufer gewinnt. */
  claim(id: string, column: 'notified_at' | 'escalated_at', nowIso: string): Promise<boolean>;
  insert(rows: Notification[]): Promise<void>;
}

const note = (userId: string, row: NotifyRow, kind: 'new' | 'escalation'): Notification => ({
  user_id: userId, category: 'voice_callback', priority: kind === 'new' ? 'high' : 'urgent',
  title: kind === 'new' ? `Neuer Rückrufwunsch · ${LABEL[row.department] ?? row.department}` : `Rückruf überfällig · ${LABEL[row.department] ?? row.department}`,
  message: kind === 'new' ? 'Ein Rückrufwunsch ist eingegangen. Bitte in der Rückrufzentrale übernehmen.' : 'Ein Rückrufwunsch wurde nicht innerhalb der Frist bearbeitet.',
  action_url: `${ZENTRALE_PATH}?id=${row.id}`, metadata: { voice_callback_id: row.id, kind },
});

export type NotifyResult = 'sent' | 'test' | 'disabled' | 'no_recipients' | 'already' | 'missing';

export async function notifyNew(id: string, deps: NotifyDeps, nowIso: string): Promise<NotifyResult> {
  const row = await deps.callback(id);
  if (!row) return 'missing';
  if (row.is_test) return 'test';
  if (row.notified_at) return 'already';
  const { config } = parseConfig(await deps.config(row.tenant_id));
  if (!config.notify_enabled) return 'disabled';
  const eligible = (await deps.eligibleStaff(row.tenant_id)).filter((s) => callbackAllowed(config, s.id, s.roles ?? [], row.department)).map((s) => s.id);
  const to = recipientsFor(config.recipients[row.department as CallbackDepartment] ?? [], eligible);
  if (!to.length) return 'no_recipients';
  if (!(await deps.claim(row.id, 'notified_at', nowIso))) return 'already';
  await deps.insert(to.map((userId) => note(userId, row, 'new')));
  return 'sent';
}

/** Eskaliert überfällige, noch offene echte Rückrufe – nur bei eingeschalteter Regel und nie rückwirkend. */
export async function escalateDue(tenantId: string, deps: NotifyDeps, nowIso: string): Promise<{ escalated: number; reason?: string }> {
  const { config } = parseConfig(await deps.config(tenantId));
  if (!config.escalation_enabled || !config.escalation_since) return { escalated: 0, reason: 'disabled' };
  const staff = await deps.eligibleStaff(tenantId);
  const accessible = staff.filter((s) => callbackDepartments(config, s.id, s.roles ?? []).length > 0).map((s) => s.id);
  if (!recipientsFor(config.escalation_recipients, accessible).length) return { escalated: 0, reason: 'no_recipients' };
  let escalated = 0;
  for (const row of await deps.openCallbacks(tenantId)) {
    const eligible = staff.filter((s) => callbackAllowed(config, s.id, s.roles ?? [], row.department)).map((s) => s.id);
    const to = recipientsFor(config.escalation_recipients, eligible);
    if (!to.length) continue;
    if (row.is_test || row.escalated_at || !isOpen(row.status)) continue;
    if (Date.parse(row.created_at) < Date.parse(config.escalation_since)) continue;
    if (Date.parse(dueAt(row.created_at, config)) >= Date.parse(nowIso)) continue;
    if (!(await deps.claim(row.id, 'escalated_at', nowIso))) continue;
    await deps.insert(to.map((userId) => note(userId, row, 'escalation')));
    escalated++;
  }
  return { escalated };
}

const COLUMNS = 'id,tenant_id,department,status,is_test,notified_at,escalated_at,created_at';

/** All active internal staff with explicit tenant membership and an assigned role; assignments decide callback access separately. */
export async function eligibleStaff(admin: any, tenantId: string): Promise<{ id: string; name: string; roles: string[] }[]> {
  const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) throw new Error('database_unavailable'); return r.data; };
  const members = (must(await admin.from('user_tenant_access').select('user_id').eq('tenant_id', tenantId)) as any[]).map((m) => m.user_id);
  if (!members.length) return [];
  const [roles, profiles, portal] = await Promise.all([
    admin.from('user_roles').select('user_id,roles:role_id(name)').in('user_id', members),
    admin.from('user_profiles').select('id,full_name,is_active,account_status,invitation_status,password_reset_required').in('id', members),
    admin.from('customer_portal_users').select('user_id').in('user_id', members),
  ]);
  const assigned = new Map<string, string[]>();
  for (const r of must(roles) as any[]) if (r.roles?.name) assigned.set(r.user_id, [...(assigned.get(r.user_id) ?? []), r.roles.name]);
  const portalUsers = new Set((must(portal) as any[]).map((p) => p.user_id));
  const allowed = new Set([...assigned].filter(([id, rs]) => !portalUsers.has(id)
    && !rs.some((r) => ['Lieferant', 'Lieferant Jerry', 'Kunde'].includes(r))
    && rs.some((r) => r !== 'Angebotsersteller')).map(([id]) => id));
  return (must(profiles) as any[]).filter((p) => allowed.has(p.id) && activeMessageAccount(p))
    .map((p) => ({ id: p.id, name: (p.full_name ?? '').trim() || 'Ohne Namen', roles: assigned.get(p.id) ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export function supabaseNotifyDeps(admin: any): NotifyDeps {
  const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) throw new Error('database_unavailable'); return r.data; };
  return {
    async callback(id) { return must(await admin.from('voice_callback_requests').select(COLUMNS).eq('id', id).maybeSingle()); },
    async openCallbacks(tenantId) {
      return must(await admin.from('voice_callback_requests').select(COLUMNS).eq('tenant_id', tenantId).eq('is_test', false)
        .in('status', ['new', 'in_progress']).is('escalated_at', null).order('created_at').limit(500));
    },
    async config(tenantId) { return (must(await admin.from('voice_connect_settings').select('callback_config').eq('tenant_id', tenantId).maybeSingle()) as any)?.callback_config ?? {}; },
    eligibleStaff: (tenantId) => eligibleStaff(admin, tenantId),
    async claim(id, column, nowIso) {
      return (must(await admin.from('voice_callback_requests').update({ [column]: nowIso }).eq('id', id).is(column, null).select('id')) as any[]).length === 1;
    },
    async insert(rows) { must(await admin.from('app_notifications').insert(rows)); },
  };
}
