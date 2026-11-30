// Server-originated mail for automatic jobs (cron, portal notifications).
// Sends through the Resend connector gateway; the global-bcc import applies the
// system copy rules and strips provider-suppressed copy addresses.
import './global-bcc.ts';

export type SystemMail = {
  to: string | string[];
  subject: string;
  html: string;
  from?: string;
  bcc?: string[];
  replyTo?: string;
};

export const SYSTEM_MAIL_FROM = 'Alix Lasers <vertrieb@alixwork.de>';

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Validates and normalises a system mail payload; returns null when nothing is sendable. */
export function systemMailPayload(mail: SystemMail): Record<string, unknown> | null {
  const to = (Array.isArray(mail.to) ? mail.to : [mail.to])
    .map((v) => String(v ?? '').trim()).filter((v) => EMAIL.test(v));
  const subject = String(mail.subject ?? '').trim().slice(0, 300);
  if (!to.length || !subject || !mail.html) return null;
  const payload: Record<string, unknown> = { from: mail.from || SYSTEM_MAIL_FROM, to, subject, html: mail.html };
  const bcc = (mail.bcc ?? []).filter((v) => EMAIL.test(String(v ?? '').trim()));
  if (bcc.length) payload.bcc = bcc;
  if (mail.replyTo && EMAIL.test(mail.replyTo)) payload.reply_to = mail.replyTo;
  return payload;
}

/** Sends once without retry; returns true only on a confirmed provider acceptance. */
export async function sendSystemMail(mail: SystemMail): Promise<boolean> {
  const lovableKey = Deno.env.get('LOVABLE_API_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const payload = systemMailPayload(mail);
  if (!lovableKey || !resendKey || !payload) return false;
  try {
    const res = await fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lovableKey}`, 'X-Connection-Api-Key': resendKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error('system mail rejected', res.status, (await res.text()).slice(0, 300));
    else await res.body?.cancel();
    return res.ok;
  } catch (e) {
    console.error('system mail failed', e instanceof Error ? e.message : e);
    return false;
  }
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
