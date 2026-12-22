import { z } from 'npm:zod@3';
import { checkSecret } from './auth.ts';
import { isSyntheticNumber, matchPhone, normalizeE164, SYNTHETIC_DIRECTORY, type LookupStatus } from './phone.ts';
import { agentAllowed, json, type VoiceMode, type VoiceStore } from './store.ts';

const Body = z.object({
  caller_id: z.string().max(40).optional().nullable(),
  agent_id: z.string().min(1).max(100),
  conversation_id: z.string().min(1).max(120).optional().nullable(),
  call_sid: z.string().min(1).max(120).optional().nullable(),
});

export type NeutralStatus = LookupStatus | 'disabled' | 'unavailable' | 'invalid_request';

/**
 * Antwort an ElevenLabs: ausschließlich neutrale Variablen ohne Personenbezug.
 * Name, Auftrag, Adresse, Rechnung oder Bankdaten verlassen AlixWork hier nie.
 */
export function neutralResponse(status: NeutralStatus, mode: VoiceMode | 'unknown' = 'unknown') {
  return {
    type: 'conversation_initiation_client_data',
    dynamic_variables: { lookup_status: status, identity_verified: false, alixwork_mode: mode },
  };
}

/** Zuordnung ohne Seiteneffekte; im Testmodus ohne jeden Zugriff auf echte Kunden. */
export async function resolveCaller(mode: VoiceMode, callerId: unknown, store: Pick<VoiceStore, 'customerPhones'>) {
  const e164 = normalizeE164(callerId);
  if (!e164) return { status: 'unknown' as LookupStatus, customerId: null, synthetic: false };
  const synthetic = isSyntheticNumber(e164);
  if (mode === 'test') {
    return synthetic ? { ...matchPhone(e164, SYNTHETIC_DIRECTORY), synthetic } : { status: 'unknown' as LookupStatus, customerId: null, synthetic };
  }
  if (synthetic) return { status: 'unknown' as LookupStatus, customerId: null, synthetic };
  return { ...matchPhone(e164, await store.customerPhones()), synthetic };
}

export async function handleLookup(req: Request, deps: { secret?: string | null; store: VoiceStore }): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const auth = await checkSecret(req, deps.secret);
  if (auth === 'not_configured') return json({ error: 'not_configured' }, 503);
  if (auth === 'unauthorized') return json({ error: 'unauthorized' }, 401);

  // Ab hier ist der Aufrufer bestätigt: jede Störung endet neutral, damit das Telefonat weiterläuft.
  let mode: VoiceMode | 'unknown' = 'unknown';
  try {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json(neutralResponse('invalid_request'));
    const settings = await deps.store.settings();
    if (!settings) return json(neutralResponse('unavailable'));
    mode = settings.mode;
    if (settings.mode === 'off' || !settings.lookup_enabled) return json(neutralResponse('disabled', mode));
    if (!agentAllowed(settings, parsed.data.agent_id)) return json({ error: 'forbidden' }, 403);

    const result = await resolveCaller(settings.mode, parsed.data.caller_id, deps.store);
    const conversationId = parsed.data.conversation_id ?? parsed.data.call_sid;
    if (conversationId && (settings.mode === 'active' || result.synthetic)) {
      await deps.store.recordLookup({
        tenant_id: settings.tenant_id, conversation_id: conversationId, agent_id: parsed.data.agent_id,
        lookup_status: result.status, matched_customer_id: settings.mode === 'active' ? result.customerId : null,
        is_test: settings.mode === 'test',
      }).catch(() => undefined);
    }
    return json(neutralResponse(result.status, mode));
  } catch {
    console.error('voice-customer-lookup: neutral fallback');
    return json(neutralResponse('unavailable', mode));
  }
}
