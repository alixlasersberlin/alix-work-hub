import { handleCallback } from '../_shared/voice-connect/callback.ts';
import { supabaseStore } from '../_shared/voice-connect/store.ts';

// Server-zu-Server-Endpunkt für ElevenLabs: kein Browserzugriff, daher keine CORS-Freigabe.
Deno.serve((req) => handleCallback(req, { secret: Deno.env.get('VOICE_CALLBACK_SECRET'), store: supabaseStore() }));
