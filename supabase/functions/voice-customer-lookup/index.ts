import { handleLookup } from '../_shared/voice-connect/lookup.ts';
import { supabaseStore } from '../_shared/voice-connect/store.ts';
import { GREETING_AGENT } from './agents.ts';

// Server-zu-Server-Endpunkt für ElevenLabs: kein Browserzugriff, daher keine CORS-Freigabe.
Deno.serve((req) => handleLookup(req, { secret: Deno.env.get('VOICE_LOOKUP_SECRET'), store: supabaseStore(), greetingAgent: GREETING_AGENT }));
