/**
 * Regeln der Rückrufzentrale: Frist in Geschäftszeiten (Europe/Berlin), Empfänger je Abteilung
 * und nachvollziehbare Änderungen. Reine Funktionen – ohne Datenbank und ohne Versand.
 */
import { z } from 'npm:zod@3';

export const CALLBACK_DEPARTMENTS = ['sales', 'lieferungen', 'technik', 'finance', 'allgemein'] as const;
export type CallbackDepartment = (typeof CALLBACK_DEPARTMENTS)[number];
export const CALLBACK_STATUSES = ['new', 'in_progress', 'done', 'dismissed'] as const;
export type CallbackStatus = (typeof CALLBACK_STATUSES)[number];
export const isOpen = (status: string) => status === 'new' || status === 'in_progress';

const ids = z.array(z.string().uuid()).max(20).default([]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Vorschlag: 2 Geschäftsstunden, Mo–Fr 10–17 Uhr. Benachrichtigung und Eskalation sind aus, bis sie jemand einschaltet. */
export const CallbackConfig = z.object({
  notify_enabled: z.boolean().default(false),
  recipients: z.object({ sales: ids, lieferungen: ids, technik: ids, finance: ids, allgemein: ids }).default({}),
  department_members: z.object({ sales: ids, lieferungen: ids, technik: ids, finance: ids, allgemein: ids }).default({}),
  deadline_hours: z.number().min(0.5).max(72).default(2),
  business_start: clock.default('10:00'),
  business_end: clock.default('17:00'),
  business_days: z.array(z.number().int().min(1).max(7)).min(1).max(7).default([1, 2, 3, 4, 5]),
  escalation_enabled: z.boolean().default(false),
  escalation_recipients: ids,
  /** Eskaliert wird nur, was nach dem Einschalten eingegangen ist – nie rückwirkend. */
  escalation_since: z.string().datetime({ offset: true }).nullable().default(null),
}).refine((c) => minutes(c.business_start) < minutes(c.business_end), { message: 'Geschäftsbeginn muss vor dem Geschäftsende liegen', path: ['business_end'] });
export type CallbackConfig = z.infer<typeof CallbackConfig>;

export const DEFAULT_CONFIG: CallbackConfig = CallbackConfig.parse({});

/** Only explicit department assignments grant staff access; notification recipients never grant rights. */
export function callbackDepartments(config: CallbackConfig, userId: string, roles: string[]): CallbackDepartment[] {
  if (roles.some((r) => r === 'Admin' || r === 'Super Admin')) return [...CALLBACK_DEPARTMENTS];
  return CALLBACK_DEPARTMENTS.filter((d) => config.department_members[d].includes(userId));
}

export function callbackAllowed(config: CallbackConfig, userId: string, roles: string[], department: string): boolean {
  return callbackDepartments(config, userId, roles).includes(department as CallbackDepartment);
}

/** Gespeicherte Regeln; leer oder unlesbar ⇒ Vorschlag, alles Automatische aus. */
export function parseConfig(raw: unknown): { config: CallbackConfig; confirmed: boolean } {
  const filled = !!raw && typeof raw === 'object' && Object.keys(raw as object).length > 0;
  const parsed = filled ? CallbackConfig.safeParse(raw) : null;
  return parsed?.success ? { config: parsed.data, confirmed: true } : { config: DEFAULT_CONFIG, confirmed: false };
}

const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** Abstand Berliner Ortszeit zu UTC in Millisekunden (Sommer-/Winterzeit eingerechnet). */
function berlinOffset(ms: number): number {
  const p = Object.fromEntries(berlin.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** Fälligkeit eines Rückrufs: Eingang plus Frist, gezählt nur innerhalb der Geschäftszeiten in Berlin. */
export function dueAt(createdIso: string, config: CallbackConfig): string {
  const created = Date.parse(createdIso);
  const start = minutes(config.business_start) * 60_000;
  const end = minutes(config.business_end) * 60_000;
  const DAY = 86_400_000;
  let remaining = config.deadline_hours * 3_600_000;
  let local = created + berlinOffset(created); // Berliner Uhrzeit, als UTC-Zahl geführt
  for (let guard = 0; guard < 400; guard++) {
    const dayStart = Math.floor(local / DAY) * DAY;
    const weekday = new Date(dayStart).getUTCDay() || 7;
    const ofDay = local - dayStart;
    if (!config.business_days.includes(weekday) || ofDay >= end) { local = dayStart + DAY + start; continue; }
    if (ofDay < start) { local = dayStart + start; continue; }
    if (remaining <= end - ofDay) { local += remaining; break; }
    remaining -= end - ofDay;
    local = dayStart + DAY + start;
  }
  const guess = local - berlinOffset(created);
  return new Date(local - berlinOffset(guess)).toISOString();
}

export function isOverdue(row: { status: string; created_at: string }, config: CallbackConfig, nowMs: number): boolean {
  return isOpen(row.status) && Date.parse(dueAt(row.created_at, config)) < nowMs;
}

/** Empfänger einer Abteilung – nur wer hinterlegt UND aktuell berechtigt ist. Nie ein geratener Ersatz. */
export function recipientsFor(list: string[], eligible: string[]): string[] {
  const allowed = new Set(eligible);
  return [...new Set(list)].filter((id) => allowed.has(id));
}

export type HistoryEntry = { at: string; by: string; by_name: string; action: 'status' | 'uebernommen' | 'notiz' | 'kunde'; from?: string | null; to?: string | null };
export type CallbackRow = { status: CallbackStatus; handled_by: string | null; handled_at: string | null; internal_note: string | null; history: unknown };
export type CallbackChange = { status?: CallbackStatus; internal_note?: string; take_over?: boolean };

export const MAX_HISTORY = 200;
export function withHistory(history: unknown, entries: HistoryEntry[]): HistoryEntry[] {
  return [...(Array.isArray(history) ? history as HistoryEntry[] : []), ...entries].slice(-MAX_HISTORY);
}

/**
 * Was eine Bearbeitung am Rückruf ändert. Jede Änderung hinterlässt einen Verlaufseintrag mit Person und Zeit;
 * der Notiztext selbst steht nicht im Verlauf. Ohne tatsächliche Änderung: null.
 */
export function applyChange(row: CallbackRow, change: CallbackChange, actor: { id: string; name: string }, nowIso: string): Record<string, unknown> | null {
  const entries: HistoryEntry[] = [];
  const patch: Record<string, unknown> = {};
  const stamp = { at: nowIso, by: actor.id, by_name: actor.name };
  let status = change.status ?? row.status;
  let handler = row.handled_by;

  if (change.take_over && handler !== actor.id) {
    entries.push({ ...stamp, action: 'uebernommen', from: handler, to: actor.id });
    handler = actor.id;
    if (!change.status && row.status === 'new') status = 'in_progress';
  }
  if (status !== row.status) {
    entries.push({ ...stamp, action: 'status', from: row.status, to: status });
    patch.status = status;
    patch.handled_at = isOpen(status) ? null : nowIso;
    if (!handler && status !== 'new') handler = actor.id;
  }
  if (handler !== row.handled_by) patch.handled_by = handler;
  if (change.internal_note !== undefined) {
    const note = change.internal_note.trim() || null;
    if (note !== (row.internal_note ?? null)) { patch.internal_note = note; entries.push({ ...stamp, action: 'notiz' }); }
  }
  if (!entries.length) return null;
  return { ...patch, history: withHistory(row.history, entries) };
}
