import { handleSummary } from '../_shared/voice-connect/summary.ts';
import { supabaseStore } from '../_shared/voice-connect/store.ts';

// Server-zu-Server-Endpunkt für ElevenLabs: kein Browserzugriff, daher keine CORS-Freigabe.
Deno.serve((req) => handleSummary(req, { secret: Deno.env.get('VOICE_SUMMARY_HMAC_SECRET'), store: supabaseStore() }));
