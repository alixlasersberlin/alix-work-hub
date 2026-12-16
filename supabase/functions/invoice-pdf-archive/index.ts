import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { INVOICE_SEND_ROLES } from '../_shared/security-v42-invoice.ts';
import { preserveInvoicePdf, readInvoicePdf } from '../_shared/invoice-pdf-archive.ts';
const schema = z.object({ invoice_id: z.string().uuid(), table: z.enum(['zoho_invoices', 'zoho_recurring_invoices']), pdf_base64: z.string().max(14_000_000).optional() }).strict();
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders });
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);
  const access = await requireCallerAccess(req, corsHeaders);
  if ('response' in access) return access.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'Ungültige Rechnungsangaben' }, 400);
  const { invoice_id, table, pdf_base64 } = parsed.data;
  // Caller-scoped invoice read is mandatory before every elevated storage access.
  const { data: inv, error } = await access.caller.from(table).select('id,raw_data,invoice_date,due_date,zoho_invoice_id,status,invoice_number,customer_name,billing_address,total,reference_number').eq('id', invoice_id).maybeSingle();
  if (error || !inv) return json({ error: 'Rechnung nicht zugänglich' }, 403);
  if (pdf_base64 && (inv.status === 'draft' || inv.raw_data?.is_draft === true)) return json({ error: 'Entwürfe erhalten noch kein unveränderliches Original-PDF.' }, 409);
  if (pdf_base64 && (!access.roles.some(role => INVOICE_SEND_ROLES.includes(role)) || inv.raw_data?.invoice_pdf_archive_version !== 1)) return json({ error: 'Bestehende Rechnung darf nicht nachträglich als Original archiviert werden.' }, 403);
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    if (!pdf_base64 && inv.raw_data?.created_from === 'monatslauf') {
      const path = `monatslauf/${inv.invoice_date}/${inv.zoho_invoice_id}.pdf`;
      if (inv.raw_data.pdf_path !== path) return json({ error: 'Belegpfad stimmt nicht mit der Rechnung überein.' }, 409);
      // Vor dem Versand existiert noch keine Datei: derselbe Erzeuger wie im Monatslauf legt sie einmalig ab.
      const { belegPdf } = await import('../_shared/monatslauf-pdf.ts');
      const { pdfBase64 } = await import('../_shared/invoice-document-rules.ts');
      const { pdf } = await belegPdf(db, inv);
      return json({ pdf_base64: pdfBase64(pdf), found: true });
    }
    const content = pdf_base64 ? await preserveInvoicePdf(db, table, invoice_id, pdf_base64) : await readInvoicePdf(db, table, invoice_id);
    return json({ pdf_base64: content, found: !!content });
  } catch (e) { return json({ error: e instanceof Error ? e.message : 'PDF-Ablage fehlgeschlagen' }, 503); }
});
