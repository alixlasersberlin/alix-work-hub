// ALIX Last Offer Management – Übergabe eingegangener Antworten aus den bestehenden, signaturgeprüften Eingängen.
// Wird ausschließlich NACH der Signaturprüfung des jeweiligen Eingangs aufgerufen und darf diesen nie stören.
import { extractLoRef } from './last-offer-rules.ts';

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
export interface LoInbound {
  provider: 'twilio' | 'meta' | 'resend';
  channel: 'email' | 'whatsapp' | 'sms';
  messageId: string; from: string; to?: string | null; text?: string | null;
  /** Kennungen der Nachricht, auf die geantwortet wurde (WhatsApp context.id, E-Mail In-Reply-To/References). */
  replyIds?: string[]; at?: string;
}
export async function recordLoInbound(admin: Rpc, m: LoInbound): Promise<string> {
  try {
    if (!m.messageId || !m.from) return 'ignored';
    const { data, error } = await admin.rpc('lo_inbound_record', {
      p_provider: m.provider, p_channel: m.channel, p_msg_id: m.messageId, p_from: m.channel === 'email' ? m.from.trim().toLowerCase() : m.from,
      p_to: m.to ?? null, p_text: (m.text ?? '').slice(0, 2000), p_reply_ids: (m.replyIds ?? []).filter(Boolean).slice(0, 40),
      p_ref: extractLoRef(m.text), p_at: m.at ?? new Date().toISOString(), p_test: false,
    });
    if (error) { console.error('lo_inbound_record failed'); return 'error'; }
    return String((data as { result?: string } | null)?.result ?? 'ignored');
  } catch { console.error('lo_inbound_record error'); return 'error'; }
}
