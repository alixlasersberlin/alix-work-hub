import { handleCallback } from '../_shared/voice-connect/callback.ts';
import { notifyNew, supabaseNotifyDeps } from '../_shared/voice-connect/notify.ts';
import { CALLBACK_ONLY_AGENTS } from './agents.ts';
import { serviceClient, supabaseStore } from '../_shared/voice-connect/store.ts';

// Server-zu-Server-Endpunkt für ElevenLabs: kein Browserzugriff, daher keine CORS-Freigabe.
Deno.serve((req) => {
  const admin = serviceClient();
  return handleCallback(req, {
    secret: Deno.env.get('VOICE_CALLBACK_SECRET'), store: supabaseStore(admin), callbackOnlyAgents: CALLBACK_ONLY_AGENTS,
    onCreated: (id) => notifyNew(id, supabaseNotifyDeps(admin), new Date().toISOString()),
  });
});
