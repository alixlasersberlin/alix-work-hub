// ALIX Last Offer Management – reine Ansichtslogik (Zeilen, Filter, Auswahl, Kennzahlen, Exportzeilen). Ohne Datenbankzugriff.
import {
  ageDays, CHANNELS, CHANNEL_LABEL, deNumber, fmtDate, MESSAGE_META, STATUS_META,
  type Channel, type DisplayStatus, type MessageStatus,
} from './rules';

export interface OriginalRow {
  id: string; number: string; date: string | null; customer: string; email: string | null; customerId: string | null;
  net: number; tax: number; gross: number; advisor: string | null; device: string | null; country?: string | null;
}
export interface LoOffer {
  id: string; lo_number: string; is_test: boolean; original_offer_id: string; original_offer_number: string; customer_id: string | null;
  customer_name: string | null; customer_email: string | null; customer_phone: string | null; country: string | null; device: string | null; advisor: string | null;
  batch_id: string; currency: string; old_net: number; old_tax: number; old_gross: number; existing_discount_gross: number; extra_discount_net: number;
  new_net: number; new_tax: number; new_gross: number; savings_gross: number; lines: any[]; reason: string; valid_until: string;
  responsible_user_id: string; created_by: string; created_at: string; status: DisplayStatus; first_accepted_at: string | null; opened_at: string | null;
  replied_at: string | null; reply_channel: string | null; followup_state: 'none' | 'scheduled' | 'due' | 'done' | 'cancelled'; followup_due_at: string | null;
  followup_note: string | null; expired_at: string | null; closed_at: string | null; outcome: string | null; close_reason: string | null;
  revenue_gross: number | null; link_revoked_at: string | null; link_expires_at: string; pdf_path: string | null; contract_offer_number?: string | null;
}
export interface LoMessage {
  id: string; lo_offer_id: string; channel: Channel; recipient: string; subject: string | null; body: string; status: MessageStatus; block_reason: string | null;
  provider: string | null; provider_message_id: string | null; attempt: number; reserved_at: string | null; accepted_at: string | null; delivered_at: string | null;
  opened_at: string | null; read_at: string | null; failed_at: string | null; replied_at: string | null; error: string | null; created_at: string;
}
export interface OverviewRow {
  original: OriginalRow; age: number; lo: LoOffer | null; history: LoOffer[];
  channels: Partial<Record<Channel, LoMessage>>; status: DisplayStatus;
}

const ACTIVE: MessageStatus[] = ['accepted', 'delivered', 'opened', 'read'];
/** Je Kanal die maßgebliche Nachricht: laufend/angenommen vor Fehler vor Sperre, sonst die neueste. */
export function channelMessages(messages: LoMessage[]): Partial<Record<Channel, LoMessage>> {
  const out: Partial<Record<Channel, LoMessage>> = {};
  const rank = (m: LoMessage) => (ACTIVE.includes(m.status) ? 4 : m.status === 'unknown' || m.status === 'reserved' ? 3 : m.status === 'failed' ? 2 : 1);
  for (const m of [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const cur = out[m.channel];
    if (!cur || rank(m) >= rank(cur)) out[m.channel] = m;
  }
  return out;
}

export function buildRows(originals: OriginalRow[], los: LoOffer[], messages: LoMessage[], today: Date = new Date()): OverviewRow[] {
  const byOriginal = new Map<string, LoOffer[]>();
  for (const l of los) byOriginal.set(l.original_offer_id, [...(byOriginal.get(l.original_offer_id) ?? []), l]);
  const byLo = new Map<string, LoMessage[]>();
  for (const m of messages) byLo.set(m.lo_offer_id, [...(byLo.get(m.lo_offer_id) ?? []), m]);
  return originals.map((original) => {
    const history = (byOriginal.get(original.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const lo = history.find((l) => !l.closed_at) ?? history[0] ?? null;
    return { original, age: ageDays(original.date, today), lo, history, channels: lo ? channelMessages(byLo.get(lo.id) ?? []) : {}, status: lo ? lo.status : 'open' };
  });
}

export interface Filters {
  minAge: number; status: 'alle' | DisplayStatus; awaitingReply: boolean; followupDue: boolean; sendError: boolean; search: string;
}
export const NO_FILTERS: Filters = { minAge: 0, status: 'alle', awaitingReply: false, followupDue: false, sendError: false, search: '' };

export const awaitingReply = (r: OverviewRow) => Boolean(r.lo && r.lo.first_accepted_at && !r.lo.replied_at && !r.lo.closed_at && !r.lo.outcome);
export const hasSendError = (r: OverviewRow) => Object.values(r.channels).some((m) => m && (m.status === 'failed' || m.status === 'unknown'));

export function filterRows(rows: OverviewRow[], f: Filters): OverviewRow[] {
  const q = f.search.trim().toLowerCase();
  return rows.filter((r) => {
    if (r.age < f.minAge) return false;
    if (f.status !== 'alle' && r.status !== f.status) return false;
    if (f.awaitingReply && !awaitingReply(r)) return false;
    if (f.followupDue && r.lo?.followup_state !== 'due') return false;
    if (f.sendError && !hasSendError(r)) return false;
    if (q && ![r.original.number, r.original.customer, r.original.email, r.original.device, r.original.advisor, r.lo?.lo_number].some((v) => String(v ?? '').toLowerCase().includes(q))) return false;
    return true;
  });
}

/** Angebotsdatum sortieren, fehlende/ungültige Daten in beiden Richtungen zuletzt. */
export function sortByOriginalDate(rows: OverviewRow[], direction: 'asc' | 'desc'): OverviewRow[] {
  return [...rows].sort((a, b) => {
    const at = a.original.date ? Date.parse(a.original.date) : NaN;
    const bt = b.original.date ? Date.parse(b.original.date) : NaN;
    if (!Number.isFinite(at)) return Number.isFinite(bt) ? 1 : 0;
    if (!Number.isFinite(bt)) return -1;
    return direction === 'asc' ? at - bt : bt - at;
  });
}

export function pageOf<T>(rows: T[], page: number, size: number): T[] {
  return rows.slice((page - 1) * size, page * size);
}
/** Nur bestätigte Kunden-IDs verbinden; gleichnamige Kunden bleiben getrennt. */
export const customerGroupKey = (r: OverviewRow) => r.original.customerId ? `customer:${r.original.customerId}` : `offer:${r.original.id}`;

function latestFirst(a: OverviewRow, b: OverviewRow): number {
  const at = Date.parse(a.original.date ?? '');
  const bt = Date.parse(b.original.date ?? '');
  if (!Number.isFinite(at)) return Number.isFinite(bt) ? 1 : 0;
  if (!Number.isFinite(bt)) return -1;
  return bt - at || b.original.number.localeCompare(a.original.number, 'de', { numeric: true }) || b.original.id.localeCompare(a.original.id);
}

/** Empfehlung vor Filtern bestimmen: ein ausgeblendetes neueres Angebot wird nicht durch ein älteres ersetzt. */
export function recommendedOffers(rows: OverviewRow[]): Map<string, OverviewRow> {
  const out = new Map<string, OverviewRow>();
  for (const r of [...rows].sort(latestFirst)) {
    const key = customerGroupKey(r);
    if (!out.has(key) && Number.isFinite(Date.parse(r.original.date ?? ''))) out.set(key, r);
  }
  return out;
}

/** Kundengruppen nach ihrem neuesten Datum, innerhalb immer das neueste Angebot zuerst. */
export function sortByCustomer(rows: OverviewRow[], direction: 'asc' | 'desc'): OverviewRow[] {
  const groups = new Map<string, OverviewRow[]>();
  for (const r of rows) {
    const key = customerGroupKey(r);
    const group = groups.get(key) ?? [];
    group.push(r);
    groups.set(key, group);
  }
  const ordered = [...groups.values()].map((group) => [...group].sort(latestFirst));
  const heads = sortByOriginalDate(ordered.map((group) => group[0]), direction);
  const byHead = new Map(ordered.map((group) => [group[0].original.id, group]));
  return heads.flatMap((head) => byHead.get(head.original.id)!);
}
export function toggleAll(selected: ReadonlySet<string>, ids: string[]): Set<string> {
  const next = new Set(selected);
  const all = ids.length > 0 && ids.every((id) => next.has(id));
  ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
  return next;
}
/** Auswahl bleibt auf die aktuell gefilterte Liste begrenzt, damit ausgeblendete Angebote nie mitversendet werden. */
export function selectedIn(rows: OverviewRow[], selected: ReadonlySet<string>): OverviewRow[] {
  return rows.filter((r) => selected.has(r.original.id));
}
/** Ein neues Sonderangebot ist nur möglich, wenn keines mehr läuft. */
export const canCreate = (r: OverviewRow) => !r.lo || Boolean(r.lo.closed_at);

// ---------- Kennzahlen ----------
export interface StatFilters { from?: string; to?: string; device?: string; country?: string; advisor?: string; channel?: Channel | 'alle' }
export interface Stats {
  reactivated: number; reactivatedVolume: number; savings: number;
  sent: number; delivered: number; opened: number; read: number; replied: number; failed: number;
  followupsOpen: number; followupsDue: number; followupsDone: number;
  accepted: number; revenue: number;
  deliveredRate: number | null; openedRate: number | null; readRate: number | null; replyRate: number | null; successRate: number | null;
}
const rate = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Jedes Sonderangebot zählt je Kennzahl höchstens einmal, auch bei mehreren Kanälen oder Versuchen. */
export function stats(los: LoOffer[], messages: LoMessage[], f: StatFilters = {}): Stats {
  const byLo = new Map<string, LoMessage[]>();
  for (const m of messages) if (!f.channel || f.channel === 'alle' || m.channel === f.channel) byLo.set(m.lo_offer_id, [...(byLo.get(m.lo_offer_id) ?? []), m]);
  const sel = los.filter((l) => {
    const day = l.created_at.slice(0, 10);
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (f.device && l.device !== f.device) return false;
    if (f.country && l.country !== f.country) return false;
    if (f.advisor && l.advisor !== f.advisor) return false;
    if (f.channel && f.channel !== 'alle' && !byLo.has(l.id)) return false;
    return true;
  });
  const s: Stats = { reactivated: sel.length, reactivatedVolume: 0, savings: 0, sent: 0, delivered: 0, opened: 0, read: 0, replied: 0, failed: 0, followupsOpen: 0, followupsDue: 0, followupsDone: 0, accepted: 0, revenue: 0, deliveredRate: null, openedRate: null, readRate: null, replyRate: null, successRate: null };
  for (const l of sel) {
    const ms = byLo.get(l.id) ?? [];
    s.reactivatedVolume += Number(l.new_gross); s.savings += Number(l.savings_gross);
    const sent = ms.some((m) => m.accepted_at);
    if (sent) s.sent++;
    if (ms.some((m) => m.delivered_at)) s.delivered++;
    if (ms.some((m) => m.opened_at)) s.opened++;
    if (ms.some((m) => m.read_at)) s.read++;
    if (ms.some((m) => m.status === 'failed' || m.status === 'unknown')) s.failed++;
    if (l.replied_at && sent) s.replied++;
    if (l.followup_state === 'scheduled') s.followupsOpen++;
    if (l.followup_state === 'due') s.followupsDue++;
    if (l.followup_state === 'done') s.followupsDone++;
    if (l.outcome === 'accepted' || l.outcome === 'order') { s.accepted++; s.revenue += Number(l.revenue_gross ?? 0); }
  }
  s.deliveredRate = rate(s.delivered, s.sent); s.openedRate = rate(s.opened, s.sent); s.readRate = rate(s.read, s.sent);
  s.replyRate = rate(s.replied, s.sent); s.successRate = rate(s.accepted, s.sent);
  return s;
}

// ---------- Exportzeilen ----------
const ts = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) : '');
export const REACTIVATION_HEADERS = ['Sonderangebot', 'Originalangebot', 'Kunde', 'Gerät', 'Alter (Tage)', 'Bisher netto', 'Bisher brutto', 'Zusatzrabatt netto', 'Neu netto', 'Steuer', 'Neu brutto', 'Ersparnis brutto', 'Währung', 'Gültig bis', 'Status', 'E-Mail', 'WhatsApp', 'SMS', 'Erster Versand', 'Antwort', 'Wiedervorlage fällig', 'Wiedervorlage', 'Ergebnis', 'Umsatz brutto', 'Grund'];
export function reactivationRows(rows: OverviewRow[]): unknown[][] {
  return rows.filter((r) => r.lo).map((r) => {
    const l = r.lo!;
    const ch = (c: Channel) => (r.channels[c] ? MESSAGE_META[r.channels[c]!.status].label : '–');
    return [l.lo_number, l.original_offer_number, l.customer_name, l.device, r.age, deNumber(l.old_net), deNumber(l.old_gross), deNumber(l.extra_discount_net), deNumber(l.new_net), deNumber(l.new_tax), deNumber(l.new_gross), deNumber(l.savings_gross), l.currency, fmtDate(l.valid_until), STATUS_META[l.status].label, ch('email'), ch('whatsapp'), ch('sms'), ts(l.first_accepted_at), ts(l.replied_at), ts(l.followup_due_at), FOLLOWUP_LABEL[l.followup_state], l.outcome ?? '', l.revenue_gross == null ? '' : deNumber(l.revenue_gross), l.reason];
  });
}
export const FOLLOWUP_LABEL: Record<LoOffer['followup_state'], string> = { none: '–', scheduled: 'geplant', due: 'fällig', done: 'erledigt', cancelled: 'beendet' };
export const MESSAGE_HEADERS = ['Sonderangebot', 'Kunde', 'Kanal', 'Empfänger', 'Status', 'Nachrichten-ID', 'Versuch', 'Vorbereitet', 'Vom Anbieter angenommen', 'Zugestellt', 'Öffnung registriert', 'Gelesen', 'Fehler am', 'Antwort', 'Fehler / Sperrgrund'];
export function messageRows(los: LoOffer[], messages: LoMessage[]): unknown[][] {
  const lo = new Map(los.map((l) => [l.id, l]));
  return messages.filter((m) => lo.has(m.lo_offer_id)).map((m) => {
    const l = lo.get(m.lo_offer_id)!;
    return [l.lo_number, l.customer_name, CHANNEL_LABEL[m.channel], m.recipient, MESSAGE_META[m.status].label, m.provider_message_id ?? '', m.attempt, ts(m.reserved_at), ts(m.accepted_at), ts(m.delivered_at), ts(m.opened_at), ts(m.read_at), ts(m.failed_at), ts(m.replied_at), m.error ?? m.block_reason ?? ''];
  });
}
export const FOLLOWUP_HEADERS = ['Sonderangebot', 'Originalangebot', 'Kunde', 'Neu brutto', 'Erster Versand', 'Fällig am', 'Stand', 'Notiz'];
export function followupRows(los: LoOffer[]): unknown[][] {
  return los.filter((l) => l.followup_state !== 'none').map((l) => [l.lo_number, l.original_offer_number, l.customer_name, deNumber(l.new_gross), ts(l.first_accepted_at), ts(l.followup_due_at), FOLLOWUP_LABEL[l.followup_state], l.followup_note ?? '']);
}
export function statRows(s: Stats): unknown[][] {
  const pct = (v: number | null) => (v == null ? '–' : `${String(v).replace('.', ',')} %`);
  return [
    ['Reaktivierte Angebote', s.reactivated], ['Volumen Sonderpreise brutto', deNumber(s.reactivatedVolume)], ['Gewährte Ersparnis brutto', deNumber(s.savings)],
    ['Versendet (vom Anbieter angenommen)', s.sent], ['Zugestellt', `${s.delivered} (${pct(s.deliveredRate)})`], ['Öffnung registriert', `${s.opened} (${pct(s.openedRate)})`],
    ['Gelesen', `${s.read} (${pct(s.readRate)})`], ['Antworten', `${s.replied} (${pct(s.replyRate)})`], ['Mit Versandfehler', s.failed],
    ['Wiedervorlagen geplant', s.followupsOpen], ['Wiedervorlagen fällig', s.followupsDue], ['Wiedervorlagen erledigt', s.followupsDone],
    ['Annahmen', `${s.accepted} (${pct(s.successRate)})`], ['Tatsächlich erzielter Umsatz brutto', deNumber(s.revenue)],
  ];
}
export { CHANNELS };
