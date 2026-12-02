// ALIX OFFER CONTROL V2.0 – zentraler Scheduler (alle 5 Minuten per Cron) und Super-Admin-Werkzeuge.
// Versand nur nach Freigabe; Testmodus erzeugt ausschließlich Vorschauen im Versandprotokoll.
import '../_shared/global-bcc.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3.25.76';
import { requireProcessAccess } from '../_shared/process-access.ts';
import { isUuid, jsonResponse, maskEmail } from '../_shared/security-core.ts';
import {
  ageHours, berlinDate, closureReason, DEFAULT_SETTINGS, dailyReportKey, dueReminderStage, employeeSummary, escalationRunKey,
  inventoryAnalysis, isDailyReportWindow, isEscalationDue, nextReminderAt, normalizeAdvisorName, reminderKey, reminderSendDecision,
  remindersToSend, resolveResponsible, SIMULATION_AGES, unassignedReportKey, type Employee, type ReportOffer, type Settings,
} from '../_shared/offer-control-rules.ts';
import { escalationMail, reminderMail, unassignedMail, type EmployeeInfo } from '../_shared/offer-control-mail.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DEFAULT_FROM = 'ALIX OFFER CONTROL <offer-control@alixwork.de>';
const MAX_ATTEMPTS = 3;
const Body = z.object({
  action: z.enum(['run', 'cron', 'preview', 'real_preview', 'inventory', 'test_email']).default('run'),
  offerId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
}).strict();

// deno-lint-ignore no-explicit-any
type Svc = any;
const svcClient = (): Svc => createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

async function pageAll<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
const chunks = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
async function sha(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
}

function toSettings(cfg: any): Settings {
  const h = Array.isArray(cfg?.reminder_hours) && cfg.reminder_hours.length === 3 ? cfg.reminder_hours : [24, 48, 72];
  return {
    reminderHours: [Number(h[0]), Number(h[1]), Number(h[2])],
    escalationHours: Number(cfg?.escalation_hours ?? 72),
    dailyReportHour: Number(cfg?.daily_report_hour ?? 8),
    treatInactiveAsClosed: !!cfg?.treat_inactive_as_closed,
  };
}
const senderOf = (cfg: any) => {
  const s = String(cfg?.sender_email ?? '').trim();
  return /^[^<>@\s]+@alixwork\.de$/i.test(s) ? `ALIX OFFER CONTROL <${s}>` : DEFAULT_FROM;
};
const replyToOf = (cfg: any) => {
  const r = String(cfg?.reply_to ?? '').trim();
  return /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(r) ? r : undefined;
};

const OFFER_COLS = 'id, offer_number, status, approval_status, created_at, accepted_at, declined_at, signed_at, customer_name, customer_email, total_gross, tenant_id, cust:payload->customer, device:payload->lines->0->>name, advisor:payload->>salesAdvisor';

async function loadOffers(svc: Svc, ids: string[]) {
  const map = new Map<string, any>();
  for (const part of chunks(ids)) {
    const { data, error } = await svc.from('offers').select(OFFER_COLS).in('id', part);
    if (error) throw error;
    for (const o of data ?? []) map.set((o as any).id, o);
  }
  const numbers = [...new Set([...map.values()].map((o) => o.offer_number).filter(Boolean))];
  const outcomes = new Map<string, string>();
  for (const part of chunks(numbers)) {
    const { data } = await svc.from('offer_outcomes').select('offer_number, outcome').in('offer_number', part);
    for (const r of data ?? []) outcomes.set((r as any).offer_number, (r as any).outcome);
  }
  for (const o of map.values()) o.outcome = outcomes.get(o.offer_number) ?? null;
  return map;
}

async function loadPeople(svc: Svc) {
  const profiles = await pageAll<any>((a, b) => svc.from('user_profiles').select('id, full_name, email, is_active, department_id').range(a, b));
  const employees = new Map<string, Employee & { name: string; email: string | null; departmentId: string | null }>();
  for (const p of profiles) employees.set(p.id, { id: p.id, isActive: p.is_active === true, name: p.full_name || p.email || 'Unbekannt', email: p.email, departmentId: p.department_id });
  const aliases = await pageAll<any>((a, b) => svc.from('ofc_advisor_aliases').select('alias_normalized, employee_id').range(a, b));
  const aliasMap = new Map<string, string>(aliases.map((r) => [r.alias_normalized, r.employee_id]));
  const { data: deps } = await svc.from('departments').select('id, name');
  const depMap = new Map<string, string>((deps ?? []).map((d: any) => [d.id, d.name]));
  const { data: tenants } = await svc.from('tenants').select('id, name, city');
  const tenantMap = new Map<string, { name: string; city: string }>((tenants ?? []).map((t: any) => [t.id, { name: t.name, city: t.city }]));
  const { data: saRows } = await svc.from('user_roles').select('user_id, roles:role_id(name)');
  const superAdmins = new Set<string>((saRows ?? []).filter((r: any) => r.roles?.name === 'Super Admin').map((r: any) => r.user_id as string));
  return { employees, aliasMap, depMap, tenantMap, superAdmins };
}

function escalationRecipients(cfg: any, people: Awaited<ReturnType<typeof loadPeople>>) {
  const selected: string[] = cfg?.escalation_recipient_mode === 'selected_super_admins' ? (cfg.escalation_recipient_ids ?? []) : [];
  return [...people.superAdmins]
    .filter((id) => !selected.length || selected.includes(id))
    .map((id) => people.employees.get(id))
    .filter((e): e is NonNullable<typeof e> => !!e && e.isActive && !!e.email);
}

async function sendViaResend(payload: Record<string, unknown>, key: string): Promise<string> {
  const gateway = Deno.env.get('LOVABLE_API_KEY'); const resend = Deno.env.get('RESEND_API_KEY');
  if (!gateway || !resend) throw Object.assign(new Error('Versandkonfiguration fehlt'), { definite: true });
  let res: Response;
  try {
    res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': key.slice(0, 250) },
      body: JSON.stringify(payload),
    });
  } catch (_e) {
    throw Object.assign(new Error('Versand nicht bestätigt (Zeitüberschreitung)'), { definite: false });
  }
  if (!res.ok) throw Object.assign(new Error(`Versand abgelehnt (${res.status})`), { definite: res.status < 500 && res.status !== 409 });
  const body = await res.json().catch(() => ({}));
  if (!body?.id) throw Object.assign(new Error('Versandbestätigung fehlt'), { definite: false });
  return body.id as string;
}

type Ctx = { svc: Svc; cfg: any; s: Settings; now: Date; runId: string; live: boolean; sent: number; previews: number; skipped: number; failed: number };

/**
 * Beansprucht eine Versandkennung genau einmal (eindeutiger Schlüssel). Im Testmodus wird nur eine Vorschau gespeichert.
 * Fehlgeschlagene, eindeutig abgelehnte Versuche werden begrenzt wiederholt; unsichere Zustellungen nie.
 */
async function dispatch(ctx: Ctx, row: {
  key: string; kind: string; offer_id?: string | null; employee_id?: string | null; recipient: { id: string; email: string };
  subject: string; html: string; text: string; snapshot?: unknown; summary?: unknown;
}, recheck?: () => Promise<string | null>): Promise<'sent' | 'preview' | 'skipped' | 'failed'> {
  const base = {
    kind: row.kind, offer_id: row.offer_id ?? null, employee_id: row.employee_id ?? null, recipient_user_id: row.recipient.id,
    recipient_email: row.recipient.email, subject: row.subject, offers_snapshot: row.snapshot ?? [], summary: row.summary ?? {}, run_id: ctx.runId,
  };
  if (!ctx.live) {
    const { data } = await ctx.svc.from('ofc_send_log').upsert({ ...base, idempotency_key: `preview:${row.key}`, status: 'preview', html: row.html, reason: 'test_mode' },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }).select('id');
    if (data?.length) { ctx.previews++; return 'preview'; }
    return 'skipped';
  }
  if (ctx.sent >= Number(ctx.cfg.max_emails_per_run ?? 50)) return 'skipped';
  let claimed: any = null;
  const ins = await ctx.svc.from('ofc_send_log').upsert({ ...base, idempotency_key: row.key, status: 'sending', attempts: 1, html: row.html },
    { onConflict: 'idempotency_key', ignoreDuplicates: true }).select('id, attempts');
  if (ins.data?.length) claimed = ins.data[0];
  else {
    const { data: ex } = await ctx.svc.from('ofc_send_log').select('id, status, attempts, reason').eq('idempotency_key', row.key).maybeSingle();
    if (ex && ex.status === 'failed' && ex.reason === 'definite' && ex.attempts < MAX_ATTEMPTS) {
      const { data: re } = await ctx.svc.from('ofc_send_log').update({ status: 'sending', attempts: ex.attempts + 1, run_id: ctx.runId })
        .eq('id', ex.id).eq('status', 'failed').eq('attempts', ex.attempts).select('id, attempts');
      claimed = re?.[0] ?? null;
    }
  }
  if (!claimed) { ctx.skipped++; return 'skipped'; }
  const veto = recheck ? await recheck() : null;
  if (veto) {
    await ctx.svc.from('ofc_send_log').update({ status: 'cancelled', reason: veto }).eq('id', claimed.id);
    ctx.skipped++; return 'skipped';
  }
  try {
    const providerId = await sendViaResend({
      from: senderOf(ctx.cfg), to: [row.recipient.email], subject: row.subject, html: row.html, text: row.text,
      ...(replyToOf(ctx.cfg) ? { reply_to: replyToOf(ctx.cfg) } : {}), headers: { 'X-Alix-No-System-Copies': '1' },
    }, row.key);
    await ctx.svc.from('ofc_send_log').update({ status: 'sent', provider_id: providerId, sent_at: new Date().toISOString(), last_error: null, reason: null }).eq('id', claimed.id);
    ctx.sent++; return 'sent';
  } catch (err) {
    const definite = (err as any)?.definite === true;
    await ctx.svc.from('ofc_send_log').update({ status: 'failed', reason: definite ? 'definite' : 'uncertain', last_error: String((err as Error).message).slice(0, 500) }).eq('id', claimed.id);
    console.error('offer-control send failed', row.kind, maskEmail(row.recipient.email), (err as Error).message);
    ctx.failed++; return 'failed';
  }
}

async function notify(ctx: Ctx, userId: string, title: string, message: string, priority: 'normal' | 'high' | 'urgent', actionUrl: string, meta: Record<string, unknown>) {
  if (!ctx.live || ctx.cfg.internal_notifications_enabled === false) return;
  await ctx.svc.from('app_notifications').insert({ user_id: userId, category: 'offer_control', title, message, priority, action_url: actionUrl, metadata: meta });
}

function reportOffer(st: any, o: any): ReportOffer {
  return {
    id: st.offer_id, offerNumber: st.offer_number ?? o?.offer_number ?? '', customerName: o?.customer_name || o?.cust?.company_name || o?.cust?.contact_name || '–',
    device: o?.device ?? '', value: Number(st.offer_value ?? o?.total_gross ?? 0), currency: st.currency || 'EUR', createdAt: st.offer_created_at,
    lastContactAt: st.last_contact_at, callbackAt: st.callback_at, status: 'offen',
  };
}

async function freshOpen(ctx: Ctx, offerIds: string[]): Promise<Set<string>> {
  const { data: states } = await ctx.svc.from('ofc_offer_state').select('offer_id, closed_at, monitoring_active').in('offer_id', offerIds);
  const offers = await loadOffers(ctx.svc, offerIds);
  const open = new Set<string>();
  for (const st of states ?? []) {
    const o = offers.get((st as any).offer_id);
    if (o && !(st as any).closed_at && (st as any).monitoring_active && !closureReason(o, ctx.s)) open.add((st as any).offer_id);
  }
  return open;
}

async function run(svc: Svc, actor: string | null) {
  const { data: cfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
  if (!cfg) throw new Error('Einstellungen fehlen');
  if (cfg.emergency_stop || !cfg.service_active) return { ok: true, skipped: cfg.emergency_stop ? 'emergency_stop' : 'service_inactive' };
  const { count: activeCount } = await svc.from('ofc_offer_state').select('offer_id', { count: 'exact', head: true }).eq('monitoring_active', true).is('closed_at', null);
  if (!activeCount && !actor) return { ok: true, monitored: 0, skipped: 'nothing_monitored' };
  const now = new Date();
  const ctx: Ctx = { svc, cfg, s: toSettings(cfg), now, runId: crypto.randomUUID(), live: cfg.production_released === true && cfg.test_mode === false, sent: 0, previews: 0, skipped: 0, failed: 0 };
  const people = await loadPeople(svc);
  const states = await pageAll<any>((a, b) => svc.from('ofc_offer_state').select('*').eq('monitoring_active', true).is('closed_at', null).range(a, b));
  const offers = await loadOffers(svc, states.map((s) => s.offer_id));
  let closed = 0;
  const open: { st: any; o: any; age: number; employeeId: string | null; problem: string | null }[] = [];

  for (const st of states) {
    const o = offers.get(st.offer_id);
    if (!o || closureReason(o, ctx.s)) {
      await svc.rpc('ofc_sync_offer', { _offer_id: st.offer_id }); closed++; continue;
    }
    const r = resolveResponsible({ reassignedTo: st.reassigned_to, advisorName: o.advisor ?? st.advisor_name }, people.aliasMap, people.employees);
    const age = ageHours(st.offer_created_at, now);
    const stage = dueReminderStage(age, ctx.s);
    const next = nextReminderAt(st.offer_created_at, now, ctx.s);
    const patch: Record<string, unknown> = {};
    if (r.employeeId !== st.employee_id && !st.reassigned_to) patch.employee_id = r.employeeId;
    if (r.problem !== st.responsibility_problem) patch.responsibility_problem = r.problem;
    if (stage !== st.current_stage) patch.current_stage = stage;
    if ((next ?? null) !== (st.next_reminder_at ? new Date(st.next_reminder_at).toISOString() : null)) patch.next_reminder_at = next;
    if (Object.keys(patch).length) {
      patch.updated_at = now.toISOString();
      await svc.from('ofc_offer_state').update(patch).eq('offer_id', st.offer_id);
      if ('employee_id' in patch || 'responsibility_problem' in patch) {
        await svc.from('ofc_events').insert({ offer_id: st.offer_id, employee_id: r.employeeId, event_type: 'responsibility_resolved', details: { problem: r.problem, advisor: o.advisor ?? null } });
      }
      Object.assign(st, patch);
    }
    open.push({ st, o, age, employeeId: r.employeeId, problem: r.problem });
  }

  // ---- Erinnerungen an Verkäufer ----
  const sentRows = open.length ? await pageAll<any>((a, b) => svc.from('ofc_send_log').select('offer_id, kind, status, reason, idempotency_key')
    .in('kind', ['reminder_1', 'reminder_2', 'reminder_3']).in('offer_id', open.map((x) => x.st.offer_id).slice(0, 1000)).range(a, b)) : [];
  const sentStages = new Map<string, number[]>();
  for (const r of sentRows) {
    const isPreview = String(r.idempotency_key).startsWith('preview:');
    if (isPreview !== !ctx.live) continue;
    if (r.status === 'cancelled' || (r.status === 'failed' && r.reason === 'definite')) continue;
    sentStages.set(r.offer_id, [...(sentStages.get(r.offer_id) ?? []), Number(String(r.kind).slice(-1))]);
  }
  for (const x of open) {
    if (x.problem || !x.employeeId) continue;
    const already = sentStages.get(x.st.offer_id) ?? [];
    const failedRetry = sentRows.find((r) => r.offer_id === x.st.offer_id && r.status === 'failed' && r.reason === 'definite' && !String(r.idempotency_key).startsWith('preview:'));
    const stages = remindersToSend(x.age, already, ctx.s);
    const stage = (stages[0] ?? (failedRetry ? Number(String(failedRetry.kind).slice(-1)) : 0)) as 1 | 2 | 3 | 0;
    if (!stage) continue;
    const emp = people.employees.get(x.employeeId)!;
    if (!emp?.email) continue;
    const mail = reminderMail({
      stage, employeeName: emp.name, offerNumber: x.st.offer_number, customerName: reportOffer(x.st, x.o).customerName,
      customerPhone: x.o.cust?.phone ?? '', customerEmail: x.o.customer_email ?? x.o.cust?.email ?? '', device: x.o.device ?? '',
      value: Number(x.st.offer_value), currency: x.st.currency, createdAt: x.st.offer_created_at, ageHours: x.age,
      lastContactAt: x.st.last_contact_at, contactCount: x.st.contact_count,
    });
    const result = await dispatch(ctx, {
      key: reminderKey(x.st.offer_id, stage), kind: `reminder_${stage}`, offer_id: x.st.offer_id, employee_id: x.employeeId,
      recipient: { id: emp.id, email: emp.email }, subject: mail.subject, html: mail.html, text: mail.text,
    }, async () => {
      const fresh = (await loadOffers(svc, [x.st.offer_id])).get(x.st.offer_id);
      const { data: fst } = await svc.from('ofc_offer_state').select('*').eq('offer_id', x.st.offer_id).maybeSingle();
      const { data: fcfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
      if (!fresh || !fst || fst.closed_at || !fst.monitoring_active) return 'offer_closed';
      const people2 = people.employees.get(x.employeeId!);
      const d = reminderSendDecision({
        offer: fresh, stage, alreadySent: [], recipientActive: !!people2?.isActive,
        stillResponsible: (fst.reassigned_to ?? fst.employee_id) === x.employeeId,
        gate: { serviceActive: fcfg.service_active, emergencyStop: fcfg.emergency_stop, productionReleased: fcfg.production_released, testMode: fcfg.test_mode },
        now: new Date(), settings: toSettings(fcfg),
      });
      return d.send ? null : (d.reason ?? 'blocked');
    });
    if (result === 'sent') {
      await svc.from('ofc_events').insert({ offer_id: x.st.offer_id, employee_id: x.employeeId, event_type: `reminder_${stage}_sent`, details: { run: ctx.runId } });
      await notify(ctx, x.employeeId, `${stage}. Angebotserinnerung: ${x.st.offer_number}`, mail.subject, stage === 1 ? 'normal' : stage === 2 ? 'high' : 'urgent',
        `/verkauf/angebot/neu?edit=${encodeURIComponent(x.st.offer_number)}`, { ofc_offer_id: x.st.offer_id, level: stage === 1 ? 'normal' : stage === 2 ? 'wichtig' : 'dringend' });
    }
  }

  // ---- Eskalation und Tagesbericht je Mitarbeiter ----
  const recipients = escalationRecipients(cfg, people);
  const today = berlinDate(now);
  const byEmp = new Map<string, typeof open>();
  for (const x of open) if (x.employeeId && !x.problem) byEmp.set(x.employeeId, [...(byEmp.get(x.employeeId) ?? []), x]);
  let escalations = 0, dailyReports = 0;
  for (const [empId, list] of byEmp) {
    const emp = people.employees.get(empId)!;
    const firstTenant = list.find((x) => x.st.tenant_id)?.st.tenant_id;
    const info: EmployeeInfo = { id: empId, name: emp.name, department: emp.departmentId ? people.depMap.get(emp.departmentId) ?? '' : '',
      location: firstTenant ? people.tenantMap.get(firstTenant)?.city ?? '' : '', company: firstTenant ? people.tenantMap.get(firstTenant)?.name ?? '' : '' };
    const report = (subset: typeof open) => employeeSummary(subset.map((x) => reportOffer(x.st, x.o)), now, ctx.s);
    const escalatedNow = list.filter((x) => isEscalationDue(x.age, ctx.s) && !x.st.escalated_at);
    if (cfg.collective_reports_enabled && escalatedNow.length && recipients.length) {
      const setKey = await sha(escalatedNow.map((x) => x.st.offer_id).sort().join(','));
      const { summary, escalated } = report(list);
      const mail = escalationMail({ kind: 'escalation', employee: info, summary, rows: escalated, escalatedAt: now.toISOString() });
      let anySent = false;
      for (const rcp of recipients) {
        const res = await dispatch(ctx, {
          key: `${escalationRunKey(empId, setKey)}:to:${rcp.id}`, kind: 'escalation', employee_id: empId, recipient: { id: rcp.id, email: rcp.email! },
          subject: mail.subject, html: mail.html, text: mail.text, snapshot: escalated, summary,
        }, async () => ((await freshOpen(ctx, escalated.map((r) => r.id))).size ? null : 'all_offers_closed'));
        if (res === 'sent') {
          anySent = true;
          await notify(ctx, rcp.id, `Vertriebseskalation: ${emp.name}`, mail.subject, 'urgent', `/verkauf/angebotsueberwachung?tab=eskaliert&employee=${empId}`, { ofc_employee_id: empId, level: 'kritisch' });
        }
      }
      if (anySent) {
        escalations++;
        const ids = escalatedNow.map((x) => x.st.offer_id);
        await svc.from('ofc_offer_state').update({ escalated_at: now.toISOString(), updated_at: now.toISOString() }).in('offer_id', ids).is('escalated_at', null);
        await svc.from('ofc_events').insert(ids.map((id) => ({ offer_id: id, employee_id: empId, event_type: 'escalated', details: { run: ctx.runId, recipients: recipients.map((r) => r.id) } })));
        for (const x of escalatedNow) x.st.escalated_at = now.toISOString();
      }
    }
    const escalatedBeforeToday = list.filter((x) => {
      if (!isEscalationDue(x.age, ctx.s)) return false;
      const at = x.st.escalated_at ?? new Date(new Date(x.st.offer_created_at).getTime() + ctx.s.escalationHours * 3_600_000).toISOString();
      return berlinDate(new Date(at)) < today;
    });
    if (cfg.daily_report_enabled && cfg.collective_reports_enabled && isDailyReportWindow(now, ctx.s) && escalatedBeforeToday.length && recipients.length) {
      const { summary, escalated } = report(list);
      const mail = escalationMail({ kind: 'daily_report', employee: info, summary, rows: escalated, escalatedAt: now.toISOString() });
      let anySent = false;
      for (const rcp of recipients) {
        const res = await dispatch(ctx, {
          key: `${dailyReportKey(empId, today)}:to:${rcp.id}`, kind: 'daily_report', employee_id: empId, recipient: { id: rcp.id, email: rcp.email! },
          subject: mail.subject, html: mail.html, text: mail.text, snapshot: escalated, summary,
        }, async () => ((await freshOpen(ctx, escalated.map((r) => r.id))).size ? null : 'all_offers_closed'));
        if (res === 'sent') anySent = true;
      }
      if (anySent) { dailyReports++; await svc.from('ofc_events').insert({ employee_id: empId, event_type: 'daily_report_sent', details: { date: today, offers: escalated.map((r) => r.offerNumber) } }); }
    }
  }

  // ---- Angebote ohne verantwortlichen Mitarbeiter (täglich) ----
  const unassigned = open.filter((x) => x.problem);
  if (unassigned.length && recipients.length && isDailyReportWindow(now, ctx.s)) {
    const mail = unassignedMail(unassigned.map((x) => ({ offerNumber: x.st.offer_number, customerName: reportOffer(x.st, x.o).customerName,
      advisorName: x.o.advisor ?? null, problem: x.problem!, ageHours: x.age, value: Number(x.st.offer_value), currency: x.st.currency })));
    for (const rcp of recipients) {
      await dispatch(ctx, { key: `${unassignedReportKey(today)}:to:${rcp.id}`, kind: 'unassigned_report', recipient: { id: rcp.id, email: rcp.email! },
        subject: mail.subject, html: mail.html, text: mail.text, snapshot: unassigned.map((x) => x.st.offer_number) });
    }
  }

  // ---- Rückruftermine (interne Benachrichtigung) ----
  let callbacks = 0;
  if (ctx.live && cfg.callback_notifications_enabled !== false) {
    const { data: due } = await svc.from('ofc_contacts').select('id, offer_id, employee_id, callback_at, note')
      .lte('callback_at', now.toISOString()).is('callback_notified_at', null).limit(200);
    for (const c of due ?? []) {
      const x = open.find((y) => y.st.offer_id === (c as any).offer_id);
      if (!x) continue;
      const { data: upd } = await svc.from('ofc_contacts').update({ callback_notified_at: now.toISOString() }).eq('id', (c as any).id).is('callback_notified_at', null).select('id');
      if (!upd?.length) continue;
      await notify(ctx, x.employeeId ?? (c as any).employee_id, `Rückruf fällig: ${x.st.offer_number}`, `Vereinbarter Rückruf für ${reportOffer(x.st, x.o).customerName}`,
        'high', `/verkauf/angebot/neu?edit=${encodeURIComponent(x.st.offer_number)}`, { ofc_offer_id: x.st.offer_id, level: 'wichtig' });
      callbacks++;
    }
  }

  const result = { ok: true, mode: ctx.live ? 'live' : 'test', run: ctx.runId, monitored: open.length, closed, sent: ctx.sent, previews: ctx.previews,
    skipped: ctx.skipped, failed: ctx.failed, escalations, dailyReports, unassigned: unassigned.length, callbacks };
  if (ctx.sent || ctx.failed || ctx.previews || closed || actor) await svc.from('ofc_events').insert({ event_type: 'scheduler_run', details: result, actor });
  return result;
}

async function inventory(svc: Svc) {
  const { data: cfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
  const s = toSettings(cfg); const now = new Date();
  const people = await loadPeople(svc);
  const states = await pageAll<any>((a, b) => svc.from('ofc_offer_state').select('*').is('closed_at', null).range(a, b));
  const rows = states.map((st) => {
    const r = resolveResponsible({ reassignedTo: st.reassigned_to, advisorName: st.advisor_name }, people.aliasMap, people.employees);
    return { st, employeeId: r.employeeId, problem: r.problem };
  });
  const part = (f: (x: typeof rows[number]) => boolean) => inventoryAnalysis(rows.filter(f).map((x) => ({
    createdAt: x.st.offer_created_at, value: Number(x.st.offer_value), currency: x.st.currency, employeeId: x.problem ? null : x.employeeId,
  })), now, s);
  const byAdvisor = new Map<string, { advisor: string; normalized: string; count: number; employeeId: string | null; problem: string | null }>();
  for (const x of rows) {
    const k = normalizeAdvisorName(x.st.advisor_name) || '∅';
    const cur = byAdvisor.get(k) ?? { advisor: x.st.advisor_name ?? '', normalized: k === '∅' ? '' : k, count: 0, employeeId: x.employeeId, problem: x.problem };
    cur.count++; byAdvisor.set(k, cur);
  }
  return {
    ok: true,
    legacyPending: part((x) => x.st.is_legacy && !x.st.legacy_released_at),
    active: part((x) => x.st.monitoring_active),
    all: part(() => true),
    advisors: [...byAdvisor.values()].sort((a, b) => b.count - a.count),
  };
}

async function preview(svc: Svc, offerId?: string) {
  const { data: cfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
  const s = toSettings(cfg); const now = new Date();
  let st: any = null, o: any = null;
  if (offerId) {
    ({ data: st } = await svc.from('ofc_offer_state').select('*').eq('offer_id', offerId).maybeSingle());
    o = (await loadOffers(svc, [offerId])).get(offerId) ?? null;
  }
  const sample = {
    offerNumber: st?.offer_number ?? 'ANG-MUSTER-0001', customerName: o?.customer_name ?? 'Musterkunde GmbH', customerPhone: o?.cust?.phone ?? '+49 30 000000',
    customerEmail: o?.customer_email ?? 'kunde@example.com', device: o?.device ?? 'Alix BlueIce Smart KI', value: Number(st?.offer_value ?? 22900), currency: st?.currency ?? 'EUR',
  };
  const simulation = SIMULATION_AGES.map((h) => {
    const stage = dueReminderStage(h, s);
    return { ageHours: h, reminderStage: stage, escalation: isEscalationDue(h, s), action: stage === 0 ? 'Keine Aktion' : `${stage}. Erinnerung an Verkäufer${isEscalationDue(h, s) ? ' + Sammelbericht an Super Admin' : ''}` };
  });
  const created = new Date(now.getTime() - 25 * 3_600_000).toISOString();
  const reminders = ([1, 2, 3] as const).map((stage) => reminderMail({ stage, employeeName: 'Max Mustermann', ...sample, createdAt: created, ageHours: [25, 49, 73][stage - 1], lastContactAt: null, contactCount: 0 }));
  const rows: ReportOffer[] = [
    { id: 'a', offerNumber: sample.offerNumber, customerName: sample.customerName, device: sample.device, value: sample.value, currency: sample.currency, createdAt: new Date(now.getTime() - 200 * 3_600_000).toISOString(), lastContactAt: null, callbackAt: null, status: 'offen' },
    { id: 'b', offerNumber: 'ANG-MUSTER-0002', customerName: 'Beispiel Kosmetik', device: 'Alix O2', value: 9900, currency: 'EUR', createdAt: new Date(now.getTime() - 80 * 3_600_000).toISOString(), lastContactAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(), callbackAt: new Date(now.getTime() - 3_600_000).toISOString(), status: 'offen' },
  ];
  const { summary, escalated } = employeeSummary(rows, now, s);
  const escalation = escalationMail({ kind: 'escalation', employee: { id: '00000000-0000-0000-0000-000000000000', name: 'Max Mustermann', department: 'Vertrieb', location: 'Berlin', company: 'Alix Deutschland' }, summary, rows: escalated, escalatedAt: now.toISOString() });
  return { ok: true, simulation, reminders: reminders.map((m) => ({ subject: m.subject, html: m.html })), escalation: { subject: escalation.subject, html: escalation.html } };
}

/**
 * Freigabe-Vorschau mit echten Daten: was ein zugeordneter Mitarbeiter erhalten würde und welche
 * Angebote ohne Zuordnung gemeldet würden. Erzeugt nichts, versendet nichts, schreibt nichts.
 */
async function realPreview(svc: Svc, employeeId?: string) {
  const { data: cfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
  const s = toSettings(cfg); const now = new Date();
  const people = await loadPeople(svc);
  const recipients = escalationRecipients(cfg, people).map((r) => ({ id: r.id, name: r.name, email: r.email }));
  const states = await pageAll<any>((a, b) => svc.from('ofc_offer_state').select('*').is('closed_at', null).range(a, b));
  const rows = states.map((st) => ({ st, ...resolveResponsible({ reassignedTo: st.reassigned_to, advisorName: st.advisor_name }, people.aliasMap, people.employees) }));

  const problems = rows.filter((x) => x.problem);
  const probOffers = await loadOffers(svc, problems.map((x) => x.st.offer_id));
  const unassignedRows = problems
    .map((x) => ({ offerNumber: x.st.offer_number, customerName: reportOffer(x.st, probOffers.get(x.st.offer_id)).customerName, advisorName: x.st.advisor_name,
      problem: x.problem as string, ageHours: ageHours(x.st.offer_created_at, now), value: Number(x.st.offer_value), currency: x.st.currency || 'EUR' }))
    .sort((a, b) => b.ageHours - a.ageHours);
  const um = unassignedRows.length ? unassignedMail(unassignedRows) : null;
  const result: Record<string, unknown> = {
    ok: true, recipients,
    unassigned: { count: unassignedRows.length, mail: um ? { subject: um.subject, html: um.html } : null },
  };
  if (!employeeId) return result;

  const emp = people.employees.get(employeeId);
  const mine = rows.filter((x) => !x.problem && x.employeeId === employeeId);
  const offers = await loadOffers(svc, mine.map((x) => x.st.offer_id));
  const list = mine.map((x) => ({ st: x.st, o: offers.get(x.st.offer_id), age: ageHours(x.st.offer_created_at, now) })).filter((x) => x.o);
  const counts = { open: list.length, monitored: list.filter((x) => x.st.monitoring_active).length, legacy: list.filter((x) => x.st.is_legacy && !x.st.legacy_released_at).length };
  const base = { ok: true, ...result, employee: emp ? { id: emp.id, name: emp.name, email: emp.email, isActive: emp.isActive } : null, counts };
  if (!emp || !list.length) return { ...base, reminder: null, escalation: null };

  // Erinnerung: jüngstes offenes Angebot mit seiner aktuell fälligen Stufe (mindestens Stufe 1 zur Ansicht).
  const newest = [...list].sort((a, b) => a.age - b.age)[0];
  const due = dueReminderStage(newest.age, s);
  const stage = (due || 1) as 1 | 2 | 3;
  const rm = reminderMail({
    stage, employeeName: emp.name, offerNumber: newest.st.offer_number, customerName: reportOffer(newest.st, newest.o).customerName,
    customerPhone: newest.o.cust?.phone ?? '', customerEmail: newest.o.customer_email ?? newest.o.cust?.email ?? '', device: newest.o.device ?? '',
    value: Number(newest.st.offer_value), currency: newest.st.currency, createdAt: newest.st.offer_created_at, ageHours: newest.age,
    lastContactAt: newest.st.last_contact_at, contactCount: newest.st.contact_count,
  });
  const firstTenant = list.find((x) => x.st.tenant_id)?.st.tenant_id;
  const info: EmployeeInfo = { id: emp.id, name: emp.name, department: emp.departmentId ? people.depMap.get(emp.departmentId) ?? '' : '',
    location: firstTenant ? people.tenantMap.get(firstTenant)?.city ?? '' : '', company: firstTenant ? people.tenantMap.get(firstTenant)?.name ?? '' : '' };
  const { summary, escalated } = employeeSummary(list.map((x) => reportOffer(x.st, x.o)), now, s);
  const em = escalated.length ? escalationMail({ kind: 'escalation', employee: info, summary, rows: escalated, escalatedAt: now.toISOString() }) : null;
  return {
    ...base,
    reminder: { subject: rm.subject, html: rm.html, offerNumber: newest.st.offer_number, stage, dueNow: due > 0 },
    escalation: em ? { subject: em.subject, html: em.html, offers: escalated.length } : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const access = await requireProcessAccess(req, corsHeaders, ['Super Admin', 'Admin']);
  if ('response' in access) return access.response;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return jsonResponse(corsHeaders, { error: parsed.error.flatten().fieldErrors }, 400);
  const { action, offerId, employeeId } = parsed.data;
  const isSuper = access.machine || access.roles.includes('Super Admin');
  if (access.machine && !['run', 'cron'].includes(action)) return jsonResponse(corsHeaders, { error: 'Forbidden' }, 403);
  if (['run', 'cron', 'test_email'].includes(action) && !isSuper) return jsonResponse(corsHeaders, { error: 'Nur Super Admin' }, 403);
  if (employeeId && !isUuid(employeeId)) return jsonResponse(corsHeaders, { error: 'employeeId' }, 400);
  if (offerId && !isUuid(offerId)) return jsonResponse(corsHeaders, { error: 'offerId' }, 400);
  const svc = svcClient();
  try {
    if (action === 'run' || action === 'cron') return jsonResponse(corsHeaders, await run(svc, access.userId));
    if (action === 'inventory') return jsonResponse(corsHeaders, await inventory(svc));
    if (action === 'preview') return jsonResponse(corsHeaders, await preview(svc, offerId));
    if (action === 'real_preview') return jsonResponse(corsHeaders, await realPreview(svc, employeeId));
    // test_email: nur an die eigene Adresse des angemeldeten Super Admins
    const { data: me } = await svc.from('user_profiles').select('id, email, full_name, is_active').eq('id', access.userId!).maybeSingle();
    if (!me?.email || !me.is_active) return jsonResponse(corsHeaders, { error: 'Keine E-Mail-Adresse hinterlegt' }, 400);
    const { data: cfg } = await svc.from('ofc_settings').select('*').eq('id', 1).single();
    if (cfg.emergency_stop) return jsonResponse(corsHeaders, { error: 'Notstopp aktiv' }, 409);
    const p = await preview(svc, offerId);
    const minute = new Date().toISOString().slice(0, 16);
    const ctx: Ctx = { svc, cfg, s: toSettings(cfg), now: new Date(), runId: crypto.randomUUID(), live: true, sent: 0, previews: 0, skipped: 0, failed: 0 };
    const res = await dispatch(ctx, { key: `test:${me.id}:${minute}`, kind: 'test', recipient: { id: me.id, email: me.email },
      subject: `[TEST] ${p.reminders[0].subject}`, html: p.reminders[0].html, text: p.reminders[0].subject });
    return jsonResponse(corsHeaders, { ok: res === 'sent', result: res, recipient: maskEmail(me.email) }, res === 'failed' ? 502 : 200);
  } catch (err) {
    console.error('offer-control-scheduler', (err as Error).message);
    return jsonResponse(corsHeaders, { ok: false, error: 'Interner Fehler' }, 500);
  }
});
