import { supabase } from '@/integrations/supabase/client';
import { LOST_LOGIN_TEXT } from '@/hooks/useLostLoginNotice';
import { buildSendReports, SEND_ACTION, SEND_REPORT_MODULE, type MailLogEntry, type RunRecipient, type SendChannel, type SendEvent, type SendReport } from './sendReport';

export type SendRun = { id: string; userId: string };

async function write(run: SendRun, action: string, data: Record<string, unknown>) {
  const { error } = await supabase.from('finance_audit_trail').insert({
    module: SEND_REPORT_MODULE, entity_table: 'device_locks', entity_id: run.id, action,
    user_id: run.userId, new_data: { run_id: run.id, ...data } as any,
  });
  if (error) throw new Error(error.message);
}

/** Legt den Bericht an, bevor die erste Nachricht versendet wird. Schlägt das fehl, darf nicht gesendet werden. */
export async function startSendRun(input: { channel: SendChannel; subject: string; text: string; recipients: RunRecipient[]; notSelected: RunRecipient[] }): Promise<SendRun> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) throw new Error(LOST_LOGIN_TEXT);
  const run = { id: crypto.randomUUID(), userId };
  await write(run, SEND_ACTION.start, {
    channel: input.channel, subject: input.subject, text: input.text,
    recipients: input.recipients, not_selected: input.notSelected,
  });
  return run;
}

export const logSendResult = (run: SendRun, key: string, r: { status: 'sent' | 'failed'; error?: string; plain?: boolean }) =>
  write(run, SEND_ACTION.result, { key, ...r });

export const endSendRun = (run: SendRun, reason: 'complete' | 'report_write_failed') => write(run, SEND_ACTION.end, { reason });

/** Fehlertext einer Funktionsantwort, auch wenn sie mit einem Fehlerstatus endet. */
export async function invokeErrorText(data: any, error: any): Promise<string> {
  if (data?.error) return String(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
  if (!error) return '';
  try {
    const body = await error.context?.json?.();
    if (body?.error) return String(typeof body.error === 'string' ? body.error : JSON.stringify(body.error));
  } catch { /* Antwort ohne lesbaren Inhalt */ }
  return error.message || 'Unbekannter Fehler';
}

export async function loadSendReports(): Promise<{ reports: SendReport[]; names: Record<string, string> }> {
  const { data, error } = await supabase.from('finance_audit_trail')
    .select('action,created_at,user_id,new_data')
    .eq('module', SEND_REPORT_MODULE).order('created_at', { ascending: false }).limit(3000);
  if (error) throw new Error(error.message);
  const events = (data ?? []) as SendEvent[];

  // Offene E-Mails gegen das Versandprotokoll des Servers prüfen (nur für berechtigte Rollen lesbar).
  const open = buildSendReports(events).flatMap((r) => r.rows.filter((x) => x.ref && !['sent', 'failed', 'skipped'].includes(x.status)).map((x) => x.ref!));
  const mailLog: MailLogEntry[] = [];
  for (let i = 0; i < open.length; i += 100) {
    const { data: log } = await supabase.from('email_send_log').select('source_id,status,metadata')
      .in('source_id', open.slice(i, i + 100)).eq('metadata->>role', 'primary');
    for (const l of log ?? []) mailLog.push({ source_id: l.source_id as string, status: l.status as string, error: (l.metadata as any)?.error });
  }
  const reports = buildSendReports(events, mailLog);

  const ids = [...new Set(reports.map((r) => r.userId).filter(Boolean))] as string[];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data: users } = await supabase.from('user_profiles').select('id,full_name,email').in('id', ids);
    for (const u of users ?? []) names[u.id as string] = (u as any).full_name || (u as any).email || '';
  }
  return { reports, names };
}
