import { supabase } from '@/integrations/supabase/client';
import type { Completeness, WebsiteBrief, WebsiteState } from './website';

export interface PromptVersionRow { version: number; prompt: string; extras: string; change_request: string; source: 'ai' | 'manual' | 'fallback'; based_on?: number | null; created_at?: string; user_id?: string | null }
export interface WebsiteContract {
  id: string; media_package_id: string; customer_id: string; status: 'active' | 'paused' | 'cancelled'; service_start: string; net_amount: number; tax_rate: number;
  billed_cycles: number[]; next_generate_on: string | null; next_due_date: string | null; project_id: string | null; last_error: string | null; ended_on: string | null;
  customer_name?: string; order_id?: string | null; domain?: { host: string; status: 'reserved' | 'connecting' | 'reachable' | 'live'; active_url: string | null } | null;
}
export interface WebsiteInvoice { id: string; invoice_number: string | null; invoice_date: string | null; due_date: string | null; total: number | null; balance: number | null; payment_status: string | null; cycle: number | null }
export interface WebsiteConnection {
  method: 'oauth' | 'api_key' | null; connected: boolean; verified_at: string | null; last_checked_at: string | null; last_error: string | null;
  oauth_configured: boolean; oauth_authorized: boolean; authorized_at: string | null; can_check: boolean; can_manage: boolean; redirect_uri: string | null;
}
export interface WebsiteOverview { contracts: WebsiteContract[]; connection: WebsiteConnection; can_change: boolean; workspace_name: string }
export interface WebsiteView {
  state: WebsiteState; brief: WebsiteBrief; completeness: Completeness; versions: PromptVersionRow[];
  billing?: { contract: WebsiteContract | null; invoices: WebsiteInvoice[] }; connection?: WebsiteConnection;
  config: { ai_available: boolean; lovable_connected: boolean; connection_error?: string | null; workspace_id: string; workspace_name: string; billing_active: boolean; billing_blockers: string[]; can_change_billing?: boolean };
}
export class WebsiteApiError extends Error { constructor(public code: string, message: string) { super(message); } }

/** One attempt only: a job request with an unknown outcome is never repeated automatically. */
export const websiteApi = (body: Record<string, unknown>) => websiteCall<WebsiteView>(body);
/** Same single-attempt rule for actions without a package view (connection, overview, authorization). */
export async function websiteCall<T>(body: Record<string, unknown>): Promise<T> {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session?.access_token) throw new WebsiteApiError('login', 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden.');
  const { data, error } = await supabase.functions.invoke('mediapaket-website', { body, headers: { Authorization: `Bearer ${s.session.access_token}` } });
  if (!error) return data as T;
  const status = (error as any).context?.status;
  let payload: any = null;
  try { payload = await (error as any).context?.json?.(); } catch { /* keine lesbare Antwort */ }
  if (status === 404 && !payload?.error) throw new WebsiteApiError('not_deployed', 'Die Serverfunktion für die Website-Automatisierung ist noch nicht bereitgestellt.');
  if (status === 401) throw new WebsiteApiError('login', 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden.');
  if (status === 403) throw new WebsiteApiError('forbidden', 'Für diese Aktion fehlt die Mediapaket-Berechtigung.');
  if (!status) throw new WebsiteApiError('not_deployed', 'Die Serverfunktion für die Website-Automatisierung ist nicht erreichbar oder noch nicht bereitgestellt.');
  throw new WebsiteApiError(payload?.error ?? 'error', payload?.message ?? 'Vorgang konnte nicht abgeschlossen werden.');
}
