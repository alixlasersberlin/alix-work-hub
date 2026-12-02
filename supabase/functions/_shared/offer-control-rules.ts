// ALIX OFFER CONTROL V2.0 – reine Regeln (Auftrag vom 02.12.2026).
// Keine Datenbank- oder Netzwerkzugriffe: Fristen, Abschlusserkennung, Farben, Sortierung,
// Sammelberichte und Versandkennungen bleiben einzeln testbar und werden von Server und Oberfläche geteilt.

export type Settings = {
  reminderHours: [number, number, number];
  escalationHours: number;
  dailyReportHour: number; // Europe/Berlin
  treatInactiveAsClosed: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  reminderHours: [24, 48, 72],
  escalationHours: 72,
  dailyReportHour: 8,
  treatInactiveAsClosed: false, // Nutzerentscheid 02.12.2026: „inaktiv“ wird wieder überwacht
};

/** Simulierte Angebotsalter für den Testmodus (Abschnitt 27). */
export const SIMULATION_AGES = [23, 24, 47, 48, 71, 72, 96, 168] as const;
export const WEEK_HOURS = 168;
const HOUR = 3_600_000;

export type OfferLike = {
  id: string;
  status?: string | null;
  approval_status?: string | null;
  created_at: string;
  accepted_at?: string | null;
  declined_at?: string | null;
  signed_at?: string | null;
  outcome?: string | null; // offer_outcomes.outcome
};

const CLOSED_STATUSES = new Set([
  'signed', 'order', 'accepted', 'angenommen', 'contract', 'vertrag', 'declined', 'rejected', 'abgelehnt',
  'cancelled', 'canceled', 'storniert', 'expired', 'abgelaufen', 'closed', 'abgeschlossen', 'void',
]);
const CLOSED_OUTCOMES = new Set(['gewonnen', 'verloren', 'abgelehnt', 'storniert', 'abgelaufen', 'kein_interesse']);

export type ClosureReason =
  | 'not_released' | 'accepted' | 'declined' | 'status_closed' | 'outcome_closed' | 'inactive' | null;

/**
 * Warum ein Angebot nicht (mehr) überwacht wird; null = offen und überwacht.
 * Entwürfe ohne Freigabe sind ausgeschlossen. Ein Ansichtsfilter ist nie ein Abschluss –
 * es zählen nur gespeicherte Status, Zeitstempel und Ergebnisse.
 */
export function closureReason(o: OfferLike, s: Settings = DEFAULT_SETTINGS): ClosureReason {
  const status = (o.status ?? '').toLowerCase();
  if (o.accepted_at || o.signed_at) return 'accepted';
  if (o.declined_at) return 'declined';
  if (CLOSED_STATUSES.has(status)) return 'status_closed';
  const outcome = (o.outcome ?? '').toLowerCase();
  if (CLOSED_OUTCOMES.has(outcome)) return 'outcome_closed';
  if (outcome === 'inaktiv' && s.treatInactiveAsClosed) return 'inactive';
  if ((o.approval_status ?? '').toLowerCase() !== 'approved') return 'not_released';
  return null;
}
export const isMonitored = (o: OfferLike, s: Settings = DEFAULT_SETTINGS) => closureReason(o, s) === null;

/** Alter in echten Stunden ab dem ursprünglichen Erstellungszeitpunkt (Wochenenden/Feiertage zählen mit). */
export function ageHours(createdAt: string, now: Date): number {
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) throw new Error(`Ungültiger Erstellungszeitpunkt: ${createdAt}`);
  return Math.max(0, (now.getTime() - t) / HOUR);
}

/** Höchste fällige Erinnerungsstufe (0 = keine). */
export function dueReminderStage(age: number, s: Settings = DEFAULT_SETTINGS): 0 | 1 | 2 | 3 {
  if (age >= s.reminderHours[2]) return 3;
  if (age >= s.reminderHours[1]) return 2;
  if (age >= s.reminderHours[0]) return 1;
  return 0;
}
export const isEscalationDue = (age: number, s: Settings = DEFAULT_SETTINGS) => age >= s.escalationHours;

/** Nächster Erinnerungszeitpunkt oder null, wenn alle Stufen erreicht sind. */
export function nextReminderAt(createdAt: string, now: Date, s: Settings = DEFAULT_SETTINGS): string | null {
  const stage = dueReminderStage(ageHours(createdAt, now), s);
  if (stage >= 3) return null;
  const hours = s.reminderHours[stage as 0 | 1 | 2];
  return new Date(new Date(createdAt).getTime() + hours * HOUR).toISOString();
}

/**
 * Noch nicht versendete, aber fällige Stufen. Werden mehrere Stufen gleichzeitig fällig
 * (z. B. nach einer Unterbrechung), geht nur die höchste hinaus – keine Mailserie auf einmal.
 */
export function remindersToSend(age: number, alreadySent: number[], s: Settings = DEFAULT_SETTINGS): number[] {
  const due = dueReminderStage(age, s);
  if (due === 0 || alreadySent.includes(due)) return [];
  return [due];
}

// ---- Versandkennungen (Abschnitt 23) ----
export const reminderKey = (offerId: string, stage: 1 | 2 | 3 | number) => `offer:${offerId}:REMINDER_STAGE_${stage}`;
export const offerEscalatedKey = (offerId: string) => `offer:${offerId}:ESCALATED`;
export const escalationRunKey = (employeeId: string, runId: string) => `employee:${employeeId}:ESCALATION:${runId}`;
export const dailyReportKey = (employeeId: string, berlinDate: string) => `employee:${employeeId}:DAILY_REPORT:${berlinDate}`;
export const unassignedReportKey = (berlinDate: string) => `unassigned:DAILY_REPORT:${berlinDate}`;

// ---- Zeitzone Europe/Berlin ----
function berlinParts(now: Date) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const berlinDate = (now: Date) => berlinParts(now).date;
/** Täglicher Bericht ist ab der eingestellten Berliner Uhrzeit für das heutige Datum fällig. */
export const isDailyReportWindow = (now: Date, s: Settings = DEFAULT_SETTINGS) => berlinParts(now).hour >= s.dailyReportHour;

// ---- Farben und Kennzeichnung (Abschnitt 10) ----
export type Urgency = 'gruen' | 'gelb' | 'orange' | 'rot' | 'dunkelrot';
export const URGENCY_LABEL: Record<Urgency, string> = {
  gruen: 'Kundenkontakt dokumentiert',
  gelb: 'Kundenkontakt erforderlich',
  orange: '48 Stunden überschritten',
  rot: '72 Stunden überschritten',
  dunkelrot: '7 Tage überschritten',
};
export function urgency(age: number, hasContact: boolean): Urgency {
  if (age >= WEEK_HOURS) return 'dunkelrot';
  if (age >= 72) return 'rot';
  if (age >= 48) return 'orange';
  return hasContact ? 'gruen' : 'gelb';
}
export const NOTIFICATION_PRIORITY: Record<'1' | '2' | '3' | 'escalation', string> = {
  '1': 'normal', '2': 'wichtig', '3': 'dringend', escalation: 'kritisch',
};

// ---- Sammelbericht je Mitarbeiter (Abschnitte 8–10) ----
export type ReportOffer = {
  id: string;
  offerNumber: string;
  customerName: string;
  device: string;
  value: number;
  currency: string;
  createdAt: string;
  lastContactAt: string | null;
  callbackAt: string | null;
  status: string;
};
export type ReportRow = ReportOffer & {
  ageHours: number; urgency: Urgency; noContact: boolean; callbackOverdue: boolean; label: string;
};

/** Älteste zuerst, bei gleichem Alter (auf volle Stunden) höchster Wert zuerst. */
export function sortReportRows(rows: ReportRow[]): ReportRow[] {
  return [...rows].sort((a, b) => {
    const ha = Math.floor(a.ageHours), hb = Math.floor(b.ageHours);
    if (hb !== ha) return hb - ha;
    if (b.value !== a.value) return b.value - a.value;
    return a.offerNumber.localeCompare(b.offerNumber);
  });
}

export function toReportRow(o: ReportOffer, now: Date): ReportRow {
  const age = ageHours(o.createdAt, now);
  const noContact = !o.lastContactAt;
  const callbackOverdue = !!o.callbackAt && new Date(o.callbackAt).getTime() < now.getTime();
  const u = urgency(age, !noContact);
  const flags = [URGENCY_LABEL[u], noContact ? 'Kein Kundenkontakt dokumentiert' : null, callbackOverdue ? 'Rückruf überfällig' : null]
    .filter(Boolean).join(' · ');
  return { ...o, ageHours: age, urgency: u, noContact, callbackOverdue, label: flags };
}

/** Summen je Währung – unterschiedliche Währungen werden nie addiert. */
export function totalsByCurrency(items: { value: number; currency: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) {
    const c = (i.currency || 'EUR').toUpperCase();
    out[c] = Math.round(((out[c] ?? 0) + (Number(i.value) || 0)) * 100) / 100;
  }
  return out;
}
export function formatTotals(t: Record<string, number>): string {
  const keys = Object.keys(t).sort();
  if (!keys.length) return '0,00 €';
  return keys.map((c) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: c }).format(t[c])).join(' + ');
}

export type EmployeeSummary = {
  openCount: number; openTotals: Record<string, number>;
  escalatedCount: number; escalatedTotals: Record<string, number>;
  withoutContact: number; withContact: number;
  oldest: ReportRow | null; averageAgeHours: number;
};

/** Kennzahlen eines Sammelberichts aus allen offenen Angeboten des Mitarbeiters. */
export function employeeSummary(open: ReportOffer[], now: Date, s: Settings = DEFAULT_SETTINGS): { summary: EmployeeSummary; escalated: ReportRow[] } {
  const rows = open.map((o) => toReportRow(o, now));
  const escalated = sortReportRows(rows.filter((r) => isEscalationDue(r.ageHours, s)));
  const avg = rows.length ? rows.reduce((a, r) => a + r.ageHours, 0) / rows.length : 0;
  return {
    escalated,
    summary: {
      openCount: rows.length,
      openTotals: totalsByCurrency(rows),
      escalatedCount: escalated.length,
      escalatedTotals: totalsByCurrency(escalated),
      withoutContact: escalated.filter((r) => r.noContact).length,
      withContact: escalated.filter((r) => !r.noContact).length,
      oldest: sortReportRows(rows)[0] ?? null,
      averageAgeHours: Math.round(avg * 10) / 10,
    },
  };
}

/** Gruppierung strikt nach Mitarbeiter-ID; ohne Zuordnung landet das Angebot unter null. */
export function groupByEmployee<T extends { employeeId: string | null }>(items: T[]): Map<string | null, T[]> {
  const m = new Map<string | null, T[]>();
  for (const i of items) m.set(i.employeeId, [...(m.get(i.employeeId) ?? []), i]);
  return m;
}

// ---- Abschlussquoten (Abschnitt 17) ----
export function closingRates(c: { created: number; accepted: number; declined: number }) {
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  return { overall: pct(c.accepted, c.created), decided: pct(c.accepted, c.accepted + c.declined) };
}

// ---- Zuständigkeit (Abschnitt 19) ----
export function normalizeAdvisorName(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(herr|frau|hr|fr|dr)\.?\s+/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export type Employee = { id: string; isActive: boolean };
export type Responsibility =
  | { employeeId: string; problem: null }
  | { employeeId: string | null; problem: 'missing' | 'unmapped' | 'inactive' };

/**
 * Verantwortlicher Mitarbeiter: ausdrückliche Neuzuordnung vor Beratername (über die vom
 * Super Admin gepflegte Namenszuordnung). Ohne eindeutige aktive Person meldet das System den Fall.
 */
export function resolveResponsible(
  input: { reassignedTo?: string | null; advisorName?: string | null },
  aliasToEmployee: Map<string, string>,
  employees: Map<string, Employee>,
): Responsibility {
  const id = input.reassignedTo || (normalizeAdvisorName(input.advisorName)
    ? aliasToEmployee.get(normalizeAdvisorName(input.advisorName)) ?? null
    : null);
  if (!id) return { employeeId: null, problem: normalizeAdvisorName(input.advisorName) ? 'unmapped' : 'missing' };
  const e = employees.get(id);
  if (!e || !e.isActive) return { employeeId: id, problem: 'inactive' };
  return { employeeId: id, problem: null };
}

// ---- Prüfung unmittelbar vor dem Versand (Abschnitt 23) ----
export type SendGate = {
  serviceActive: boolean; emergencyStop: boolean; productionReleased: boolean; testMode: boolean;
};
export type SendDecision = { send: boolean; previewOnly: boolean; reason: string | null };

export function reminderSendDecision(input: {
  offer: OfferLike; stage: number; alreadySent: number[]; recipientActive: boolean;
  stillResponsible: boolean; gate: SendGate; now: Date; settings?: Settings;
}): SendDecision {
  const s = input.settings ?? DEFAULT_SETTINGS;
  const no = (reason: string): SendDecision => ({ send: false, previewOnly: false, reason });
  if (input.gate.emergencyStop) return no('emergency_stop');
  if (!input.gate.serviceActive) return no('service_inactive');
  if (!isMonitored(input.offer, s)) return no('offer_closed');
  if (input.alreadySent.includes(input.stage)) return no('already_sent');
  if (dueReminderStage(ageHours(input.offer.created_at, input.now), s) < input.stage) return no('not_due');
  if (!input.stillResponsible) return no('responsibility_changed');
  if (!input.recipientActive) return no('recipient_inactive');
  if (input.gate.testMode || !input.gate.productionReleased) return { send: false, previewOnly: true, reason: 'test_mode' };
  return { send: true, previewOnly: false, reason: null };
}

// ---- Bestandsanalyse (Abschnitt 26) ----
export function inventoryAnalysis(offers: { createdAt: string; value: number; currency: string; employeeId: string | null }[], now: Date, s: Settings = DEFAULT_SETTINGS) {
  const ages = offers.map((o) => ({ ...o, age: ageHours(o.createdAt, now) }));
  const over = (h: number) => ages.filter((a) => a.age >= h);
  const escalated = over(s.escalationHours);
  return {
    open: ages.length,
    over24: over(24).length, over48: over(48).length, over72: over(72).length, over7d: over(WEEK_HOURS).length,
    employees: new Set(ages.map((a) => a.employeeId ?? '∅')).size,
    unassigned: ages.filter((a) => !a.employeeId).length,
    totals: totalsByCurrency(ages),
    expectedReminders: ages.filter((a) => dueReminderStage(a.age, s) > 0).length,
    expectedReports: new Set(escalated.map((a) => a.employeeId ?? '∅')).size,
  };
}
