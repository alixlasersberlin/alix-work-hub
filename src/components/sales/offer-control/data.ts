import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { StateRecord, PeriodOffer } from '@/lib/sales/offer-control-view';
import { DEFAULT_SETTINGS, type Settings } from '@/lib/sales/offer-control';

// deno-lint-ignore no-explicit-any
const db = supabase as any;

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

export type OfcSettings = Record<string, any> & { id: number };

export function toRuleSettings(cfg?: OfcSettings | null): Settings {
  const h = cfg?.reminder_hours;
  return cfg ? {
    reminderHours: Array.isArray(h) && h.length === 3 ? [h[0], h[1], h[2]] : DEFAULT_SETTINGS.reminderHours,
    escalationHours: cfg.escalation_hours ?? 72, dailyReportHour: cfg.daily_report_hour ?? 8, treatInactiveAsClosed: !!cfg.treat_inactive_as_closed,
  } : DEFAULT_SETTINGS;
}

export const useOfcSettings = (enabled: boolean) => useQuery({
  queryKey: ['ofc', 'settings'], enabled,
  queryFn: async () => {
    const { data, error } = await db.from('ofc_settings').select('*').eq('id', 1).maybeSingle();
    if (error) throw error;
    return data as OfcSettings | null;
  },
});

const STATE_COLS = '*, offer:offers(customer_name, customer_email, status, device:payload->lines->0->>name, phone:payload->customer->>phone)';

/** Offene, aktiv überwachte Angebote (RLS: Mitarbeiter nur eigene). */
export const useOpenStates = () => useQuery({
  queryKey: ['ofc', 'states', 'open'],
  queryFn: () => pageAll<StateRecord>((a, b) => db.from('ofc_offer_state').select(STATE_COLS)
    .eq('monitoring_active', true).is('closed_at', null).order('offer_created_at').range(a, b)),
  refetchInterval: 120_000,
});

export const useClosedCount = () => useQuery({
  queryKey: ['ofc', 'states', 'closed-count'],
  queryFn: async () => {
    const { count, error } = await db.from('ofc_offer_state').select('offer_id', { count: 'exact', head: true }).not('closed_at', 'is', null);
    if (error) throw error;
    return count ?? 0;
  },
});

export const useProfiles = () => useQuery({
  queryKey: ['ofc', 'profiles'],
  queryFn: async () => {
    const rows = await pageAll<any>((a, b) => db.from('user_profiles').select('id, full_name, email, is_active').order('full_name').range(a, b));
    return new Map<string, { id: string; name: string; isActive: boolean }>(rows.map((p) => [p.id, { id: p.id, name: p.full_name || p.email || 'Unbekannt', isActive: p.is_active === true }]));
  },
  staleTime: 300_000,
});

export const useAliases = (enabled: boolean) => useQuery({
  queryKey: ['ofc', 'aliases'], enabled,
  queryFn: () => pageAll<any>((a, b) => db.from('ofc_advisor_aliases').select('*').order('alias').range(a, b)),
});

/** Angebote im gewählten Zeitraum für die Abschlussquoten (nur Admin/Super Admin sinnvoll). */
export const usePeriodOffers = (from: string, to: string, enabled: boolean) => useQuery({
  queryKey: ['ofc', 'period', from, to], enabled,
  queryFn: async () => {
    const offers = await pageAll<any>((a, b) => db.from('offers')
      .select('id, offer_number, created_at, status, approval_status, accepted_at, signed_at, declined_at, total_gross, advisor:payload->>salesAdvisor')
      .gte('created_at', `${from}T00:00:00`).lte('created_at', `${to}T23:59:59`).order('created_at').range(a, b));
    const numbers = offers.map((o) => o.offer_number).filter(Boolean);
    const outcomes = new Map<string, string>();
    for (let i = 0; i < numbers.length; i += 200) {
      const { data } = await db.from('offer_outcomes').select('offer_number, outcome').in('offer_number', numbers.slice(i, i + 200));
      for (const r of data ?? []) outcomes.set(r.offer_number, r.outcome);
    }
    return offers.map((o) => ({ ...o, outcome: outcomes.get(o.offer_number) ?? null })) as (PeriodOffer & { offer_number: string })[];
  },
});

export const useContacts = (offerId: string | null) => useQuery({
  queryKey: ['ofc', 'contacts', offerId], enabled: !!offerId,
  queryFn: async () => {
    const { data, error } = await db.from('ofc_contacts').select('*').eq('offer_id', offerId).order('contacted_at', { ascending: false });
    if (error) throw error;
    return data as any[];
  },
});

export const useRecentContacts = () => useQuery({
  queryKey: ['ofc', 'contacts', 'recent'],
  queryFn: async () => {
    const { data, error } = await db.from('ofc_contacts').select('*, state:ofc_offer_state(offer_number)').order('contacted_at', { ascending: false }).limit(300);
    if (error) throw error;
    return data as any[];
  },
});

export const useEvents = (offerId: string | null) => useQuery({
  queryKey: ['ofc', 'events', offerId], enabled: !!offerId,
  queryFn: async () => {
    const { data, error } = await db.from('ofc_events').select('*').eq('offer_id', offerId).order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    return data as any[];
  },
});

export const useSendLog = (status: string | null) => useQuery({
  queryKey: ['ofc', 'sendlog', status],
  queryFn: async () => {
    let q = db.from('ofc_send_log').select('id, idempotency_key, kind, offer_id, employee_id, recipient_email, subject, status, reason, attempts, last_error, sent_at, created_at, summary')
      .order('created_at', { ascending: false }).limit(500);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    return data as any[];
  },
});

export async function fetchSendHtml(id: string): Promise<string> {
  const { data, error } = await db.from('ofc_send_log').select('html').eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.html ?? '';
}

export async function invokeScheduler<T = any>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('offer-control-scheduler', { body });
  if (error) throw error;
  return data as T;
}

export { db };
