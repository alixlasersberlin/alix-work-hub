import { supabase } from '@/integrations/supabase/client';
import type { VoiceSecrets, VoiceSettings } from './status';

export type VoiceCallback = {
  id: string; conversation_id: string; caller_name: string | null; phone_e164: string; concern: string | null;
  department: string; status: 'new' | 'in_progress' | 'done' | 'dismissed'; is_test: boolean;
  internal_note: string | null; handled_at: string | null; created_at: string;
};
export type VoiceEvent = {
  id: string; conversation_id: string; lookup_status: string | null; lookup_at: string | null; summary: string | null;
  call_successful: string | null; duration_seconds: number | null; summary_received_at: string | null;
  purge_after: string | null; is_test: boolean; created_at: string;
};
export type VoiceOverview = {
  settings: VoiceSettings | null; can_edit: boolean; live_released: boolean; secrets: VoiceSecrets;
  callbacks: VoiceCallback[]; events: VoiceEvent[];
};

/** Alle Lese- und Schreibzugriffe laufen über die geschützte Serverfunktion; der Browser liest die Tabellen nie direkt. */
export async function voiceAdmin<T = any>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('voice-connect-admin', { body });
  if (error) {
    let message = 'ALIX Voice Connect ist gerade nicht erreichbar.';
    try {
      const payload = await (error as any).context?.json?.();
      if (typeof payload?.error === 'string') message = payload.error;
      else if (payload?.error) message = 'Bitte die Eingaben prüfen.';
    } catch { /* Standardtext bleibt */ }
    throw new Error(message);
  }
  return data as T;
}
