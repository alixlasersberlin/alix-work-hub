import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { isTicketReply, ticketReplyContent } from './ticket-content.ts';

const body = { ticket_id: '12345678-1234-1234-1234-123456789012', to_email: 'test@example.invalid', subject: 'Ihre Antwort', body_text: 'Bitte <prüfen>\n{{kunde}}' };
const client = (data: any, error: any = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) });
Deno.test('only standalone ticket replies unlock free content', () => {
  assertEquals(isTicketReply(body), true);
  for (const field of ['order_bulk', 'template_id', 'invoice_id', 'order_id', 'repair_id']) assertEquals(isTicketReply({ ...body, [field]: 'x' }), false);
  assertEquals(isTicketReply({ ...body, ticket_id: 'invalid' }), false);
  assertEquals(isTicketReply({ subject: 'Freie Mail' }), false);
});
Deno.test('ticket preserves entered text and escapes HTML instead of accepting markup', async () => {
  assertEquals(await ticketReplyContent(client({ id: body.ticket_id, customer_email: body.to_email }), body), {
    subject: body.subject, body_text: body.body_text, body_html: 'Bitte &lt;prüfen&gt;<br/>{{kunde}}',
  });
});
Deno.test('ticket recipient and caller scoped read must both match', async () => {
  for (const c of [client(null), client({ customer_email: 'other@example.invalid' }), client({ customer_email: body.to_email }, { message: 'denied' })]) {
    await assertRejects(() => ticketReplyContent(c, body));
  }
});
Deno.test('ticket refuses empty text and injected subject headers', async () => {
  const c = client({ customer_email: body.to_email });
  await assertRejects(() => ticketReplyContent(c, { ...body, body_text: ' ' }));
  await assertRejects(() => ticketReplyContent(c, { ...body, subject: 'A\nBCC: x' }));
});