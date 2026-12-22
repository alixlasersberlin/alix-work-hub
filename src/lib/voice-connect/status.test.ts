import { describe, expect, it } from 'vitest';
import { connectionState, endpointState, ENDPOINTS, type VoiceSettings } from './status';

const base: VoiceSettings = { mode: 'test', lookup_enabled: true, callback_enabled: false, summary_enabled: false, expected_agent_id: 'agent_x', summary_retention_days: 30 };
const allSecrets = { VOICE_LOOKUP_SECRET: true, VOICE_CALLBACK_SECRET: true, VOICE_SUMMARY_HMAC_SECRET: true };
const noSecrets = { VOICE_LOOKUP_SECRET: false, VOICE_CALLBACK_SECRET: false, VOICE_SUMMARY_HMAC_SECRET: false };

describe('Verbindungsstatus ALIX Voice Connect', () => {
  it('zeigt ohne Secret, Agent-Kennung oder bei ausgeschaltetem Modul „nicht konfiguriert“', () => {
    expect(connectionState(base, noSecrets)).toBe('nicht konfiguriert');
    expect(connectionState({ ...base, expected_agent_id: null }, allSecrets)).toBe('nicht konfiguriert');
    expect(connectionState({ ...base, mode: 'off' }, allSecrets)).toBe('nicht konfiguriert');
    expect(connectionState(null, allSecrets)).toBe('nicht konfiguriert');
  });
  it('zeigt „Test“ nur für eingeschaltete Endpunkte und „aktiv“ nur im Livebetrieb', () => {
    expect(endpointState(base, allSecrets, ENDPOINTS[0])).toBe('Test');
    expect(endpointState(base, allSecrets, ENDPOINTS[1])).toBe('nicht konfiguriert');
    expect(connectionState(base, allSecrets)).toBe('Test');
    expect(connectionState({ ...base, mode: 'active' }, allSecrets)).toBe('aktiv');
  });
});
