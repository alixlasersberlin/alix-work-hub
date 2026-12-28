/**
 * Rückrufzentrale: Liste, Bearbeitung, Kundenzuordnung und Regeln. Alles serverseitig autorisiert
 * (aktive interne DE-Mitarbeiter mit expliziter Abteilungszuordnung; Admin/Super Admin behalten alle Abteilungen).
 * Kundendaten liest immer der Aufrufer selbst über seine CRM-Rechte.
 */
import { z } from 'npm:zod@3';
import { tenantForSource } from '../_shared/parent-tenant.ts';
import { eligibleStaff } from '../_shared/voice-connect/notify.ts';
import { matchPhone, normalizeE164 } from '../_shared/voice-connect/phone.ts';
import { applyChange, callbackAllowed, callbackDepartments, CALLBACK_STATUSES, CallbackConfig, dueAt, isOverdue, parseConfig, withHistory } from '../_shared/voice-connect/rueckruf.ts';
import { supabaseStore } from '../_shared/voice-connect/store.ts';

export const ZentraleActions = [
  z.object({ action: z.literal('callback_access') }),
  z.object({ action: z.literal('callbacks_list') }),
  z.object({ action: z.literal('customer_calls'), customer_id: z.string().uuid() }),
  z.object({ action: z.literal('callback_update'), id: z.string().uuid(), status: z.enum(CALLBACK_STATUSES).optional(), internal_note: z.string().max(1000).optional(), take_over: z.boolean().optional(), expected_updated_at: z.string().max(40).optional() }),
  z.object({ action: z.literal('callback_delete'), id: z.string().uuid(), expected_updated_at: z.string().datetime({ offset: true }), confirmed: z.literal(true) }),
  z.object({ action: z.literal('callback_customer_suggest'), id: z.string().uuid() }),
  z.object({ action: z.literal('callback_link_customer'), id: z.string().uuid(), customer_id: z.string().uuid().nullable() }),
  z.object({ action: z.literal('callback_config_save'), config: z.unknown() }),
] as const;
export const ZENTRALE_ACTION_NAMES = ['callback_access', 'callbacks_list', 'customer_calls', 'callback_update', 'callback_delete', 'callback_customer_suggest', 'callback_link_customer', 'callback_config_save'];

type Ctx = { admin: any; caller: any; user: { id: string }; roles: string[]; tenant: { id: string; code: string; zoho_source_system: string | null }; reply: (body: unknown, status?: number) => Response };
const COLUMNS = 'id,conversation_id,caller_name,phone_e164,concern,department,status,is_test,handled_by,handled_at,internal_note,customer_id,notified_at,escalated_at,history,created_at,updated_at';
const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) throw new Error('database_unavailable'); return r.data; };
const customerLabel = (c: any) => (c.company_name ?? '').trim() || (c.contact_name ?? '').trim() || 'Kunde ohne Namen';

/** Regeln zum Speichern prüfen: nur berechtigte Empfänger, Eskalation nie ohne Empfänger und nie rückwirkend. */
export function configToSave(raw: unknown, previous: unknown, eligibleIds: string[], nowIso: string, staff?: { id: string; roles: string[] }[]): { config: CallbackConfig } | { error: string } {
  const parsed = CallbackConfig.safeParse({ ...(raw && typeof raw === 'object' ? raw : {}), escalation_since: null });
  if (!parsed.success) return { error: 'Bitte die Eingaben prüfen (Frist 0,5–72 Stunden, Geschäftsbeginn vor Geschäftsende).' };
  const c = parsed.data;
  const allowed = new Set(eligibleIds);
  const all = [...Object.values(c.recipients).flat(), ...Object.values(c.department_members).flat(), ...c.escalation_recipients];
  if (all.some((id) => !allowed.has(id))) return { error: 'Mindestens ein Empfänger hat keinen Zugang zur Rückrufzentrale.' };
  if (staff) {
    const roles = new Map(staff.map((s) => [s.id, s.roles]));
    for (const [department, recipients] of Object.entries(c.recipients)) {
      if (recipients.some((id) => !callbackAllowed(c, id, roles.get(id) ?? [], department))) return { error: 'Benachrichtigungsempfänger müssen der jeweiligen Abteilung zugewiesen sein oder Admin/Super Admin sein.' };
    }
    if (c.escalation_recipients.some((id) => !callbackDepartments(c, id, roles.get(id) ?? []).length)) return { error: 'Eskalationsempfänger brauchen mindestens eine zugewiesene Abteilung.' };
  }
  if (c.escalation_enabled && !c.escalation_recipients.length) return { error: 'Für die Eskalation muss mindestens ein Empfänger hinterlegt sein.' };
  const before = parseConfig(previous).config;
  const since = !c.escalation_enabled ? null : before.escalation_enabled && before.escalation_since ? before.escalation_since : nowIso;
  return { config: { ...c, escalation_since: since } };
}

/** Anrufe ohne Rückrufwunsch: jedes Gespräch, zu dem es keinen Rückrufeintrag gibt. Reine Anzeige – keine Frist, keine Benachrichtigung. */
export function callsWithoutCallback<T extends { conversation_id: string }>(events: T[], callbackConversations: Iterable<string>): T[] {
  const taken = new Set(callbackConversations);
  return events.filter((e) => !taken.has(e.conversation_id));
}

export async function readableCustomers(ctx: Ctx, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  // Über die Anmeldung des Aufrufers: nur Kunden, die er im CRM ohnehin sehen darf, und nur aus dem deutschen Mandanten.
  const { data } = await ctx.caller.from('customers').select('id,company_name,contact_name,source_system,contact_tenant_id').in('id', ids.slice(0, 200));
  for (const c of data ?? []) {
    if (tenantForSource([ctx.tenant], c.source_system) && (!c.contact_tenant_id || c.contact_tenant_id === ctx.tenant.id)) out.set(c.id, customerLabel(c));
  }
  return out;
}

async function actorName(ctx: Ctx): Promise<string> {
  const { data } = await ctx.admin.from('user_profiles').select('full_name').eq('id', ctx.user.id).maybeSingle();
  return (data?.full_name ?? '').trim() || 'Ohne Namen';
}

export async function handleZentrale(input: any, ctx: Ctx): Promise<Response> {
  const { admin, tenant, reply } = ctx;
  const isSuperAdmin = ctx.roles.includes('Super Admin');
  const settingsRow = async () => must(await admin.from('voice_connect_settings').select('callback_config').eq('tenant_id', tenant.id).maybeSingle()) as any;
  const settings = await settingsRow();
  const { config, confirmed } = parseConfig(settings?.callback_config);
  const allStaff = await eligibleStaff(admin, tenant.id);
  const internal = allStaff.some((s) => s.id === ctx.user.id);
  const departments = internal ? callbackDepartments(config, ctx.user.id, ctx.roles) : [];
  if (input.action === 'callback_access') return reply({ allowed: departments.length > 0, departments });
  if (!departments.length) return reply({ error: 'Keine zugewiesene Rückruf-Abteilung oder kein aktiver interner Mandantenzugang.' }, 403);

  if (input.action === 'customer_calls') {
    if (!(await readableCustomers(ctx, [input.customer_id])).has(input.customer_id)) return reply({ error: 'Kunde nicht zugänglich.' }, 404);
    const callbacks: any[] = [];
    for (let offset = 0; ; offset += 200) {
      const page = must(await admin.from('voice_callback_requests').select('id,conversation_id,phone_e164,concern,department,status,created_at')
        .eq('tenant_id', tenant.id).eq('customer_id', input.customer_id).eq('is_test', false).in('department', departments)
        .order('created_at', { ascending: false }).order('id').range(offset, offset + 199)) as any[];
      callbacks.push(...page);
      if (page.length < 200) break;
    }
    // A phone lookup alone is not a confirmed customer link. Only conversations
    // attached to an authorized, manually linked callback are eligible here.
    const ids = [...new Set(callbacks.map((r) => r.conversation_id))];
    const events: any[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      events.push(...must(await admin.from('voice_call_events').select('id,conversation_id,duration_seconds,created_at')
        .eq('tenant_id', tenant.id).eq('is_test', false).in('conversation_id', ids.slice(offset, offset + 100))) as any[]);
    }
    return reply({ callbacks, events });
  }

  if (input.action === 'callbacks_list') {
    const rows = await admin.from('voice_callback_requests').select(COLUMNS).eq('tenant_id', tenant.id).in('department', departments).order('created_at', { ascending: false }).limit(500);
    const list = must(rows) as any[];
    const staff = isSuperAdmin ? allStaff : allStaff.filter((s) => departments.some((d) => callbackAllowed(config, s.id, s.roles, d)));
    const now = Date.now();
    const handlerIds = [...new Set(list.map((r) => r.handled_by).filter(Boolean))];
    const names = new Map<string, string>(staff.map((s) => [s.id, s.name]));
    const missing = handlerIds.filter((id) => !names.has(id));
    if (missing.length) for (const p of must(await admin.from('user_profiles').select('id,full_name').in('id', missing)) as any[]) names.set(p.id, (p.full_name ?? '').trim() || 'Ohne Namen');
    // Anrufe ohne Rückrufwunsch haben keine Abteilung und laufen deshalb unter „Allgemein“; die Rufnummer gibt es nur für Anrufe ab der Freigabe vom 28.12.2026.
    let plain: any[] = [];
    if (departments.includes('allgemein')) {
      const events = must(await admin.from('voice_call_events').select('id,conversation_id,lookup_status,matched_customer_id,caller_phone_e164,duration_seconds,is_test,created_at')
        .eq('tenant_id', tenant.id).order('created_at', { ascending: false }).limit(500)) as any[];
      const conversations = [...new Set(events.map((e) => e.conversation_id))];
      const taken: string[] = [];
      // Über alle Abteilungen geprüft, damit ein Rückruf einer fremden Abteilung hier nicht als Anruf sichtbar wird.
      for (let i = 0; i < conversations.length; i += 100) {
        taken.push(...(must(await admin.from('voice_callback_requests').select('conversation_id').eq('tenant_id', tenant.id).in('conversation_id', conversations.slice(i, i + 100))) as any[]).map((r) => r.conversation_id));
      }
      plain = callsWithoutCallback(events, taken);
    }
    const customers = await readableCustomers(ctx, [...new Set([...list.map((r) => r.customer_id), ...plain.map((e) => e.matched_customer_id)].filter(Boolean))]);
    return reply({
      // Ein Telefontreffer ist nur ein Vorschlag; Name und Verweis nur für Kunden, die der Aufrufer im CRM selbst sehen darf.
      calls: plain.map((e) => {
        const name = e.matched_customer_id ? customers.get(e.matched_customer_id) ?? null : null;
        return { id: e.id, conversation_id: e.conversation_id, created_at: e.created_at, is_test: e.is_test, duration_seconds: e.duration_seconds, known: e.lookup_status === 'known', phone_e164: e.caller_phone_e164 ?? null, customer_id: name ? e.matched_customer_id : null, customer_name: name };
      }),
      callbacks: list.map((r) => ({
        ...r, due_at: dueAt(r.created_at, config), overdue: isOverdue(r, config, now),
        handler_name: r.handled_by ? names.get(r.handled_by) ?? 'Unbekannt' : null,
        customer_name: r.customer_id ? customers.get(r.customer_id) ?? null : null,
      })),
      config: isSuperAdmin ? config : { ...config, department_members: Object.fromEntries(departments.map((d) => [d, config.department_members[d]])), recipients: Object.fromEntries(departments.map((d) => [d, config.recipients[d]])), escalation_recipients: [] }, config_confirmed: confirmed, staff, departments, can_configure: isSuperAdmin, can_delete: isSuperAdmin, me: ctx.user.id, loaded_at: new Date(now).toISOString(),
    });
  }

  if (input.action === 'callback_config_save') {
    if (!isSuperAdmin) return reply({ error: 'Nur Super Admin darf Empfänger und Fristen ändern.' }, 403);
    const result = configToSave(input.config, settings?.callback_config, allStaff.map((s) => s.id), new Date().toISOString(), allStaff);
    if ('error' in result) return reply({ error: result.error }, 400);
    must(await admin.from('voice_connect_settings').update({ callback_config: result.config, updated_by: ctx.user.id }).eq('tenant_id', tenant.id).select('tenant_id'));
    return reply({ success: true });
  }

  if (input.action === 'callback_delete' && !isSuperAdmin) return reply({ error: 'Nur Super Admin darf Anrufe löschen.' }, 403);

  const row = must(await admin.from('voice_callback_requests').select(COLUMNS).eq('tenant_id', tenant.id).in('department', departments).eq('id', input.id).maybeSingle()) as any;
  if (!row) return reply({ error: 'Rückruf nicht gefunden' }, 404);
  const save = async (patch: Record<string, unknown>) => {
    const saved = must(await admin.from('voice_callback_requests').update(patch).eq('tenant_id', tenant.id).in('department', departments).eq('id', row.id).eq('updated_at', row.updated_at).select('id')) as any[];
    return saved.length === 1 ? reply({ success: true }) : reply({ error: 'Der Rückruf wurde inzwischen von jemand anderem geändert. Bitte neu laden.' }, 409);
  };

  if (input.action === 'callback_delete') {
    if (input.confirmed !== true) return reply({ error: 'Löschen muss ausdrücklich bestätigt werden.' }, 400);
    if (input.expected_updated_at !== row.updated_at) return reply({ error: 'Der Rückruf wurde inzwischen geändert. Bitte neu laden und erneut prüfen.' }, 409);
    // Only the selected tenant-owned callback is removed; no conversation, customer or notification writes.
    const deleted = must(await admin.from('voice_callback_requests').delete()
      .eq('tenant_id', tenant.id).in('department', departments).eq('id', row.id)
      .eq('updated_at', input.expected_updated_at).select('id')) as any[];
    return deleted.length === 1 ? reply({ success: true }) : reply({ error: 'Der Rückruf wurde inzwischen geändert oder gelöscht. Bitte neu laden.' }, 409);
  }

  if (input.action === 'callback_update') {
    if (input.expected_updated_at && input.expected_updated_at !== row.updated_at) return reply({ error: 'Der Rückruf wurde inzwischen von jemand anderem geändert. Bitte neu laden.' }, 409);
    const patch = applyChange(row, input, { id: ctx.user.id, name: await actorName(ctx) }, new Date().toISOString());
    return patch ? save(patch) : reply({ success: true, unchanged: true });
  }

  if (input.action === 'callback_customer_suggest') {
    // Ein Telefontreffer ist nur ein Vorschlag, nie eine Identitätsprüfung. Testeinträge berühren keine Kunden.
    const e164 = normalizeE164(row.phone_e164);
    if (row.is_test || !e164) return reply({ suggestions: [] });
    const phones = await supabaseStore(admin).customerPhones();
    const ids = [...new Set(phones.filter((p) => matchPhone(e164, [p]).status === 'known').map((p) => p.id))].slice(0, 10);
    const visible = await readableCustomers(ctx, ids);
    return reply({ suggestions: [...visible].map(([id, name]) => ({ id, name })) });
  }

  // callback_link_customer: bestätigte manuelle Zuordnung – nur zu einem Kunden, den der Aufrufer im CRM selbst sehen darf.
  if (row.is_test && input.customer_id) return reply({ error: 'Testeinträge werden keinem Kunden zugeordnet.' }, 400);
  if (input.customer_id === (row.customer_id ?? null)) return reply({ success: true, unchanged: true });
  if (!input.customer_id && row.customer_id && !(await readableCustomers(ctx, [row.customer_id])).has(row.customer_id)) return reply({ error: 'Der zugeordnete Kunde ist für Sie nicht zugänglich.' }, 403);
  if (input.customer_id && !(await readableCustomers(ctx, [input.customer_id])).has(input.customer_id)) return reply({ error: 'Kunde nicht gefunden oder nicht zugänglich.' }, 403);
  const entry = { at: new Date().toISOString(), by: ctx.user.id, by_name: await actorName(ctx), action: 'kunde' as const, from: row.customer_id ?? null, to: input.customer_id };
  return save({ customer_id: input.customer_id, history: withHistory(row.history, [entry]) });
}
