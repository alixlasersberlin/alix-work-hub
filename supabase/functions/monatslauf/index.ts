// Monatslauf ohne Zoho: erzeugt am 1. und 15. Ratenabrechnungen bzw. Rechnungen mit MwSt und versendet sie.
// Mitarbeiter: ausschließlich Admin und Super Admin (Vorschau, Start, Einstellungen); alle anderen Rollen 403.
// Maschine: x-cron-secret (Zeitplan und Selbstfortsetzung großer Läufe).
import '../_shared/global-bcc.ts';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import {
  ARCHIVE_BCC, MONATSLAUF_SOURCES, SUMMARY_RECIPIENT, berlinToday, dateDe, euro, isRunDay, nextRunDay, sendQueue, startNextDate,
} from '../_shared/monatslauf-rules.ts';
import { belegPdf } from '../_shared/monatslauf-pdf.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const SETTINGS_KEY = 'monatslauf';
const BUCKET = 'order-invoices';
const BATCH_MS = 40_000;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('preview'), run_date: dateStr }),
  z.object({ action: z.literal('start_preview'), start_date: dateStr }),
  z.object({ action: z.literal('apply_start'), start_date: dateStr, confirm_zoho_stopped: z.literal(true) }),
  z.object({ action: z.literal('execute'), run_date: dateStr, expected_count: z.number().int().min(0) }),
  z.object({ action: z.literal('set_auto'), enabled: z.boolean() }),
  z.object({ action: z.literal('pdf'), invoice_id: z.string().uuid() }),
  z.object({ action: z.literal('cron') }),
  z.object({ action: z.literal('continue'), run_id: z.string().uuid() }),
  z.object({ action: z.literal('resume'), run_id: z.string().uuid() }),
]);

type Settings = {
  zoho_stopped_confirmed?: boolean; zoho_confirmed_at?: string; zoho_confirmed_by?: string;
  start_date?: string; start_applied_at?: string; start_changed?: number;
  first_run_reviewed?: boolean; first_run_id?: string;
  auto_enabled?: boolean; auto_changed_at?: string; auto_changed_by?: string;
};

const db = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function readSettings(svc: any): Promise<Settings> {
  const { data } = await svc.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  try { return data?.value ? JSON.parse(data.value) : {}; } catch { return {}; }
}
async function writeSettings(svc: any, s: Settings, uid: string | null) {
  const value = JSON.stringify(s);
  const { data } = await svc.from('app_settings').select('id').eq('key', SETTINGS_KEY).maybeSingle();
  const res = data
    ? await svc.from('app_settings').update({ value, updated_at: new Date().toISOString(), updated_by: uid }).eq('key', SETTINGS_KEY)
    : await svc.from('app_settings').insert({ key: SETTINGS_KEY, value, updated_by: uid });
  if (res.error) throw new Error('Einstellungen konnten nicht gespeichert werden.');
}

async function machineOk(req: Request, svc: any) {
  // Selbstfortsetzung: der Dienstschlüssel verlässt den Server nie und ist immer vorhanden.
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (service && bearer === service) return true;
  const supplied = req.headers.get('x-cron-secret');
  if (!supplied) return false;
  const env = Deno.env.get('CRON_SECRET');
  if (env && supplied === env) return true;
  const check = await svc.rpc('auto_az_secret_ok', { p_secret: supplied });
  return !check.error && check.data === true;
}

const PROFILE_FIELDS = 'id, source_system, reference_number, recurrence_name, zoho_recurring_invoice_id, status, customer_id, customer_name, company_name, email, total, currency, next_invoice_date, start_date, end_date, recurrence_frequency, repeat_every, document_type';

async function activeProfiles(svc: any) {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from('zoho_recurring_profiles').select(PROFILE_FIELDS)
      .in('source_system', MONATSLAUF_SOURCES as unknown as string[]).ilike('status', 'active')
      .order('id').range(from, from + 999);
    if (error) throw new Error('Verträge konnten nicht gelesen werden.');
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

async function customersFor(svc: any, profiles: any[]) {
  const zoho = [...new Set(profiles.filter((p) => p.source_system === 'zoho_eu_1' && p.customer_id).map((p) => p.customer_id))];
  const uuids = [...new Set(profiles.filter((p) => p.source_system !== 'zoho_eu_1' && /^[0-9a-f-]{36}$/i.test(p.customer_id ?? '')).map((p) => p.customer_id))];
  const map = new Map<string, any>();
  for (let i = 0; i < zoho.length; i += 200) {
    const { data } = await svc.from('customers').select('id, external_customer_id, company_name, contact_name, email, billing_address')
      .eq('source_system', 'zoho_eu_1').in('external_customer_id', zoho.slice(i, i + 200));
    for (const c of data ?? []) map.set(`zoho_eu_1|${c.external_customer_id}`, c);
  }
  for (let i = 0; i < uuids.length; i += 200) {
    const { data } = await svc.from('customers').select('id, external_customer_id, company_name, contact_name, email, billing_address')
      .in('id', uuids.slice(i, i + 200));
    for (const c of data ?? []) map.set(`uuid|${c.id}`, c);
  }
  return (p: any) => map.get(p.source_system === 'zoho_eu_1' ? `zoho_eu_1|${p.customer_id}` : `uuid|${p.customer_id}`) ?? null;
}

async function previewRun(svc: any, runDate: string) {
  const profiles = await activeProfiles(svc);
  const due = profiles.filter((p) => String(p.next_invoice_date ?? '').slice(0, 10) === runDate);
  const overdue = profiles.filter((p) => p.next_invoice_date && String(p.next_invoice_date).slice(0, 10) < runDate).length;
  const customer = await customersFor(svc, due);
  const items = due.map((p) => {
    const c = customer(p);
    const recipient = (c?.email || p.email || '').trim() || null;
    const problems: string[] = [];
    if (!(Number(p.total) > 0)) problems.push('Betrag fehlt');
    if (!String(p.recurrence_frequency ?? 'months').toLowerCase().startsWith('month')) problems.push('Kein Monatsvertrag');
    if (p.end_date && String(p.end_date).slice(0, 10) < runDate) problems.push('Vertragsende überschritten – kein Beleg');
    if (!recipient) problems.push('Keine E-Mail-Adresse – Beleg wird erstellt, aber nicht versendet');
    return {
      profile_id: p.id, customer: c?.company_name || p.company_name || c?.contact_name || p.customer_name,
      contract: p.reference_number || p.recurrence_name, amount: Number(p.total ?? 0),
      document_type: p.document_type, recipient, problems,
    };
  }).sort((a, b) => String(a.customer).localeCompare(String(b.customer), 'de'));
  const billable = items.filter((i) => i.amount > 0 && !i.problems.some((x) => x === 'Kein Monatsvertrag' || x.startsWith('Vertragsende')));
  return {
    run_date: runDate, count: billable.length,
    sum: Math.round(billable.reduce((s, i) => s + i.amount, 0) * 100) / 100,
    without_email: items.filter((i) => !i.recipient).length,
    overdue_contracts: overdue, items,
  };
}

async function sendMail(payload: Record<string, unknown>, idempotencyKey: string) {
  const gateway = Deno.env.get('LOVABLE_API_KEY'); const resend = Deno.env.get('RESEND_API_KEY');
  if (!gateway || !resend) throw Object.assign(new Error('Versandkonfiguration fehlt'), { definite: true });
  let response: Response;
  try {
    response = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    });
  } catch (_e) {
    throw Object.assign(new Error('Versand nicht bestätigt (Zeitüberschreitung)'), { definite: false });
  }
  if (!response.ok) throw Object.assign(new Error(`Versand abgelehnt (${response.status})`), { definite: response.status < 500 });
  const accepted = await response.json().catch(() => ({}));
  if (!accepted?.id) throw Object.assign(new Error('Versandbestätigung fehlt'), { definite: false });
  return accepted.id as string;
}

function b64(bytes: Uint8Array) {
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function recipientFor(svc: any, inv: any) {
  const raw = inv.raw_data ?? {};
  if (raw.customer_uuid) {
    const { data } = await svc.from('customers').select('email').eq('id', raw.customer_uuid).maybeSingle();
    if (data?.email?.trim()) return data.email.trim();
  }
  return (raw.recipient ?? '').trim() || null;
}

async function sendBeleg(svc: any, inv: any) {
  const sourceId = `monatslauf-${inv.id}`;
  const raw = inv.raw_data ?? {};
  const recipient = await recipientFor(svc, inv);
  if (!recipient) return { status: 'no_recipient', error: 'Keine E-Mail-Adresse am Kundenkonto' };
  const isRe = raw.document_type === 'rechnung_mwst';
  const label = isRe ? 'Rechnung' : 'Ratenabrechnung';
  const contract = raw.contract_reference ?? inv.reference_number ?? '';
  const subject = `Ihre ${label} ${inv.invoice_number} – Vertrag ${contract}`;
  const text = `Guten Tag,\n\nanbei erhalten Sie Ihre ${label} ${inv.invoice_number} vom ${dateDe(inv.invoice_date)} zur monatlichen Ratenzahlung aus ${contract} über ${euro(Number(inv.total))} als PDF.\n\nFällig am: ${dateDe(inv.due_date ?? inv.invoice_date)} (Alix Sofort).\n\nVielen Dank - Alix Lasers\n\nMit freundlichen Grüßen\nAlix Lasers Finance`;

  // Versandsperre: genau ein Eintrag je Beleg; nur endgültig abgelehnte Versuche dürfen erneut versucht werden.
  const lock = await svc.from('email_send_log').insert({
    source_id: sourceId, recipient_email: recipient, subject, template: 'monatslauf', status: 'sending', source_system: inv.source_system,
    metadata: { invoice_id: inv.id, invoice_number: inv.invoice_number, run_id: raw.run_id, pdf_path: raw.pdf_path },
  });
  if (lock.error) {
    const retry = await svc.from('email_send_log').update({ status: 'sending', recipient_email: recipient, subject })
      .eq('source_id', sourceId).eq('template', 'monatslauf').eq('status', 'failed').select('id');
    if (retry.error || !retry.data?.length) return { status: 'already' };
  }
  try {
    const { path, pdf } = await belegPdf(svc, inv);
    const id = await sendMail({
      from: 'Alix Lasers Finance <finance@alixwork.de>', to: [recipient], bcc: [ARCHIVE_BCC], reply_to: 'buchhaltung@alix-operation.de',
      subject, text, attachments: [{ filename: `${label}_${inv.invoice_number}.pdf`, content: b64(pdf), content_type: 'application/pdf' }],
    }, sourceId);
    await svc.from('email_send_log').update({ status: 'sent', provider_message_id: id, sent_at: new Date().toISOString(),
      metadata: { invoice_id: inv.id, invoice_number: inv.invoice_number, run_id: raw.run_id, pdf_path: path } })
      .eq('source_id', sourceId).eq('template', 'monatslauf');
    return { status: 'sent', recipient };
  } catch (e) {
    const definite = (e as any)?.definite !== false;
    const msg = e instanceof Error ? e.message : 'Versand fehlgeschlagen';
    await svc.from('email_send_log').update({ status: definite ? 'failed' : 'uncertain', metadata: { invoice_id: inv.id, invoice_number: inv.invoice_number, run_id: raw.run_id, error: msg } })
      .eq('source_id', sourceId).eq('template', 'monatslauf');
    return { status: definite ? 'failed' : 'uncertain', error: msg, recipient };
  }
}

/** Arbeit nach der Antwort weiterführen: unabhängig von der Verbindung des Aufrufers. */
function background(work: Promise<unknown>) {
  const safe = work.catch((e) => console.error('monatslauf background', e));
  // @ts-ignore EdgeRuntime ist in Supabase verfügbar
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(safe);
}

async function processRun(svc: any, runId: string) {
  const started = Date.now();
  const { data: run } = await svc.from('ratenplan_invoice_runs').select('*').eq('id', runId).maybeSingle();
  if (!run || run.status !== 'running') return { done: true };
  const runDate = run.scope?.run_date as string;
  const stats = run.stats ?? { created: 0, created_sum: 0, sent: 0, errors: [], ended: 0 };
  const err = (e: Record<string, unknown>) => { stats.errors = [...(stats.errors ?? []), e].slice(0, 500); };

  // 1) Belege erzeugen (atomar je Vertrag: Nummer, Beleg, Letzte/Nächste, Vertragsende)
  const profiles = (await activeProfiles(svc)).filter((p) => String(p.next_invoice_date ?? '').slice(0, 10) === runDate);
  let claimsCut = false;
  for (const p of profiles) {
    if (Date.now() - started > BATCH_MS) { claimsCut = true; break; }
    const res = await svc.rpc('monatslauf_claim', { p_profile: p.id, p_run_date: runDate, p_run: runId });
    const name = p.company_name || p.customer_name;
    if (res.error) { err({ customer: name, contract: p.reference_number, reason: 'Beleg konnte nicht erstellt werden' }); console.error('claim', p.id, res.error.message); continue; }
    if (res.data?.skipped) { if (res.data.skipped !== 'not_due') err({ customer: name, contract: p.reference_number, reason: `Übersprungen: ${res.data.skipped}` }); continue; }
    if (res.data?.existing) continue;
    stats.created += 1; stats.created_sum = Math.round((stats.created_sum + Number(p.total)) * 100) / 100;
    if (res.data?.contract_ended) stats.ended += 1;
  }

  // 2) Offene Belege dieses Lauftags versenden
  const { data: invoices, error: invoicesError } = await svc.from('zoho_invoices')
    .select('id, source_system, invoice_number, invoice_date, due_date, customer_name, billing_address, total, reference_number, raw_data')
    .in('source_system', ['zoho_eu_1', 'internal']).eq('invoice_date', runDate).eq('raw_data->>created_from', 'monatslauf');
  if (invoicesError) throw new Error('Belege konnten nicht gelesen werden.');
  const all: any[] = invoices ?? [];
  const logs = new Map<string, { status: string; created_at?: string | null }>();
  for (let i = 0; i < all.length; i += 200) {
    const { data, error } = await svc.from('email_send_log').select('source_id, status, created_at').eq('template', 'monatslauf')
      .in('source_id', all.slice(i, i + 200).map((x) => `monatslauf-${x.id}`));
    // Ohne gesicherten Versandstand wird nichts gesendet.
    if (error) throw new Error('Versandstand konnte nicht gelesen werden.');
    for (const r of data ?? []) logs.set(String(r.source_id).slice('monatslauf-'.length), r);
  }
  // Kleine Durchgänge: jeder Beleg höchstens einmal je Lauf, unbestätigte Sendungen nie erneut.
  const queue = claimsCut ? { send: [], pending: 1, unconfirmed: [] } : sendQueue(all, logs, stats.cursor ?? null);
  let pending = queue.pending;
  const sentIds = new Set<string>([...logs].filter(([, l]) => l.status === 'sent').map(([id]) => id));
  for (const inv of queue.unconfirmed) err({ number: inv.invoice_number, customer: inv.customer_name, reason: 'Versand nicht bestätigt – bitte prüfen, wird nicht automatisch wiederholt' });
  for (const inv of queue.send) {
    if (Date.now() - started > BATCH_MS) { pending += 1; continue; }
    const r = await sendBeleg(svc, inv);
    stats.cursor = inv.invoice_number;
    if (r.status === 'sent') sentIds.add(inv.id);
    else if (r.status !== 'already') err({ number: inv.invoice_number, customer: inv.customer_name, reason: r.error });
  }
  // Zahlen aus dem gespeicherten Stand ableiten, damit ein unterbrochener Durchgang nichts verfälscht.
  const own = all.filter((i) => i.raw_data?.run_id === runId);
  stats.created = Math.max(Number(stats.created ?? 0), own.length);
  if (own.length) stats.created_sum = Math.round(own.reduce((sum, i) => sum + Number(i.total ?? 0), 0) * 100) / 100;
  stats.sent = own.filter((i) => sentIds.has(i.id)).length;
  const done = pending === 0;
  // Fehlerliste je Lauf eindeutig halten (wiederholte Durchgänge melden denselben Fall nur einmal)
  const seen = new Set<string>();
  stats.errors = (stats.errors ?? []).filter((e: any) => { const k = `${e.number ?? ''}|${e.customer ?? ''}|${e.reason}`; if (seen.has(k)) return false; seen.add(k); return true; });
  await svc.from('ratenplan_invoice_runs').update({ stats, status: done ? 'completed' : 'running', finished_at: done ? new Date().toISOString() : null }).eq('id', runId);

  if (done) {
    const lines = (stats.errors ?? []).map((e: any) => `- ${e.number ?? e.contract ?? ''} ${e.customer ?? ''}: ${e.reason}`).join('\n') || 'keine';
    try {
      await sendMail({
        from: 'AlixWork Monatslauf <finance@alixwork.de>', to: [SUMMARY_RECIPIENT], headers: { 'X-Alix-No-System-Copies': '1' },
        subject: `Monatslauf ${dateDe(runDate)}: ${stats.created} Belege, ${euro(stats.created_sum)}`,
        text: `Monatslauf vom ${dateDe(runDate)} (${run.mode === 'monatslauf_auto' ? 'automatisch' : 'manuell'})\n\nErstellte Belege: ${stats.created}\nSumme: ${euro(stats.created_sum)}\nVersendet: ${stats.sent}\nBeendete Verträge: ${stats.ended}\n\nFehlerliste:\n${lines}\n\nNachzügler können in AlixWork unter Finanzen → Monatslauf erneut versendet werden.`,
      }, `monatslauf-summary-${runId}-${stats.created}-${stats.sent}`);
    } catch (e) { console.error('summary', e); }
  } else {
    // Nächster kleiner Durchgang als eigener Aufruf; er antwortet sofort und arbeitet im Hintergrund weiter.
    await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/monatslauf`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
      body: JSON.stringify({ action: 'continue', run_id: runId }),
    }).catch((e) => console.error('continue', e));
  }
  return { done, stats };
}

async function startRun(svc: any, runDate: string, mode: 'monatslauf_auto' | 'monatslauf_manual', uid: string | null) {
  const since = new Date(Date.now() - 20 * 60_000).toISOString();
  const { data: running } = await svc.from('ratenplan_invoice_runs').select('id').in('mode', ['monatslauf_auto', 'monatslauf_manual'])
    .eq('status', 'running').eq('scope->>run_date', runDate).gte('created_at', since).limit(1);
  if (running?.length) return { error: 'Für diesen Lauftag läuft bereits ein Monatslauf.' };
  const { data: run, error } = await svc.from('ratenplan_invoice_runs').insert({
    mode, status: 'running', created_by: uid, scope: { run_date: runDate },
    stats: { created: 0, created_sum: 0, sent: 0, errors: [], ended: 0 },
  }).select('id').single();
  if (error) throw new Error('Lauf konnte nicht angelegt werden.');
  background(processRun(svc, run.id));
  return { run_id: run.id, done: false };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);
  const svc = db();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;

  try {
    if (body.action === 'cron' || body.action === 'continue') {
      if (!(await machineOk(req, svc))) return json({ error: 'Unauthorized' }, 401);
      if (body.action === 'continue') { background(processRun(svc, body.run_id)); return json({ accepted: true }, 202); }
      const today = berlinToday();
      const s = await readSettings(svc);
      if (!isRunDay(today)) return json({ skipped: 'kein Lauftag' });
      if (!s.auto_enabled || !s.zoho_stopped_confirmed || !s.first_run_reviewed || !s.start_date || today < s.start_date) {
        return json({ skipped: 'automatischer Lauf nicht freigegeben' });
      }
      return json(await startRun(svc, today, 'monatslauf_auto', null));
    }

    const access = await requireCallerAccess(req, corsHeaders, ['Admin', 'Super Admin']);
    if ('response' in access) return access.response;
    if (!access.tenants.some((t: any) => t.code === 'DE')) return json({ error: 'Forbidden' }, 403);
    const uid = access.user.id;
    const canRun = access.roles.some((r: string) => r === 'Admin' || r === 'Super Admin');
    const adminOnly = () => json({ error: 'Nur Admin und Super Admin dürfen den Monatslauf starten oder ändern.' }, 403);

    if (body.action === 'status') {
      const s = await readSettings(svc);
      const { data: runs } = await svc.from('ratenplan_invoice_runs').select('id, mode, status, scope, stats, created_at, finished_at')
        .in('mode', ['monatslauf_auto', 'monatslauf_manual']).order('created_at', { ascending: false }).limit(20);
      const today = berlinToday();
      return json({ settings: s, runs: runs ?? [], today, next_run_day: nextRunDay(today), can_run: canRun });
    }
    if (body.action === 'preview') return json(await previewRun(svc, body.run_date));
    if (body.action === 'pdf') {
      const { data: inv } = await svc.from('zoho_invoices')
        .select('id, invoice_number, invoice_date, due_date, customer_name, billing_address, total, reference_number, raw_data').eq('id', body.invoice_id).maybeSingle();
      if (!inv || inv.raw_data?.created_from !== 'monatslauf') return json({ error: 'Beleg nicht gefunden' }, 404);
      await belegPdf(svc, inv); // fehlende Datei einmalig aus dem gespeicherten Beleg anlegen
      const { data } = await svc.storage.from(BUCKET).createSignedUrl(inv.raw_data.pdf_path, 120);
      if (!data?.signedUrl) return json({ error: 'PDF noch nicht erstellt' }, 404);
      return json({ url: data.signedUrl });
    }
    if (body.action === 'start_preview') {
      const profiles = await activeProfiles(svc);
      const changes = profiles.map((p) => {
        const before = p.next_invoice_date ? String(p.next_invoice_date).slice(0, 10) : null;
        return { profile_id: p.id, customer: p.company_name || p.customer_name, contract: p.reference_number, before, after: startNextDate(before, body.start_date, p.start_date) };
      });
      const byDate: Record<string, number> = {};
      for (const c of changes) byDate[c.after] = (byDate[c.after] ?? 0) + 1;
      const otherDay = changes.filter((c) => c.before && ![1, 15].includes(Number(c.before.slice(8, 10))));
      return json({ start_date: body.start_date, contracts: changes.length, by_date: byDate, other_payday: otherDay });
    }

    if (!canRun) return adminOnly();

    if (body.action === 'resume') {
      const { data: run } = await svc.from('ratenplan_invoice_runs').select('id, status, mode').eq('id', body.run_id).maybeSingle();
      if (!run || !['monatslauf_auto', 'monatslauf_manual'].includes(run.mode)) return json({ error: 'Lauf nicht gefunden' }, 404);
      if (run.status !== 'running') return json({ error: 'Dieser Lauf ist bereits abgeschlossen.' }, 409);
      await svc.from('finance_audit_trail').insert({ module: 'monatslauf', entity_table: 'ratenplan_invoice_runs', entity_id: run.id, action: 'update', new_data: { resumed: true }, user_id: uid, accounting_region: 'EU' });
      background(processRun(svc, run.id));
      return json({ accepted: true });
    }
    if (body.action === 'apply_start') {
      if (!isRunDay(body.start_date) || body.start_date < berlinToday()) return json({ error: 'Starttag muss ein künftiger 1. oder 15. sein.' }, 400);
      const profiles = await activeProfiles(svc);
      let changed = 0;
      for (const p of profiles) {
        const before = p.next_invoice_date ? String(p.next_invoice_date).slice(0, 10) : null;
        const after = startNextDate(before, body.start_date, p.start_date);
        if (after === before) continue;
        const { error } = await svc.from('zoho_recurring_profiles').update({ next_invoice_date: after }).eq('id', p.id);
        if (error) throw new Error('Starttermine konnten nicht vollständig gesetzt werden.');
        changed += 1;
      }
      const s = await readSettings(svc);
      await writeSettings(svc, { ...s, zoho_stopped_confirmed: true, zoho_confirmed_at: new Date().toISOString(), zoho_confirmed_by: uid, start_date: body.start_date, start_applied_at: new Date().toISOString(), start_changed: changed }, uid);
      await svc.from('finance_audit_trail').insert({ module: 'monatslauf', entity_table: 'zoho_recurring_profiles', entity_id: uid, action: 'update', new_data: { start_date: body.start_date, changed, contracts: profiles.length }, user_id: uid, accounting_region: 'EU' });
      return json({ ok: true, changed, contracts: profiles.length });
    }
    if (body.action === 'set_auto') {
      const s = await readSettings(svc);
      if (body.enabled && (!s.zoho_stopped_confirmed || !s.first_run_reviewed)) return json({ error: 'Automatik erst nach bestätigter Zoho-Abschaltung und geprüftem ersten Lauf.' }, 409);
      await writeSettings(svc, { ...s, auto_enabled: body.enabled, auto_changed_at: new Date().toISOString(), auto_changed_by: uid }, uid);
      return json({ ok: true, auto_enabled: body.enabled });
    }
    if (body.action === 'execute') {
      const s = await readSettings(svc);
      if (!s.zoho_stopped_confirmed || !s.start_date) return json({ error: 'Zuerst Zoho-Abschaltung bestätigen und Starttermine setzen.' }, 409);
      if (!isRunDay(body.run_date) || body.run_date > berlinToday() || body.run_date < s.start_date) return json({ error: 'Nur ein erreichter Lauftag (1. oder 15.) ab dem Starttag ist möglich.' }, 400);
      const preview = await previewRun(svc, body.run_date);
      if (preview.count !== body.expected_count) return json({ error: 'Die Vorschau hat sich geändert. Bitte Vorschau neu laden.', preview }, 409);
      const result = await startRun(svc, body.run_date, 'monatslauf_manual', uid);
      if (!('error' in result) && !s.first_run_reviewed) await writeSettings(svc, { ...s, first_run_reviewed: true, first_run_id: result.run_id }, uid);
      return json(result, 'error' in result ? 409 : 200);
    }
    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    console.error('monatslauf', e);
    return json({ error: e instanceof Error ? e.message : 'Monatslauf fehlgeschlagen' }, 500);
  }
});
