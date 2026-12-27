import '../_shared/global-bcc.ts';
import { createInvoicePdf } from '../_shared/finance-invoice-pdf.ts';
import { preserveInvoicePdf, readInvoicePdf } from '../_shared/invoice-pdf-archive.ts';
import { pdfBase64 } from '../_shared/invoice-document-rules.ts';

export function invoiceMailData(inv: any, recipient: string) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient ?? '')) throw new Error('Keine gültige Kunden-E-Mail-Adresse');
  if (inv.source_system !== 'internal' || inv.raw_data?.created_from !== 'mediapaket_website' || !inv.invoice_number || inv.status === 'draft' || inv.raw_data.is_draft) throw new Error('Keine freigegebene Mediapaket-Rechnung');
  const raw = inv.raw_data;
  const money = (n: number) => Number(n).toLocaleString('de-DE', { style: 'currency', currency: inv.currency });
  const payment = `Rechnungsbetrag: ${money(inv.total)}. Fällig am: ${inv.due_date}. Verwendungszweck: ${inv.invoice_number}.`;
  return {
    prepared: { invoice: inv, number: inv.invoice_number, order_number: inv.reference_number, reference_label: 'Mediapaket', payment_text: payment,
      snapshot: { currency: inv.currency, total: inv.total, balance: inv.balance, net: raw.subtotal, tax: raw.tax_amount,
        tax_lines: [{ title: 'Umsatzsteuer', rate: Number(raw.tax_rate) / 100, amount: raw.tax_amount }],
        items: raw.line_items.map((i: any) => ({ ...i, name: [i.name, i.description].filter(Boolean).join('\n') })) } },
    payload: { from: 'Alix Lasers Finance <finance@alixwork.de>', to: [recipient], reply_to: 'buchhaltung@alix-operation.de',
      subject: `Ihre Mediapaket-Rechnung ${inv.invoice_number}`,
      text: `Guten Tag,\n\nanbei erhalten Sie Ihre Mediapaket-Rechnung ${inv.invoice_number} als PDF.\n\n${payment}\n\nMit freundlichen Grüßen\nAlix Lasers Finance` },
  };
}

/** Only queued new invoices; a row-locked claim blocks concurrent callers and uncertain sends. */
export async function sendInvoice(db: any, invoiceId: string, io = { render: createInvoicePdf, fetch: globalThis.fetch }) {
  const gateway = Deno.env.get('LOVABLE_API_KEY'), resend = Deno.env.get('RESEND_API_KEY');
  if (!gateway || !resend) return 'configuration_missing';
  const claimed = await db.rpc('mpw_mail_claim', { p_invoice: invoiceId });
  if (claimed.error) return 'claim_failed';
  if (!claimed.data) return 'skipped';
  const { claim, invoice: inv, recipient } = claimed.data;
  const sourceId = `mediapaket-invoice-${invoiceId}`;
  let sending = false;
  const transition = async (status: string, provider?: string, error?: string) => {
    const r = await db.rpc('mpw_mail_transition', { p_invoice: invoiceId, p_claim: claim, p_status: status, p_provider: provider ?? null, p_error: error ?? null });
    if (r.error || r.data !== true) throw new Error('Versandstatus konnte nicht gesichert werden');
  };
  try {
    const { prepared, payload } = invoiceMailData(inv, recipient);
    const content = await readInvoicePdf(db, 'zoho_invoices', invoiceId) ?? await preserveInvoicePdf(db, 'zoho_invoices', invoiceId, pdfBase64(await io.render(prepared)));
    // Archive the intent before contacting the provider. The invoice claim remains authoritative.
    const log = await db.from('email_send_log').insert({ source_id: sourceId, recipient_email: recipient, subject: payload.subject, template: 'mediapaket-invoice', status: 'sending', source_system: 'internal',
      metadata: { invoice_id: invoiceId, invoice_number: inv.invoice_number, media_package_id: inv.raw_data.media_package_id, pdf_archived: true } }).select('id').single();
    if (log.error || !log.data) throw new Error('E-Mail konnte nicht archiviert werden');
    await transition('sending'); sending = true;
    const response = await io.fetch('https://connector-gateway.lovable.dev/resend/emails', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${gateway}`, 'X-Connection-Api-Key': resend, 'Content-Type': 'application/json', 'Idempotency-Key': sourceId },
      body: JSON.stringify({ ...payload, attachments: [{ filename: `Rechnung_${inv.invoice_number}.pdf`, content, content_type: 'application/pdf' }] }),
    });
    if (!response.ok) throw new Error('Versand vom Anbieter nicht bestätigt');
    const accepted = await response.json();
    if (!accepted.id) throw new Error('Anbieterbestätigung fehlt');
    const logged = await db.from('email_send_log').update({ status: 'sent', provider_message_id: accepted.id, sent_at: new Date().toISOString() }).eq('id', log.data.id);
    if (logged.error) throw new Error('Versand angenommen, Protokoll benötigt Prüfung');
    await transition('sent', accepted.id);
    return 'sent';
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Versand fehlgeschlagen';
    try { await transition(sending ? 'uncertain' : 'pending', undefined, error); } catch { /* The reserved row stays blocked. */ }
    await db.from('email_send_log').update({ status: sending ? 'uncertain' : 'failed' }).eq('source_id', sourceId).eq('status', 'sending');
    return sending ? 'uncertain' : 'pending';
  }
}

export async function sendPendingInvoices(db: any) {
  const { data, error } = await db.from('zoho_invoices').select('id').eq('source_system', 'internal').eq('raw_data->>created_from', 'mediapaket_website')
    .eq('raw_data->media_mail->>status', 'pending').lt('raw_data->media_mail->>attempts', '3').order('created_at').limit(10);
  if (error) return { error: true };
  const statuses: string[] = [];
  for (const inv of data ?? []) statuses.push(await sendInvoice(db, inv.id));
  return { processed: statuses.length, accepted: statuses.filter(s => s === 'sent').length, statuses };
}