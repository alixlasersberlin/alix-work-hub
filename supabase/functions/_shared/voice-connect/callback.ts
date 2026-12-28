import { z } from 'npm:zod@3';
import { checkSecret, sha256Hex } from './auth.ts';
import { isSyntheticNumber, normalizeE164 } from './phone.ts';
import { agentAllowed, json, type VoiceStore } from './store.ts';

export const DEPARTMENTS = ['sales', 'lieferungen', 'technik', 'finance', 'allgemein'] as const;
export const PER_NUMBER_LIMIT = { max: 3, windowSeconds: 3600 };
export const GLOBAL_LIMIT = { max: 30, windowSeconds: 3600 };

const clean = (max: number) => z.string().transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).pipe(z.string().max(max));

export const CallbackBody = z.object({
  agent_id: z.string().min(1).max(100),
  conversation_id: z.string().min(1).max(120),
  explicit_request: z.literal(true, { errorMap: () => ({ message: 'Rückruf nur nach ausdrücklichem Wunsch' }) }),
  phone: z.string().min(3).max(40),
  name: clean(120).optional().nullable(),
  name_asked: z.boolean().optional(),
  concern: clean(500).optional().nullable(),
  department: z.enum(DEPARTMENTS).default('allgemein'),
});

/** Ein Gespräch erzeugt je Rufnummer höchstens einen Rückrufwunsch. */
export function callbackKey(conversationId: string, e164: string): Promise<string> {
  return sha256Hex(`voice-callback|${conversationId}|${e164}`);
}

/** Zusätzliche Agenten, die ausschließlich Rückrufe anlegen dürfen: exakte Kennungen je Mandant, ohne Angabe keiner. */
export type CallbackOnlyAgents = Readonly<Record<string, readonly string[]>>;

export async function handleCallback(req: Request, deps: { secret?: string | null; store: VoiceStore; onCreated?: (id: string) => Promise<unknown>; callbackOnlyAgents?: CallbackOnlyAgents }): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const auth = await checkSecret(req, deps.secret);
  if (auth === 'not_configured') return json({ error: 'not_configured' }, 503);
  if (auth === 'unauthorized') return json({ error: 'unauthorized' }, 401);

  const parsed = CallbackBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ accepted: false, error: 'invalid_request', fields: parsed.error.flatten().fieldErrors }, 400);
  const e164 = normalizeE164(parsed.data.phone);
  if (!e164) return json({ accepted: false, error: 'invalid_request', fields: { phone: ['Ungültige Rufnummer'] } }, 400);

  try {
    const settings = await deps.store.settings();
    if (!settings) return json({ accepted: false, status: 'unavailable' }, 503);
    if (settings.mode === 'off' || !settings.callback_enabled) return json({ accepted: false, status: 'disabled' });
    const extra = deps.callbackOnlyAgents && Object.hasOwn(deps.callbackOnlyAgents, settings.tenant_id) ? deps.callbackOnlyAgents[settings.tenant_id] : [];
    if (!agentAllowed(settings, parsed.data.agent_id) && !extra.includes(parsed.data.agent_id)) return json({ error: 'forbidden' }, 403);
    const synthetic = isSyntheticNumber(e164);
    // Testbetrieb und Produktion bleiben getrennt: Testmodus nimmt nur erfundene Nummern an und umgekehrt.
    if ((settings.mode === 'test') !== synthetic) return json({ accepted: false, status: settings.mode === 'test' ? 'test_mode_synthetic_only' : 'synthetic_number_rejected' });

    const key = await callbackKey(parsed.data.conversation_id, e164);
    const existing = await deps.store.findCallback(settings.tenant_id, key);
    const duplicateResponse = async (id: string | null) => {
      // Nur ein leeres Namensfeld dieses exakt gleichen Rückrufs ergänzen; nie erneut benachrichtigen.
      const nameUpdated = !!(id && parsed.data.name && deps.store.fillCallbackName
        && await deps.store.fillCallbackName(settings.tenant_id, key, parsed.data.conversation_id, e164,
          settings.mode === 'test', parsed.data.name));
      return json({ accepted: true, duplicate: true, name_updated: nameUpdated, send_email: false, reference: id?.slice(0, 8) ?? null });
    };
    if (existing) return await duplicateResponse(existing.id);
    // Eine verweigerte Namensangabe verhindert keinen Rückruf, die Frage selbst ist verbindlich.
    if (!parsed.data.name && parsed.data.name_asked !== true) {
      return json({ accepted: false, status: 'name_question_required', send_email: false }, 400);
    }

    const numberBucket = `voice-callback:n:${(await sha256Hex(e164)).slice(0, 32)}`;
    if (await deps.store.rateLimited(numberBucket, PER_NUMBER_LIMIT.max, PER_NUMBER_LIMIT.windowSeconds)
      || await deps.store.rateLimited('voice-callback:all', GLOBAL_LIMIT.max, GLOBAL_LIMIT.windowSeconds)) {
      return json({ accepted: false, status: 'rate_limited' }, 429);
    }

    const saved = await deps.store.insertCallback({
      tenant_id: settings.tenant_id, idempotency_key: key, conversation_id: parsed.data.conversation_id,
      caller_name: parsed.data.name || null, phone_e164: e164, concern: parsed.data.concern || null,
      department: parsed.data.department, is_test: settings.mode === 'test',
    });
    if (saved === 'duplicate') {
      const again = await deps.store.findCallback(settings.tenant_id, key);
      return await duplicateResponse(again?.id ?? null);
    }
    // Interne Benachrichtigung nur für neue echte Rückrufe; ein Fehler dort ändert die Antwort an den Sprachagenten nie.
    if (settings.mode !== 'test' && deps.onCreated) {
      try { await deps.onCreated(saved.id); } catch { console.error('voice-callback-request: internal notification failed'); }
    }
    return json({ accepted: true, duplicate: false, send_email: true, reference: saved.id.slice(0, 8) });
  } catch {
    console.error('voice-callback-request: storage unavailable');
    return json({ accepted: false, status: 'unavailable' }, 503);
  }
}
