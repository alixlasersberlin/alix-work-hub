import { supabase } from '@/integrations/supabase/client';
import { SEND_ACTION, SEND_REPORT_MODULE, type SendEvent } from './sendReport';

type MailEntry = { source_id: string; status: string; sent_at: string | null; metadata: any };
type SmsEvent = { action: string; record_id: string | null; created_at: string; details: any };
export type LastSendDates = Record<string, { email?: string; sms?: string }>;

/** Only confirmed acceptance counts; failed, skipped or uncertain attempts never replace a date. */
export function lastSendDates(events: SendEvent[], mails: MailEntry[], sms: SmsEvent[], locks: { id: string; key: string }[]): LastSendDates {
  const dates: LastSendDates = {};
  const add = (key: string, channel: 'email' | 'sms', at: string | null) => {
    if (!key || !at || !Number.isFinite(Date.parse(at))) return;
    const entry = dates[key] ??= {};
    if (!entry[channel] || Date.parse(at) > Date.parse(entry[channel]!)) entry[channel] = at;
  };
  const channels = new Map(events.filter(e => e.action === SEND_ACTION.start)
    .map(e => [e.new_data?.run_id, e.new_data?.channel]));
  for (const e of events) {
    const channel = channels.get(e.new_data?.run_id);
    if (e.action === SEND_ACTION.result && e.new_data?.status === 'sent' && (channel === 'email' || channel === 'sms')) {
      add(e.new_data.key, channel, e.created_at);
    }
  }
  // Older device-lock mailings predate the run report. Never count archive/BCC copies.
  for (const m of mails) {
    const key = /^device-lock-(.+)-\d+$/.exec(m.source_id)?.[1];
    if (key && m.status === 'sent' && m.metadata?.role === 'primary') add(key, 'email', m.sent_at);
  }
  const keysByLock = new Map(locks.map(l => [l.id, l.key]));
  const requests = new Map(sms.filter(e => e.action === 'sms_send_requested' && e.details?.record_type === 'device_lock')
    .map(e => [e.details?.attempt_id, e]));
  for (const e of sms) {
    if (e.action !== 'sms_send_result' || e.details?.status !== 'accepted') continue;
    const request = requests.get(e.details?.attempt_id);
    if (!request) continue;
    for (const id of request.details.record_ids ?? [request.record_id]) {
      const key = keysByLock.get(id);
      if (key) add(key, 'sms', e.created_at);
    }
  }
  return dates;
}

async function allById<T extends { id: string }>(fetchPage: (after?: string) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  let after: string | undefined;
  for (;;) {
    const { data, error } = await fetchPage(after);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < 500) return rows;
    after = page[page.length - 1].id;
  }
}

/** Existing caller-scoped reads only; no new permissions and no writes. */
export async function loadLastSendDates(locks: { id: string; key: string }[]) {
  const [events, mails, sms] = await Promise.all([
    allById<SendEvent & { id: string }>(after => {
      let q = supabase.from('finance_audit_trail').select('id,action,created_at,new_data')
        .eq('module', SEND_REPORT_MODULE).in('action', [SEND_ACTION.start, SEND_ACTION.result]).order('id').limit(500);
      if (after) q = q.gt('id', after);
      return q as any;
    }),
    allById<MailEntry & { id: string }>(after => {
      let q = supabase.from('email_send_log').select('id,source_id,status,sent_at,metadata')
        .like('source_id', 'device-lock-%').eq('status', 'sent').eq('metadata->>role', 'primary').order('id').limit(500);
      if (after) q = q.gt('id', after);
      return q as any;
    }),
    allById<SmsEvent & { id: string }>(after => {
      let q = supabase.from('audit_logs').select('id,action,record_id,created_at,details')
        .eq('module', 'sms').in('action', ['sms_send_requested', 'sms_send_result']).order('id').limit(500);
      if (after) q = q.gt('id', after);
      return q as any;
    }),
  ]);
  return lastSendDates(events, mails, sms, locks);
}

export function formatLastSend(at?: string) {
  return at ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at)) : '—';
}