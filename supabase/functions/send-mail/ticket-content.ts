import { isUuid, storedRecipient, escapeHtml } from '../_shared/security-core.ts';

// A ticket reference cannot unlock free invoice/order/repair or template mail.
export function isTicketReply(body: any): boolean {
  return isUuid(body.ticket_id) && !body.order_bulk && !body.template_id &&
    !body.invoice_id && !body.order_id && !body.repair_id;
}

export async function ticketReplyContent(client: any, body: any) {
  const { data, error } = await client.from('tickets').select('id,customer_email')
    .eq('id', body.ticket_id).maybeSingle();
  if (error || !data || !storedRecipient(body.to_email, data.customer_email)) {
    throw new Error('Ticket oder zugehörige Kundenadresse nicht zugänglich');
  }
  if (typeof body.subject !== 'string' || !body.subject.trim() || body.subject.length > 300 ||
      /[\r\n]/.test(body.subject) || typeof body.body_text !== 'string' ||
      !body.body_text.trim() || body.body_text.length > 50000) {
    throw new Error('Ticketantwort benötigt einen gültigen Betreff und Nachrichtentext');
  }
  return { subject: body.subject, body_text: body.body_text,
    body_html: escapeHtml(body.body_text).replace(/\r?\n/g, '<br/>') };
}