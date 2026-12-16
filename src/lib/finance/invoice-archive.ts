import { supabase } from '@/integrations/supabase/client';
import { FunctionsHttpError } from '@supabase/supabase-js';
export async function invoiceArchive(id: string, table: 'zoho_invoices' | 'zoho_recurring_invoices', content?: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('invoice-pdf-archive', { body: { invoice_id: id, table, ...(content ? { pdf_base64: content } : {}) } });
  // Der Dienst nennt den Grund im Antworttext; ohne ihn sähe man nur eine technische Statusmeldung.
  const reason = error instanceof FunctionsHttpError ? (await error.context.json().catch(() => null))?.error : null;
  if (error || data?.error) throw new Error(data?.error || reason || 'Original-PDF konnte nicht geladen werden.');
  return data?.pdf_base64 || null;
}
export function invoicePdfBlob(content: string): Blob {
  return new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: 'application/pdf' });
}
