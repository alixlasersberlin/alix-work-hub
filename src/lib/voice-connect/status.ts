/** Ehrlicher Verbindungsstatus von ALIX Voice Connect – abgeleitet nur aus dem, was AlixWork selbst weiß. */
export type VoiceMode = 'off' | 'test' | 'active';
export type VoiceState = 'nicht konfiguriert' | 'Test' | 'aktiv';

export type VoiceSettings = {
  mode: VoiceMode;
  lookup_enabled: boolean;
  callback_enabled: boolean;
  summary_enabled: boolean;
  expected_agent_id: string | null;
  summary_retention_days: number;
  updated_at?: string;
};
export type VoiceSecrets = { VOICE_LOOKUP_SECRET: boolean; VOICE_CALLBACK_SECRET: boolean; VOICE_SUMMARY_HMAC_SECRET: boolean };

export const ENDPOINTS = [
  { key: 'lookup', fn: 'voice-customer-lookup', secret: 'VOICE_LOOKUP_SECRET', title: 'Kundenabgleich beim Gesprächsbeginn', flag: 'lookup_enabled' },
  { key: 'callback', fn: 'voice-callback-request', secret: 'VOICE_CALLBACK_SECRET', title: 'Rückrufwunsch', flag: 'callback_enabled' },
  { key: 'summary', fn: 'voice-call-summary', secret: 'VOICE_SUMMARY_HMAC_SECRET', title: 'Zusammenfassung nach dem Gespräch', flag: 'summary_enabled' },
] as const;

/** Ein Endpunkt zählt erst, wenn Secret, Agent-Kennung, Schalter und Betriebsart zusammen vorliegen. */
export function endpointState(settings: VoiceSettings | null, secrets: VoiceSecrets, endpoint: (typeof ENDPOINTS)[number]): VoiceState {
  if (!settings || settings.mode === 'off' || !settings.expected_agent_id) return 'nicht konfiguriert';
  if (!secrets[endpoint.secret] || !settings[endpoint.flag]) return 'nicht konfiguriert';
  return settings.mode === 'active' ? 'aktiv' : 'Test';
}

/** Verbindung ElevenLabs ↔ AlixWork: der stärkste Zustand der drei Endpunkte. */
export function connectionState(settings: VoiceSettings | null, secrets: VoiceSecrets): VoiceState {
  const states = ENDPOINTS.map((e) => endpointState(settings, secrets, e));
  return states.includes('aktiv') ? 'aktiv' : states.includes('Test') ? 'Test' : 'nicht konfiguriert';
}

export function endpointUrl(fn: string): string {
  return `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`;
}
