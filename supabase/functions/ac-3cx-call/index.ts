// Click-to-Call - initiates a call via 3CX Call Control API
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireCallerAccess } from '../_shared/caller-access.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    // Active internal account with an assigned role and company; never a bare sign-in.
    const access = await requireCallerAccess(req, corsHeaders);
    if ('response' in access) return access.response;
    const user = access.user;
    const { data: staff, error: staffError } = await access.caller.rpc('is_internal_staff');
    if (staffError || staff !== true) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    const body = await req.json().catch(() => ({}));
    const isUuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
    const to = typeof body?.to === 'string' ? body.to.replace(/[\s()\/.-]/g, '') : '';
    const contact_id = body?.contact_id ?? null;
    const conversation_id = body?.conversation_id ?? null;
    // Only plain phone numbers or internal extensions can be dialled.
    if (!/^\+?[0-9]{2,16}$/.test(to)) return new Response(JSON.stringify({ error: 'invalid to' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    if ((contact_id !== null && !isUuid(contact_id)) || (conversation_id !== null && !isUuid(conversation_id))) {
      return new Response(JSON.stringify({ error: 'invalid reference' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    // A call can only be attached to a contact or conversation the caller can see (row-level rules incl. company scope).
    if (contact_id) {
      const { data: c, error } = await access.caller.from('ac_contacts').select('id').eq('id', contact_id).maybeSingle();
      if (error || !c) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (conversation_id) {
      const { data: c, error } = await access.caller.from('ac_conversations').select('id').eq('id', conversation_id).maybeSingle();
      if (error || !c) return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // Prefer user-specific settings, fallback to global (user_id null)
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: settings } = await admin
      .from('ac_pbx_settings')
      .select('*')
      .or(`user_id.eq.${user.id},user_id.is.null`)
      .eq('enabled', true)
      .order('user_id', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    let externalId: string | null = null;
    if (settings?.pbx_url && settings?.api_token && settings?.extension) {
      try {
        const resp = await fetch(`${settings.pbx_url.replace(/\/$/, '')}/callcontrol/${encodeURIComponent(settings.extension)}/makecall`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${settings.api_token}` },
          body: JSON.stringify({ destination: to }),
        });
        const j = await resp.json().catch(() => ({}));
        externalId = j?.call_id || j?.result?.callid || null;
      } catch (err) {
        console.warn('PBX call failed, logging only', err);
      }
    }

    const { data: call } = await admin.from('ac_calls').insert({
      direction: 'outbound',
      status: 'ringing',
      from_number: settings?.extension ?? null,
      to_number: to,
      extension: settings?.extension ?? null,
      agent_user_id: user.id,
      contact_id: contact_id ?? null,
      conversation_id: conversation_id ?? null,
      external_call_id: externalId ?? `manual-${user.id}-${Date.now()}`,
      metadata: { initiated_via: 'click-to-call' },
    }).select().single();

    return new Response(JSON.stringify({ ok: true, call, tel_uri: `tel:${to}` }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('ac-3cx-call error', e);
    return new Response(JSON.stringify({ error: 'call failed' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
