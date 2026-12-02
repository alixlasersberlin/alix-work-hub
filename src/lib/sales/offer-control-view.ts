// ALIX OFFER CONTROL – reine Ansichtslogik (Kacheln, Filter, Mitarbeiterstatistik). Ohne Datenbankzugriff, damit testbar.
import {
  ageHours, berlinDate, closingRates, DEFAULT_SETTINGS, dueReminderStage, isEscalationDue, normalizeAdvisorName, totalsByCurrency,
  urgency, URGENCY_LABEL, WEEK_HOURS, type Settings, type Urgency,
} from './offer-control';

export const CONTACT_TYPES: { value: string; label: string }[] = [
  { value: 'angerufen', label: 'Kunde angerufen' },
  { value: 'erreicht', label: 'Kunde erreicht' },
  { value: 'nicht_erreicht', label: 'Kunde nicht erreicht' },
  { value: 'email', label: 'E-Mail versendet' },
  { value: 'whatsapp', label: 'WhatsApp-Nachricht versendet' },
  { value: 'persoenlich', label: 'Persönliches Beratungsgespräch' },
  { value: 'online', label: 'Online-Beratung durchgeführt' },
  { value: 'rueckruf_vereinbart', label: 'Rückruf vereinbart' },
  { value: 'bedenkzeit', label: 'Kunde benötigt Bedenkzeit' },
  { value: 'finanzierung', label: 'Finanzierung wird geprüft' },
  { value: 'rueckfragen', label: 'Kunde hat Rückfragen' },
  { value: 'ueberarbeitung', label: 'Angebot wird überarbeitet' },
  { value: 'angenommen', label: 'Angebot angenommen' },
  { value: 'abgelehnt', label: 'Angebot abgelehnt' },
  { value: 'kein_interesse', label: 'Kein Kaufinteresse' },
];
export const contactLabel = (v: string) => CONTACT_TYPES.find((c) => c.value === v)?.label ?? v;

export type StateRecord = {
  offer_id: string; offer_number: string | null; offer_created_at: string; advisor_name: string | null;
  employee_id: string | null; reassigned_to: string | null; responsibility_problem: string | null;
  monitoring_active: boolean; is_legacy: boolean; legacy_released_at: string | null; current_stage: number;
  escalated_at: string | null; first_contact_at: string | null; last_contact_at: string | null; contact_count: number;
  callback_at: string | null; offer_value: number; currency: string; closed_at: string | null; closure_reason: string | null;
  offer?: { customer_name: string | null; customer_email: string | null; status: string | null; device: string | null; phone: string | null } | null;
};

export type ViewRow = StateRecord & {
  age: number; stage: number; escalationDue: boolean; urgency: Urgency; urgencyLabel: string;
  responsibleId: string | null; callbackOverdue: boolean; contactDue: boolean; customerName: string; device: string;
};

export function toViewRow(st: StateRecord, now: Date, s: Settings = DEFAULT_SETTINGS): ViewRow {
  const age = ageHours(st.offer_created_at, now);
  const stage = dueReminderStage(age, s);
  const hasContact = !!st.last_contact_at;
  const callbackOverdue = !!st.callback_at && new Date(st.callback_at).getTime() < now.getTime();
  const callbackToday = !!st.callback_at && berlinDate(new Date(st.callback_at)) === berlinDate(now);
  const stageStart = stage > 0 ? new Date(st.offer_created_at).getTime() + s.reminderHours[(stage - 1) as 0 | 1 | 2] * 3_600_000 : null;
  const contactSinceStage = !!st.last_contact_at && stageStart !== null && new Date(st.last_contact_at).getTime() >= stageStart;
  const u = urgency(age, hasContact);
  return {
    ...st, age, stage, escalationDue: isEscalationDue(age, s), urgency: u, urgencyLabel: URGENCY_LABEL[u],
    responsibleId: st.reassigned_to ?? st.employee_id, callbackOverdue,
    contactDue: callbackOverdue || callbackToday || (stage > 0 && !contactSinceStage),
    customerName: st.offer?.customer_name || '–', device: st.offer?.device || '',
  };
}

export type RowFilter = {
  tile?: string | null; search?: string; employee?: string | null; stage?: string | null; contact?: string | null;
  minAge?: number | null; maxAge?: number | null; minValue?: number | null; maxValue?: number | null; from?: string | null; to?: string | null;
};

export const TILE_FILTERS: Record<string, (r: ViewRow) => boolean> = {
  open: () => true,
  over24: (r) => r.age >= 24,
  over48: (r) => r.age >= 48,
  over72: (r) => r.age >= 72,
  over7d: (r) => r.age >= WEEK_HOURS,
  escalated: (r) => r.escalationDue,
  noContact: (r) => !r.last_contact_at,
  callbackOverdue: (r) => r.callbackOverdue,
  dueToday: (r) => r.contactDue,
  unassigned: (r) => !!r.responsibility_problem,
};

export function filterRows(rows: ViewRow[], f: RowFilter): ViewRow[] {
  const q = (f.search ?? '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.tile && TILE_FILTERS[f.tile] && !TILE_FILTERS[f.tile](r)) return false;
    if (f.employee && r.responsibleId !== f.employee) return false;
    if (f.stage && String(r.stage) !== f.stage) return false;
    if (f.contact === 'with' && !r.last_contact_at) return false;
    if (f.contact === 'without' && r.last_contact_at) return false;
    if (f.minAge != null && r.age < f.minAge) return false;
    if (f.maxAge != null && r.age > f.maxAge) return false;
    if (f.minValue != null && Number(r.offer_value) < f.minValue) return false;
    if (f.maxValue != null && Number(r.offer_value) > f.maxValue) return false;
    if (f.from && r.offer_created_at.slice(0, 10) < f.from) return false;
    if (f.to && r.offer_created_at.slice(0, 10) > f.to) return false;
    if (q && ![r.offer_number, r.customerName, r.device, r.advisor_name].some((v) => (v ?? '').toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => b.age - a.age || Number(b.offer_value) - Number(a.offer_value));
}

export function kpis(rows: ViewRow[]) {
  const count = (k: string) => rows.filter(TILE_FILTERS[k]).length;
  return {
    open: rows.length, openTotals: totalsByCurrency(rows.map((r) => ({ value: Number(r.offer_value), currency: r.currency }))),
    over24: count('over24'), over48: count('over48'), over72: count('over72'), over7d: count('over7d'),
    escalated: count('escalated'),
    escalatedTotals: totalsByCurrency(rows.filter(TILE_FILTERS.escalated).map((r) => ({ value: Number(r.offer_value), currency: r.currency }))),
    noContact: count('noContact'), callbackOverdue: count('callbackOverdue'), dueToday: count('dueToday'), unassigned: count('unassigned'),
  };
}

// ---- Mitarbeiterstatistik (Abschnitt 17) ----
export type PeriodOffer = {
  id: string; created_at: string; status: string | null; approval_status: string | null; accepted_at: string | null; signed_at: string | null;
  declined_at: string | null; outcome: string | null; total_gross: number | null; advisor: string | null; currency?: string | null;
};
export const isAccepted = (o: PeriodOffer) => !!(o.accepted_at || o.signed_at) || ['signed', 'order', 'accepted'].includes((o.status ?? '').toLowerCase()) || o.outcome === 'gewonnen';
export const isDeclined = (o: PeriodOffer) => !isAccepted(o) && (!!o.declined_at || ['declined', 'rejected', 'abgelehnt', 'storniert', 'cancelled'].includes((o.status ?? '').toLowerCase()) || o.outcome === 'verloren');

export type EmployeeStat = {
  employeeId: string; created: number; accepted: number; declined: number; open: number; escalated: number;
  openTotals: Record<string, number>; acceptedTotals: Record<string, number>; escalatedTotals: Record<string, number>;
  contacts: number; notContacted: number; avgFirstContactHours: number | null; avgCloseHours: number | null; lastContactAt: string | null;
  rateOverall: number | null; rateDecided: number | null;
};

export function employeeStats(
  periodOffers: PeriodOffer[], openRows: ViewRow[], aliasToEmployee: Map<string, string>, reassigned: Map<string, string> = new Map(),
): EmployeeStat[] {
  const empOf = (o: PeriodOffer) => reassigned.get(o.id) ?? aliasToEmployee.get(normalizeAdvisorName(o.advisor)) ?? null;
  const map = new Map<string, EmployeeStat>();
  const get = (id: string) => {
    if (!map.has(id)) map.set(id, { employeeId: id, created: 0, accepted: 0, declined: 0, open: 0, escalated: 0, openTotals: {}, acceptedTotals: {}, escalatedTotals: {},
      contacts: 0, notContacted: 0, avgFirstContactHours: null, avgCloseHours: null, lastContactAt: null, rateOverall: null, rateDecided: null });
    return map.get(id)!;
  };
  const closeHours = new Map<string, number[]>();
  const accVals = new Map<string, { value: number; currency: string }[]>();
  for (const o of periodOffers) {
    if ((o.approval_status ?? '') !== 'approved') continue;
    const id = empOf(o); if (!id) continue;
    const s = get(id); s.created++;
    if (isAccepted(o)) {
      s.accepted++;
      accVals.set(id, [...(accVals.get(id) ?? []), { value: Number(o.total_gross) || 0, currency: o.currency || 'EUR' }]);
      const end = o.signed_at || o.accepted_at;
      if (end) closeHours.set(id, [...(closeHours.get(id) ?? []), (new Date(end).getTime() - new Date(o.created_at).getTime()) / 3_600_000]);
    } else if (isDeclined(o)) s.declined++;
  }
  const firstContact = new Map<string, number[]>();
  for (const r of openRows) {
    if (!r.responsibleId) continue;
    const s = get(r.responsibleId);
    s.open++; s.contacts += r.contact_count;
    if (!r.last_contact_at) s.notContacted++;
    if (r.escalationDue) s.escalated++;
    if (r.first_contact_at) firstContact.set(r.responsibleId, [...(firstContact.get(r.responsibleId) ?? []), (new Date(r.first_contact_at).getTime() - new Date(r.offer_created_at).getTime()) / 3_600_000]);
    if (r.last_contact_at && (!s.lastContactAt || r.last_contact_at > s.lastContactAt)) s.lastContactAt = r.last_contact_at;
  }
  const avg = (a?: number[]) => (a && a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  for (const s of map.values()) {
    const mine = openRows.filter((r) => r.responsibleId === s.employeeId);
    s.openTotals = totalsByCurrency(mine.map((r) => ({ value: Number(r.offer_value), currency: r.currency })));
    s.escalatedTotals = totalsByCurrency(mine.filter((r) => r.escalationDue).map((r) => ({ value: Number(r.offer_value), currency: r.currency })));
    s.acceptedTotals = totalsByCurrency(accVals.get(s.employeeId) ?? []);
    s.avgCloseHours = avg(closeHours.get(s.employeeId));
    s.avgFirstContactHours = avg(firstContact.get(s.employeeId));
    const rates = closingRates({ created: s.created, accepted: s.accepted, declined: s.declined });
    s.rateOverall = rates.overall; s.rateDecided = rates.decided;
  }
  return [...map.values()].sort((a, b) => b.escalated - a.escalated || b.open - a.open);
}
