import { z } from 'npm:zod@3';
import type { VoiceMode } from '../_shared/voice-connect/store.ts';

export const READ_ROLES = ['Super Admin', 'Admin'];

export const SettingsInput = z.object({
  mode: z.enum(['off', 'test', 'active']),
  lookup_enabled: z.boolean(),
  callback_enabled: z.boolean(),
  summary_enabled: z.boolean(),
  expected_agent_id: z.string().trim().max(100).regex(/^[A-Za-z0-9_\-]*$/, 'Nur Buchstaben, Ziffern, _ und -').nullable(),
  summary_retention_days: z.number().int().min(1).max(365),
});

/**
 * Wer die Einstellungen ändern darf. Der Livebetrieb bleibt in Phase 1 doppelt gesperrt:
 * nur Super Admin und nur, wenn die Freigabe serverseitig hinterlegt wurde (VOICE_CONNECT_ALLOW_LIVE).
 */
export function settingsDenied(roles: string[], mode: VoiceMode, liveReleased: boolean, agentId: string | null): string | null {
  if (!roles.includes('Super Admin')) return 'Nur Super Admin darf die Einstellungen ändern.';
  if (mode === 'active' && !liveReleased) return 'Der Livebetrieb ist noch nicht freigegeben. Bis zur Datenschutzprüfung sind nur „Aus“ und „Test“ möglich.';
  if (mode !== 'off' && !agentId) return 'Bitte zuerst die erwartete Agent-Kennung hinterlegen.';
  return null;
}
