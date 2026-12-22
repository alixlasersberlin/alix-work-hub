import { z } from 'npm:zod@3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { requireCallerAccess } from '../_shared/caller-access.ts';
import { strongSecret } from '../_shared/voice-connect/auth.ts';
import { callbackKey, DEPARTMENTS } from '../_shared/voice-connect/callback.ts';
import { neutralResponse, resolveCaller } from '../_shared/voice-connect/lookup.ts';
import { isSyntheticNumber, normalizeE164 } from '../_shared/voice-connect/phone.ts';
import { germanTenant, serviceClient, SETTINGS_COLUMNS, supabaseStore } from '../_shared/voice-connect/store.ts';
import { READ_ROLES, SettingsInput, settingsDenied } from './actions.ts';

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('overview') }),
  z.object({ action: z.literal('save_settings'), settings: SettingsInput }),
  z.object({ action: z.literal('test_lookup'), caller_id: z.string().max(40) }),
  z.object({ action: z.literal('test_callback'), phone: z.string().max(40), name: z.string().max(120).optional(), concern: z.string().max(500).optional(), department: z.enum(DEPARTMENTS).default('allgemein'), conversation_id: z.string().min(1).max(100) }),
  z.object({ action: z.literal('callback_update'), id: z.string().uuid(), status: z.enum(['new', 'in_progress', 'done', 'dismissed']), internal_note: z.string().max(1000).optional() }),
  z.object({ action: z.literal('delete_test_data') }),
]);

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const access = await requireCallerAccess(req, corsHeaders, READ_ROLES);
  if ('response' in access) return access.response;
  // Das Modul gehört ausschließlich zu ALIX LASERS Deutschland.
  if (!access.tenants.some((t: any) => t.code === 'DE')) return reply({ error: 'Forbidden' }, 403);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: parsed.error.flatten().fieldErrors }, 400);
  const input = parsed.data;
  const admin = serviceClient();

  try {
    const tenant = await germanTenant(admin);
    const isSuperAdmin = access.roles.includes('Super Admin');

    if (input.action === 'overview') {
      const [settings, callbacks, events] = await Promise.all([
        admin.from('voice_connect_settings').select(`${SETTINGS_COLUMNS},updated_at`).eq('tenant_id', tenant.id).maybeSingle(),
        admin.from('voice_callback_requests').select('id,conversation_id,caller_name,phone_e164,concern,department,status,is_test,internal_note,handled_at,created_at')
          .eq('tenant_id', tenant.id).order('created_at', { ascending: false }).limit(200),
        admin.from('voice_call_events').select('id,conversation_id,lookup_status,lookup_at,summary,call_successful,duration_seconds,summary_received_at,purge_after,is_test,created_at')
          .eq('tenant_id', tenant.id).order('created_at', { ascending: false }).limit(200),
      ]);
      if (settings.error || callbacks.error || events.error) throw new Error('database_unavailable');
      return reply({
        settings: settings.data,
        can_edit: isSuperAdmin,
        live_released: Deno.env.get('VOICE_CONNECT_ALLOW_LIVE') === 'true',
        // Nur ob ein ausreichend starkes Secret hinterlegt ist – nie der Wert selbst.
        secrets: {
          VOICE_LOOKUP_SECRET: strongSecret(Deno.env.get('VOICE_LOOKUP_SECRET')),
          VOICE_CALLBACK_SECRET: strongSecret(Deno.env.get('VOICE_CALLBACK_SECRET')),
          VOICE_SUMMARY_HMAC_SECRET: strongSecret(Deno.env.get('VOICE_SUMMARY_HMAC_SECRET')),
        },
        callbacks: callbacks.data,
        events: events.data,
      });
    }

    if (input.action === 'save_settings') {
      const s = input.settings;
      const agentId = s.expected_agent_id || null;
      const denied = settingsDenied(access.roles, s.mode, Deno.env.get('VOICE_CONNECT_ALLOW_LIVE') === 'true', agentId);
      if (denied) return reply({ error: denied }, 403);
      const { error } = await admin.from('voice_connect_settings')
        .update({ ...s, expected_agent_id: agentId, updated_by: access.user.id }).eq('tenant_id', tenant.id);
      if (error) throw new Error('database_unavailable');
      return reply({ success: true });
    }

    if (input.action === 'test_lookup') {
      const e164 = normalizeE164(input.caller_id);
      if (!isSyntheticNumber(e164)) return reply({ error: 'Die Testkonsole nimmt nur erfundene Nummern aus dem Bereich 030 23125 000–999 an.' }, 400);
      // Immer Testmodus: kein Zugriff auf echte Kunden, nichts wird gespeichert.
      const result = await resolveCaller('test', input.caller_id, { customerPhones: async () => [] });
      return reply({ normalized: e164, internal_status: result.status, response_to_agent: neutralResponse(result.status, 'test') });
    }

    if (input.action === 'test_callback') {
      const e164 = normalizeE164(input.phone);
      if (!isSyntheticNumber(e164)) return reply({ error: 'Die Testkonsole nimmt nur erfundene Nummern aus dem Bereich 030 23125 000–999 an.' }, 400);
      const store = supabaseStore(admin);
      const conversationId = `test_${input.conversation_id}`;
      const key = await callbackKey(conversationId, e164!);
      const existing = await store.findCallback(tenant.id, key);
      if (existing) return reply({ accepted: true, duplicate: true, reference: existing.id.slice(0, 8) });
      const saved = await store.insertCallback({
        tenant_id: tenant.id, idempotency_key: key, conversation_id: conversationId, caller_name: input.name?.trim() || null,
        phone_e164: e164!, concern: input.concern?.trim() || null, department: input.department, is_test: true,
      });
      return reply(saved === 'duplicate' ? { accepted: true, duplicate: true, reference: null } : { accepted: true, duplicate: false, reference: saved.id.slice(0, 8) });
    }

    if (input.action === 'callback_update') {
      const closed = input.status === 'done' || input.status === 'dismissed';
      const { data, error } = await admin.from('voice_callback_requests')
        .update({ status: input.status, ...(input.internal_note !== undefined ? { internal_note: input.internal_note.trim() || null } : {}), handled_by: access.user.id, handled_at: closed ? new Date().toISOString() : null })
        .eq('tenant_id', tenant.id).eq('id', input.id).select('id');
      if (error) throw new Error('database_unavailable');
      if (!data?.length) return reply({ error: 'Rückruf nicht gefunden' }, 404);
      return reply({ success: true });
    }

    // delete_test_data: Löschen ist Super Admin vorbehalten und betrifft nur Testdaten.
    if (!isSuperAdmin) return reply({ error: 'Nur Super Admin darf Testdaten löschen.' }, 403);
    const [a, b] = await Promise.all([
      admin.from('voice_callback_requests').delete().eq('tenant_id', tenant.id).eq('is_test', true).select('id'),
      admin.from('voice_call_events').delete().eq('tenant_id', tenant.id).eq('is_test', true).select('id'),
    ]);
    if (a.error || b.error) throw new Error('database_unavailable');
    return reply({ success: true, callbacks: a.data?.length ?? 0, events: b.data?.length ?? 0 });
  } catch {
    console.error('voice-connect-admin: request failed');
    return reply({ error: 'ALIX Voice Connect ist gerade nicht erreichbar. Es wurde nichts geändert.' }, 503);
  }
});
