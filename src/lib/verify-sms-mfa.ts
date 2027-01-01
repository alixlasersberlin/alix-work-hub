import { supabase } from '@/integrations/supabase/client';

const messages: Record<string, string> = {
  wrong_code: 'Der Code ist nicht korrekt. Bitte geben Sie den zuletzt erhaltenen Code ein.',
  invalid_code: 'Bitte geben Sie einen 6-stelligen Code ein.',
  no_pending_code: 'Der Code ist abgelaufen oder bereits verwendet. Bitte fordern Sie einen neuen Code an.',
  too_many_attempts: 'Zu viele Fehlversuche. Bitte fordern Sie einen neuen Code an.',
  Unauthorized: 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.',
};

/** Expected rejected codes are form feedback, not unhandled function errors. */
export async function verifySmsMfa(code: string): Promise<{ ok: boolean; message?: string }> {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return { ok: false, message: messages.invalid_code };
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) return { ok: false, message: messages.Unauthorized };
    // The existing endpoint still validates the bearer and enforces expiry/attempt limits.
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mfa-sms-verify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: normalized }),
    });
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.ok === true && !payload?.error) return { ok: true };
    return {
      ok: false,
      message: messages[payload?.error] ?? 'Die Codeprüfung ist derzeit nicht möglich. Bitte versuchen Sie es erneut.',
    };
  } catch {
    return { ok: false, message: 'Die Codeprüfung ist derzeit nicht möglich. Bitte versuchen Sie es erneut.' };
  }
}