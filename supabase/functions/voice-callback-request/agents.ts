import type { CallbackOnlyAgents } from '../_shared/voice-connect/callback.ts';

/**
 * Agenten, die neben dem Hauptagenten (voice_connect_settings.expected_agent_id) ausschließlich Rückrufaufträge anlegen dürfen.
 * Exakte Kennung, fest an den Mandanten ALIX LASERS Deutschland gebunden; gilt nur in diesem Endpunkt,
 * nicht für Kundenerkennung, Zusammenfassung oder Verwaltung. Freigabe des Nutzers vom 23.12.2026.
 */
export const CALLBACK_ONLY_AGENTS: CallbackOnlyAgents = Object.freeze({
  '8e2ae7d9-8c34-46d1-9e6a-180e4871a905': Object.freeze(['agent_2801magr4nxdeb6s73mbv3hv8cb7']),
});
