import { supabase } from '@/integrations/supabase/client';
import type { Completeness, WebsiteBrief, WebsiteState } from './website';

export interface PromptVersionRow { version: number; prompt: string; extras: string; change_request: string; source: 'ai' | 'manual' | 'fallback'; based_on?: number | null; created_at?: string; user_id?: string | null }
export interface WebsiteView {
  state: WebsiteState; brief: WebsiteBrief; completeness: Completeness; versions: PromptVersionRow[];
  config: { ai_available: boolean; lovable_connected: boolean; connection_error?: string | null; workspace_id: string; workspace_name: string; billing_active: boolean; billing_blockers: string[] };
}
export class WebsiteApiError extends Error { constructor(public code: string, message: string) { super(message); } }

/** One attempt only: a job request with an unknown outcome is never repeated automatically. */
export async function websiteApi(body: Record<string, unknown>): Promise<WebsiteView> {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session?.access_token) throw new WebsiteApiError('login', 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden.');
  const { data, error } = await supabase.functions.invoke('mediapaket-website', { body, headers: { Authorization: `Bearer ${s.session.access_token}` } });
  if (!error) return data as WebsiteView;
  const status = (error as any).context?.status;
  let payload: any = null;
  try { payload = await (error as any).context?.json?.(); } catch { /* keine lesbare Antwort */ }
  if (status === 404 && !payload?.error) throw new WebsiteApiError('not_deployed', 'Die Serverfunktion für die Website-Automatisierung ist noch nicht bereitgestellt.');
  if (status === 401) throw new WebsiteApiError('login', 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden.');
  if (status === 403) throw new WebsiteApiError('forbidden', 'Für diese Aktion fehlt die Mediapaket-Berechtigung.');
  if (!status) throw new WebsiteApiError('not_deployed', 'Die Serverfunktion für die Website-Automatisierung ist nicht erreichbar oder noch nicht bereitgestellt.');
  throw new WebsiteApiError(payload?.error ?? 'error', payload?.message ?? 'Vorgang konnte nicht abgeschlossen werden.');
}
