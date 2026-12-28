import { z } from 'npm:zod@3';
import { checkSecret } from './auth.ts';
import { isSyntheticNumber, matchPhone, normalizeE164, SYNTHETIC_DIRECTORY, type LookupStatus } from './phone.ts';
import { agentAllowed, json, type VoiceMode, type VoiceStore } from './store.ts';
import { NEUTRAL_GREETING, personalGreeting, timeGreeting } from './greeting.ts';
import { closureFor, closureGreeting, type Closure } from './holidays.ts';

const Body = z.object({
  caller_id: z.string().max(40).optional().nullable(),
  agent_id: z.string().min(1).max(100),
  conversation_id: z.string().min(1).max(120).optional().nullable(),
  call_sid: z.string().min(1).max(120).optional().nullable(),
});

export type NeutralStatus = LookupStatus | 'disabled' | 'unavailable' | 'invalid_request';

/**
 * Antwort an ElevenLabs: ausschließlich neutrale Variablen ohne Personenbezug.
 * Auftrag, Adresse, Rechnung oder Bankdaten verlassen AlixWork hier nie; ein Name nur über withGreeting.
 */
export function neutralResponse(status: NeutralStatus, mode: VoiceMode | 'unknown' = 'unknown') {
  return {
    type: 'conversation_initiation_client_data',
    dynamic_variables: { lookup_status: status, identity_verified: false, alixwork_mode: mode },
  };
}

/** Ergänzt die erste Begrüßung; ohne Text immer die neutrale. Alle übrigen Variablen bleiben unverändert. */
export function withGreeting<T extends { dynamic_variables: Record<string, unknown> }>(response: T, greeting: string | null = null) {
  return { ...response, dynamic_variables: { ...response.dynamic_variables, caller_greeting: greeting || NEUTRAL_GREETING } };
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

export async function handleLookup(req: Request, deps: { secret?: string | null; store: VoiceStore; greetingAgent?: string | null; now?: () => Date; closure?: (now: Date) => Closure }): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const auth = await checkSecret(req, deps.secret);
  if (auth === 'not_configured') return json({ error: 'not_configured' }, 503);
  if (auth === 'unauthorized') return json({ error: 'unauthorized' }, 401);

  // Ab hier ist der Aufrufer bestätigt: jede Störung endet neutral, damit das Telefonat weiterläuft.
  let mode: VoiceMode | 'unknown' = 'unknown';
  // caller_greeting erhält ausschließlich der exakt benannte Hauptagent; andere Aufrufer sehen die bisherige Antwort.
  let greets = false;
  const now = deps.now?.() ?? new Date();
  // holiday_status und Schließhinweis hängen nur vom Berliner Kalendertag ab, nie vom Anrufer oder von der Datenbank.
  const answer = (status: NeutralStatus, greeting: string | null = null) => {
    if (!greets) return json(neutralResponse(status, mode));
    let closure: Closure = { status: 'unknown', label: null };
    try { closure = (deps.closure ?? closureFor)(now); } catch { /* unklar: wie ein normaler Tag begrüßen */ }
    const response = withGreeting(neutralResponse(status, mode), closureGreeting(timeGreeting(greeting || NEUTRAL_GREETING, now), closure));
    return json({ ...response, dynamic_variables: { ...response.dynamic_variables, holiday_status: closure.status } });
  };
  try {
    const raw = await req.json().catch(() => null);
    greets = !!deps.greetingAgent && typeof raw?.agent_id === 'string' && raw.agent_id === deps.greetingAgent;
    const parsed = Body.safeParse(raw);
    if (!parsed.success) return answer('invalid_request');
    const settings = await deps.store.settings();
    if (!settings) return answer('unavailable');
    mode = settings.mode;
    if (settings.mode === 'off' || !settings.lookup_enabled) return answer('disabled');
    if (!agentAllowed(settings, parsed.data.agent_id)) return json({ error: 'forbidden' }, 403);

    const result = await resolveCaller(settings.mode, parsed.data.caller_id, deps.store);
    const conversationId = parsed.data.conversation_id ?? parsed.data.call_sid;
    if (conversationId && (settings.mode === 'active' || result.synthetic)) {
      await deps.store.recordLookup({
        tenant_id: settings.tenant_id, conversation_id: conversationId, agent_id: parsed.data.agent_id,
        lookup_status: result.status, matched_customer_id: settings.mode === 'active' ? result.customerId : null,
        is_test: settings.mode === 'test',
        // Für Rückrufe gespeichert (Freigabe 28.12.2026); unterdrückte oder ungültige Nummern bleiben leer. Geht nie an den Sprachagenten zurück.
        caller_phone_e164: normalizeE164(parsed.data.caller_id),
      }).catch(() => undefined);
    }
    // Name erst ab dem zweiten getrennten Gespräch, mit echtem Treffer und aktiver Freigabe.
    let greeting: string | null = null;
    if (greets && settings.mode === 'active' && result.status === 'known' && result.customerId && !result.synthetic
      && conversationId && deps.store.greetingConsent && deps.store.previousCustomerCall
      && await deps.store.previousCustomerCall(settings.tenant_id, result.customerId, parsed.data.agent_id, conversationId).catch(() => false)) {
      greeting = personalGreeting(await deps.store.greetingConsent(settings.tenant_id, result.customerId).catch(() => null));
    }
    return answer(result.status, greeting);
  } catch {
    console.error('voice-customer-lookup: neutral fallback');
    return answer('unavailable');
  }
}
