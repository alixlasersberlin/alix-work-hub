import { supabase } from '@/integrations/supabase/client';
export async function invoiceArchive(id: string, table: 'zoho_invoices' | 'zoho_recurring_invoices', content?: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('invoice-pdf-archive', { body: { invoice_id: id, table, ...(content ? { pdf_base64: content } : {}) } });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Original-PDF konnte nicht geladen werden.');
  return data?.pdf_base64 || null;
}
export function invoicePdfBlob(content: string): Blob {
  return new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: 'application/pdf' });
}
