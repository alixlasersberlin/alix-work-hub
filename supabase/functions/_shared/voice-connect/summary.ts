import { z } from 'npm:zod@3';
import { strongSecret, verifySignature } from './auth.ts';
import { agentAllowed, json, type VoiceStore } from './store.ts';

export const SUMMARY_MAX = 600;
export const TEST_CONVERSATION_PREFIX = 'test_';

const Body = z.object({
  type: z.literal('post_call_transcription'),
  data: z.object({
    agent_id: z.string().min(1).max(100),
    conversation_id: z.string().min(1).max(120),
    metadata: z.object({ call_duration_secs: z.number().optional().nullable() }).passthrough().optional().nullable(),
    analysis: z.object({
      transcript_summary: z.string().optional().nullable(),
      call_successful: z.string().max(20).optional().nullable(),
    }).passthrough().optional().nullable(),
  }).passthrough(),
});

/** Behält nur Kurzfassung, Ergebnis und Dauer – Transkript, Audio und alle übrigen Felder werden verworfen. */
export function minimalSummary(data: z.infer<typeof Body>['data']) {
  const text = (data.analysis?.transcript_summary ?? '').replace(/\s+/g, ' ').trim();
  const secs = data.metadata?.call_duration_secs;
  return {
    summary: text ? text.slice(0, SUMMARY_MAX) : null,
    call_successful: data.analysis?.call_successful ?? null,
    duration_seconds: typeof secs === 'number' && secs >= 0 && secs <= 86400 ? Math.round(secs) : null,
  };
}

export async function handleSummary(req: Request, deps: { secret?: string | null; store: VoiceStore; now?: () => number }): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!strongSecret(deps.secret)) return json({ error: 'not_configured' }, 503);
  const now = (deps.now ?? Date.now)();
  const raw = await req.text();
  if (raw.length > 2_000_000) return json({ error: 'payload_too_large' }, 413);
  if (!(await verifySignature(req.headers.get('elevenlabs-signature'), raw, deps.secret, now))) return json({ error: 'unauthorized' }, 401);

  let parsed;
  try { parsed = Body.safeParse(JSON.parse(raw)); } catch { return json({ error: 'invalid_request' }, 400); }
  if (!parsed.success) return json({ error: 'invalid_request' }, 400);
  const data = parsed.data.data;

  try {
    const settings = await deps.store.settings();
    if (!settings) return json({ stored: false, status: 'unavailable' }, 503);
    // Standard: aus. Der Empfang wird bestätigt, gespeichert wird nichts.
    if (settings.mode === 'off' || !settings.summary_enabled) return json({ stored: false, status: 'disabled' }, 202);
    if (!agentAllowed(settings, data.agent_id)) return json({ error: 'forbidden' }, 403);
    const isTest = data.conversation_id.startsWith(TEST_CONVERSATION_PREFIX);
    if ((settings.mode === 'test') !== isTest) return json({ stored: false, status: settings.mode === 'test' ? 'test_mode_synthetic_only' : 'test_conversation_rejected' }, 202);

    await deps.store.purgeExpired(new Date(now).toISOString()).catch(() => undefined);
    if (await deps.store.summaryReceived(settings.tenant_id, data.conversation_id)) return json({ stored: false, duplicate: true });
    await deps.store.saveSummary({
      tenant_id: settings.tenant_id, conversation_id: data.conversation_id, agent_id: data.agent_id, ...minimalSummary(data),
      purge_after: new Date(now + settings.summary_retention_days * 86_400_000).toISOString(), is_test: isTest,
    });
    return json({ stored: true, duplicate: false });
  } catch {
    console.error('voice-call-summary: storage unavailable');
    return json({ stored: false, status: 'unavailable' }, 503);
  }
}
