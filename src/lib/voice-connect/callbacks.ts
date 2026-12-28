/** Anzeige-Regeln der Rückrufzentrale. Fälligkeit und Überfälligkeit berechnet der Server; hier wird nur gefiltert, sortiert und beschriftet. */
export type CallbackStatus = 'new' | 'in_progress' | 'done' | 'dismissed';
export type CallbackHistory = { at: string; by: string; by_name: string; action: 'status' | 'uebernommen' | 'notiz' | 'kunde' | 'name_ergaenzt'; from?: string | null; to?: string | null };
export type Callback = {
  id: string; conversation_id: string; caller_name: string | null; phone_e164: string; concern: string | null;
  department: string; status: CallbackStatus; is_test: boolean; handled_by: string | null; handled_at: string | null;
  internal_note: string | null; customer_id: string | null; customer_name: string | null; handler_name: string | null;
  notified_at: string | null; escalated_at: string | null; history: CallbackHistory[] | null;
  created_at: string; updated_at: string; due_at: string; overdue: boolean;
};
export type CallbackConfig = {
  notify_enabled: boolean; recipients: Record<string, string[]>; department_members?: Record<string, string[]>; deadline_hours: number; business_start: string; business_end: string;
  business_days: number[]; escalation_enabled: boolean; escalation_recipients: string[]; escalation_since: string | null;
};
/** Anruf beim Sprachagenten ohne Rückrufwunsch. Rufnummer nur bei Anrufen ab dem 28.12.2026; ein Kundentreffer ist nur ein Vorschlag. */
export type PlainCall = { id: string; conversation_id: string; created_at: string; is_test: boolean; duration_seconds: number | null; known: boolean; phone_e164?: string | null; customer_id: string | null; customer_name: string | null };
export type CallbackOverview = {
  callbacks: Callback[]; calls?: PlainCall[]; config: CallbackConfig; config_confirmed: boolean; staff: { id: string; name: string }[];
  departments?: string[]; can_configure: boolean; can_delete?: boolean; me: string; loaded_at: string;
};

export const DEPARTMENTS: Record<string, string> = { sales: 'Sales', lieferungen: 'Lieferungen', technik: 'Technik', finance: 'Finance', allgemein: 'Allgemein' };
export const STATUS_LABEL: Record<CallbackStatus, string> = { new: 'Neu', in_progress: 'In Bearbeitung', done: 'Erledigt', dismissed: 'Verworfen' };
export const VIEWS = ['offen', 'neu', 'in_bearbeitung', 'erledigt', 'verworfen', 'alle'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<View, string> = { offen: 'Offen', neu: 'Neu', in_bearbeitung: 'In Bearbeitung', erledigt: 'Erledigt', verworfen: 'Verworfen', alle: 'Alle' };
const VIEW_STATUS: Record<View, CallbackStatus[]> = {
  offen: ['new', 'in_progress'], neu: ['new'], in_bearbeitung: ['in_progress'], erledigt: ['done'], verworfen: ['dismissed'], alle: ['new', 'in_progress', 'done', 'dismissed'],
};
export const isOpen = (c: Pick<Callback, 'status'>) => c.status === 'new' || c.status === 'in_progress';

export type Filter = { view: View; department: string; q: string; showTests: boolean };

/** Testeinträge sind ausgeblendet, solange sie niemand ausdrücklich einblendet. */
export function filterCallbacks(list: Callback[], f: Filter): Callback[] {
  const q = f.q.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  return list.filter((c) => {
    if (c.is_test && !f.showTests) return false;
    if (!VIEW_STATUS[f.view].includes(c.status)) return false;
    if (f.department !== 'alle' && c.department !== f.department) return false;
    if (!q) return true;
    const text = [c.caller_name, c.concern, c.internal_note, c.customer_name, c.handler_name].filter(Boolean).join(' ').toLowerCase();
    return text.includes(q) || (digits.length >= 3 && c.phone_e164.replace(/\D/g, '').includes(digits.replace(/^0/, '')));
  });
}

/** Anrufe ohne Rückrufwunsch: Testeinträge ausgeblendet, Suche über Kundenvorschlag und Rufnummer, neueste zuerst. */
export function filterCalls(list: PlainCall[], f: Pick<Filter, 'q' | 'showTests'>): PlainCall[] {
  const q = f.q.trim().toLowerCase();
  const digits = q.replace(/\D/g, '').replace(/^0/, '');
  return list.filter((c) => (f.showTests || !c.is_test) && (!q || (c.customer_name ?? '').toLowerCase().includes(q)
    || (digits.length >= 3 && (c.phone_e164 ?? '').replace(/\D/g, '').includes(digits))))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export type Priority = 'ueberfaellig' | 'bald' | 'normal' | null;
export const SOON_MS = 30 * 60_000;
/** Priorität ergibt sich aus der Frist: überfällig, in den nächsten 30 Minuten fällig oder in der Frist. Erledigtes hat keine. */
export function priorityOf(c: Callback, nowMs: number): Priority {
  if (!isOpen(c)) return null;
  const due = Date.parse(c.due_at);
  return due < nowMs ? 'ueberfaellig' : due - nowMs <= SOON_MS ? 'bald' : 'normal';
}

/** Offene zuerst nach Fälligkeit (Dringendstes oben), danach Abgeschlossenes mit dem neuesten zuerst. */
export function sortCallbacks(list: Callback[]): Callback[] {
  return [...list].sort((a, b) => {
    if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
    return isOpen(a) ? Date.parse(a.due_at) - Date.parse(b.due_at) : Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

const berlin = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const formatBerlin = (iso: string | null | undefined) => (iso ? berlin.format(new Date(iso)) : '—');

/** Link auf das Gespräch bei ElevenLabs; öffnet sich nur mit eigener ElevenLabs-Anmeldung. Testeinträge haben kein Gespräch. */
export function conversationUrl(c: Pick<Callback, 'conversation_id' | 'is_test'>): string | null {
  if (c.is_test || !/^[A-Za-z0-9_-]{4,120}$/.test(c.conversation_id)) return null;
  return `https://elevenlabs.io/app/agents/history/${c.conversation_id}`;
}

/** Abteilungen, für die bei eingeschalteter Benachrichtigung niemand hinterlegt ist. */
export function departmentsWithoutRecipients(config: CallbackConfig): string[] {
  return Object.keys(DEPARTMENTS).filter((d) => !(config.recipients?.[d]?.length));
}

export function historyText(h: CallbackHistory, staff: Map<string, string>): string {
  if (h.action === 'status') return `Status: ${STATUS_LABEL[h.from as CallbackStatus] ?? h.from} → ${STATUS_LABEL[h.to as CallbackStatus] ?? h.to}`;
  if (h.action === 'uebernommen') return h.from ? `Bearbeitung übernommen von ${staff.get(h.from) ?? 'anderer Person'}` : 'Bearbeitung übernommen';
  if (h.action === 'notiz') return 'Interne Notiz geändert';
  if (h.action === 'name_ergaenzt') return 'Name des Anrufers ergänzt';
  return h.to ? 'Kunde zugeordnet' : 'Kundenzuordnung gelöst';
}
